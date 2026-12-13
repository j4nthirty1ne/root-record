import { HttpException, Injectable, Logger } from '@nestjs/common';
import {
  BIRTH_SIGNAL_FIELDS,
  CHILD_NAME_FIELDS,
  type ConfirmationMethod,
  ErrorCode,
  MemberCode,
  NOTICE_REF_PATTERN,
  type ParentRecord,
  type Place,
  type RequestChannel,
  type Residence,
  ServiceCode,
  dateOnly,
  normaliseKhmerName,
  normaliseLatinName,
  parseDateOnly,
  toIctDateString,
  todayIct,
  unclaimedAlert,
} from '@rr/shared';
import { apiError } from '../common/api-error';
import { GatewayClient } from '../common/gateway-client';
import { type AutoCheck, REQUEST_STATUS, approveCheck, autoChecks, autoChecksPass, checkParentEdit, notifiesRequester, reconfirmCheck, routeCheck, snapshotOf } from './birth-request-flow';
import { Prisma, type Registration } from './generated/prisma/client';
import { computeLunarDate } from './lunar';
import { MoiPrisma } from './moi-prisma.service';
import { MoiService, REGISTRATION_SOURCE } from './moi.service';
import { placesFromNotification } from './places';
import { type DraftFields, type ValidationIssue, hasErrors } from './validation';

const json = (v: unknown) => v as Prisma.InputJsonValue;

/** The hospital notice as MoI pulls it from MOH (getBirthNotice). */
export interface PulledNotice {
  noticeRef: string;
  version: number;
  hash: string;
  status: string;
  motherNid: string;
  fatherNid: string | null;
  childGender: string;
  birthAt: string;
  birthDate: string;
  birthWeightGrams: number;
  placeOfDelivery: { hospitalId: string; hospitalName: string; hospitalNameKh: string; villageCode: string };
  parentsResidence: { provinceCode: string; districtCode: string; communeCode: string; villageCode: string };
  corrections: Array<{ id: string; field: string; note: string; status: string; createdAt: string; resolvedAt: string | null }>;
}

/** A parent as GDI's national ID register holds them (getParentIdentity). */
export interface GdiIdentity {
  nid: string;
  lastNameKh: string;
  firstNameKh: string;
  lastNameEn: string;
  firstNameEn: string;
  gender: string;
  dob: string;
  nationality: string;
  placeOfBirth: Place;
  residence: Residence | null;
}

/** What the request started from, kept with the draft until it is submitted. */
interface StartInfo {
  fatherFromNotice: boolean;
}

interface Evidence {
  fatherFromNotice: boolean;
  notice?: Omit<PulledNotice, 'corrections' | 'status'>;
  noticeVersion?: number;
  noticeHash?: string;
  pulledAt?: string;
  gdi?: Array<{ nid: string; found: boolean }>;
}

export interface Confirmation {
  method: ConfirmationMethod;
  /** CamDigiKey assertion id, or the office form reference: each confirms once. */
  ref: string;
}

/**
 * Confirmed Flow 1 at MoI. The parent (in the portal, or with the clerk at the commune office) starts a request with
 * the notice reference; MoI pulls the hospital notice from MOH and the parents from GDI on every view and stores nothing
 * of them until the parent confirms and submits. Then the commune checks and approves, or changes a field and the
 * parent re-confirms once.
 */
@Injectable()
export class BirthRequestService {
  private readonly log = new Logger('MOI requests');
  private readonly gateway = new GatewayClient(MemberCode.MOI);

  constructor(
    private readonly db: MoiPrisma,
    private readonly moi: MoiService,
  ) {}

  // ── birth signals (unclaimed notices) ──────────────────────────────────
  /** MOH's birth signal: exactly { noticeRef, residenceCommuneCode, birthDate }. Anything more is refused. */
  async receiveSignal(body: Record<string, unknown>) {
    const extra = Object.keys(body).filter((k) => !(BIRTH_SIGNAL_FIELDS as readonly string[]).includes(k));
    if (extra.length) throw apiError(422, 'PERSONAL_DATA_NOT_ACCEPTED', `A birth signal carries only ${BIRTH_SIGNAL_FIELDS.join(', ')}`, { extra });
    const { noticeRef, residenceCommuneCode, birthDate } = body as { noticeRef: string; residenceCommuneCode: string; birthDate: string };
    const signal = await this.db.birthSignal.upsert({
      where: { noticeRef },
      create: { noticeRef, residenceCommuneCode, birthDate: parseDateOnly(birthDate) },
      update: { residenceCommuneCode, birthDate: parseDateOnly(birthDate) },
    });
    return { noticeRef: signal.noticeRef, receivedAt: signal.receivedAt.toISOString() };
  }

  /** Unclaimed notices, oldest birth first: highlighted from 20 days after the birth, with a reminder action. */
  async unclaimed(communeCode?: string) {
    const rows = await this.db.birthSignal.findMany({
      where: { claimedAt: null, ...(communeCode ? { residenceCommuneCode: communeCode } : {}) },
      orderBy: { birthDate: 'asc' },
      take: 100,
    });
    const today = todayIct();
    return Promise.all(
      rows.map(async (r) => ({
        noticeRef: r.noticeRef,
        commune: await this.moi.communeOf(r.residenceCommuneCode),
        birthDate: dateOnly(r.birthDate),
        receivedAt: r.receivedAt.toISOString(),
        ...unclaimedAlert(dateOnly(r.birthDate), today),
        reminderSentAt: r.reminderSentAt?.toISOString() ?? null,
        reminderChannel: r.reminderChannel,
      })),
    );
  }

  /** រំលឹក: MOH reminds the mother (portal notification, or contact via the village chief when she has no account). */
  async remind(noticeRef: string) {
    const signal = await this.db.birthSignal.findUnique({ where: { noticeRef } });
    if (!signal) throw apiError(404, ErrorCode.NOT_FOUND, `No birth signal ${noticeRef}`);
    if (signal.claimedAt) throw apiError(409, 'NOTICE_ALREADY_CLAIMED', 'A parent has already submitted the request');
    const res = await this.gateway.call<{ channel: string; sentAt: string }>({ method: 'POST', member: MemberCode.MOH, service: ServiceCode.remindBirthNotice, path: noticeRef });
    await this.db.birthSignal.update({ where: { noticeRef }, data: { reminderSentAt: new Date(res.body.sentAt), reminderChannel: res.body.channel } });
    return { noticeRef, channel: res.body.channel, sentAt: res.body.sentAt };
  }

  // ── pulls over CamDX ────────────────────────────────────────────────────
  private async pullNotice(where: { noticeRef: string } | { motherNid: string; birthDate: string; hospitalId: string }, requesterNid: string): Promise<PulledNotice> {
    const res =
      'noticeRef' in where
        ? await this.gateway.call<PulledNotice>({ method: 'GET', member: MemberCode.MOH, service: ServiceCode.getBirthNotice, path: where.noticeRef, query: { requesterNid } })
        : await this.gateway.call<PulledNotice>({ method: 'GET', member: MemberCode.MOH, service: ServiceCode.getBirthNotice, path: 'match', query: { ...where, requesterNid } });
    return res.body;
  }

  /** GDI (national ID register): a parent by ID number, or null when the number is not in the register. */
  async gdiIdentity(nid: string): Promise<GdiIdentity | null> {
    const res = await this.gateway.raw({ method: 'GET', member: MemberCode.GDI, service: ServiceCode.getParentIdentity, path: nid });
    if (res.status === 404) return null;
    if (res.status >= 400) throw new HttpException(res.body as object, res.status);
    return res.body as GdiIdentity;
  }

  private parentOf(nid: string, id: GdiIdentity | null): ParentRecord {
    if (!id) return { ...this.moi.unknownParent(nid) };
    return {
      lastNameKh: id.lastNameKh,
      firstNameKh: id.firstNameKh,
      lastNameEn: id.lastNameEn,
      firstNameEn: id.firstNameEn,
      nationality: id.nationality,
      dob: id.dob,
      placeOfBirth: id.placeOfBirth,
      idNumber: nid,
    };
  }

  private parentView(p: ParentRecord, found: boolean, residence: Residence | null) {
    return {
      source: 'GDI' as const,
      idNumber: p.idNumber,
      found,
      lastNameKh: p.lastNameKh,
      firstNameKh: p.firstNameKh,
      lastNameEn: p.lastNameEn,
      firstNameEn: p.firstNameEn,
      dob: p.dob,
      nationality: p.nationality,
      placeOfBirth: p.placeOfBirth,
      residence,
    };
  }

  private noticeView(n: Omit<PulledNotice, 'status' | 'corrections'> & { corrections?: PulledNotice['corrections'] }, live: boolean) {
    return {
      source: 'MOH' as const,
      live,
      noticeRef: n.noticeRef,
      version: n.version,
      hash: n.hash,
      childGender: n.childGender,
      birthAt: n.birthAt,
      birthDate: n.birthDate,
      birthWeightGrams: n.birthWeightGrams,
      placeOfDelivery: n.placeOfDelivery,
      corrections: n.corrections ?? [],
    };
  }

  // ── the request ─────────────────────────────────────────────────────────
  /** A request this person may see: they started it, or they are the mother or father on it. Anyone else: 404. */
  private async mine(id: string, nid: string): Promise<Registration> {
    const reg = await this.db.registration.findUnique({ where: { id } });
    if (!reg || !reg.requestChannel || (reg.requestedByNid !== nid && reg.motherIdNumber !== nid && reg.fatherIdNumber !== nid)) {
      throw apiError(404, ErrorCode.NOT_FOUND, 'No such birth certificate request for this person');
    }
    return reg;
  }

  private ownDraft(reg: Registration, nid: string) {
    if (reg.requestedByNid !== nid) throw apiError(403, 'NOT_THE_REQUESTER', 'Only the parent who started the request can fill it in and submit it');
    if (reg.status !== REQUEST_STATUS.UNSUBMITTED) throw apiError(409, 'ALREADY_SUBMITTED', 'This request is submitted: the commune has it now');
  }

  /**
   * Start a request with the notice reference (or the fallback match: mother's ID + birth date + hospital). MoI pulls
   * the notice from MOH: only a parent named on it gets one. After 30 days → the late-registration rules. Starting
   * again returns the same request.
   */
  async start(input: { requesterNid: string; channel: RequestChannel; noticeRef?: string; match?: { motherNid: string; birthDate: string; hospitalId: string } }) {
    const { requesterNid, channel } = input;
    if (!input.noticeRef && !input.match) throw apiError(400, ErrorCode.VALIDATION_FAILED, 'Give the notice reference, or the mother’s ID number + birth date + hospital');
    const notice = await this.pullNotice(input.noticeRef ? { noticeRef: input.noticeRef.trim().toUpperCase() } : input.match!, requesterNid);
    const existing = await this.db.registration.findUnique({ where: { notificationRef: notice.noticeRef } });
    if (existing) return this.view(existing.id, requesterNid);
    if (notice.status !== 'RECORDED') throw apiError(409, 'NOTICE_ALREADY_CLAIMED', `This notice is already ${notice.status.toLowerCase()}`);
    const route = routeCheck(notice.birthDate, todayIct());
    if (!route.ok) {
      throw apiError(409, 'LATE_REGISTRATION', `The birth was ${route.daysSinceBirth} days ago: more than 30 days, so the commune registers it under the late-registration (birth declaration) rules`, {
        route: 'BIRTH_DECLARATION',
        daysSinceBirth: route.daysSinceBirth,
      });
    }
    const [motherId, fatherId] = await Promise.all([this.gdiIdentity(notice.motherNid), notice.fatherNid ? this.gdiIdentity(notice.fatherNid) : null]);
    const dob = notice.birthDate;
    const fields: DraftFields = {
      lastNameKh: '',
      firstNameKh: '',
      lastNameEn: '',
      firstNameEn: '',
      gender: notice.childGender,
      dob,
      lunarDob: computeLunarDate(dob),
      nationality: 'KHM',
      // The commune of the parents' residence registers the birth; the residence is also the place of birth.
      ...placesFromNotification(notice.parentsResidence),
      mother: this.parentOf(notice.motherNid, motherId),
      father: notice.fatherNid ? this.parentOf(notice.fatherNid, fatherId) : null,
    };
    const start: StartInfo = { fatherFromNotice: !!notice.fatherNid };
    const reg = await this.db.registration.create({
      data: {
        ...this.moi.toDb(fields),
        status: REQUEST_STATUS.UNSUBMITTED,
        notificationRef: notice.noticeRef,
        birthAt: new Date(notice.birthAt),
        hospitalId: notice.placeOfDelivery.hospitalId,
        notifiedGender: notice.childGender,
        notifiedBirthAt: new Date(notice.birthAt),
        notifiedPlaceCode: notice.placeOfDelivery.villageCode,
        requestedByNid: requesterNid,
        requestedAt: new Date(),
        requestChannel: channel,
        evidence: json(start),
        issues: json([]),
      },
    });
    return this.view(reg.id, requesterNid);
  }

  /** The requests for children of this parent (started by them or by the other parent). */
  async list(nid: string) {
    const rows = await this.db.registration.findMany({
      where: { requestChannel: { in: ['PORTAL', 'COMMUNE_OFFICE'] }, OR: [{ requestedByNid: nid }, { motherIdNumber: nid }, { fatherIdNumber: nid }] },
      orderBy: { requestedAt: 'desc' },
      take: 20,
    });
    return {
      requests: await Promise.all(
        rows.map(async (r) => ({
          registrationId: r.id,
          status: r.status,
          channel: r.requestChannel ?? 'PORTAL',
          noticeRef: r.notificationRef ?? '',
          birthDate: dateOnly(r.dob),
          child: { lastNameKh: r.lastNameKh, firstNameKh: r.firstNameKh, lastNameEn: r.lastNameEn, firstNameEn: r.firstNameEn },
          commune: await this.moi.communeOf(r.communeCode),
          requestedByYou: r.requestedByNid === nid,
          kidc: r.rootRecordId,
          requestedAt: (r.requestedAt ?? r.createdAt).toISOString(),
          updatedAt: r.updatedAt.toISOString(),
        })),
      ),
    };
  }

  /**
   * The full preview. While unsubmitted, the hospital notice (MOH) and the parents (GDI) are pulled again for this view,
   * so a correction by the hospital shows at once; the portal keeps none of it. After submission it shows the evidence
   * MoI kept: the notice fields it used, with their version.
   */
  async view(id: string, nid: string) {
    let reg = await this.mine(id, nid);
    const ev = (reg.evidence as unknown as Evidence | null) ?? { fatherFromNotice: false };
    let notice: ReturnType<BirthRequestService['noticeView']> | null = null;
    let noticeError: string | null = null;
    let mother: { record: ParentRecord; found: boolean; residence: Residence | null };
    let father: { record: ParentRecord; found: boolean; residence: Residence | null } | null;
    const fields0 = this.moi.regFields(reg);
    if (reg.status === REQUEST_STATUS.UNSUBMITTED) {
      try {
        const pulled = await this.pullNotice({ noticeRef: reg.notificationRef! }, reg.requestedByNid!);
        notice = this.noticeView(pulled, true);
        // Keep the draft in step with what the hospital says now (MOH stays the owner of these fields).
        if (pulled.childGender !== reg.gender || pulled.birthAt !== reg.birthAt?.toISOString()) {
          reg = await this.db.registration.update({
            where: { id },
            data: {
              gender: pulled.childGender,
              dob: parseDateOnly(pulled.birthDate),
              lunarDob: computeLunarDate(pulled.birthDate),
              birthAt: new Date(pulled.birthAt),
              notifiedGender: pulled.childGender,
              notifiedBirthAt: new Date(pulled.birthAt),
            },
          });
        }
      } catch (err) {
        noticeError = err instanceof HttpException ? ((err.getResponse() as { error?: string }).error ?? 'MOH_UNREACHABLE') : 'MOH_UNREACHABLE';
      }
      const pull = async (p: ParentRecord | null) => {
        if (!p?.idNumber) return p ? { record: p, found: false, residence: null } : null;
        const id = await this.gdiIdentity(p.idNumber);
        return { record: this.parentOf(p.idNumber, id), found: !!id, residence: id?.residence ?? null };
      };
      [mother, father] = (await Promise.all([pull(fields0.mother), pull(fields0.father)])) as [NonNullable<Awaited<ReturnType<typeof pull>>>, Awaited<ReturnType<typeof pull>>];
    } else {
      notice = ev.notice ? this.noticeView(ev.notice, false) : null;
      const found = new Set((ev.gdi ?? []).filter((g) => g.found).map((g) => g.nid));
      mother = { record: fields0.mother, found: !!fields0.mother.idNumber && found.has(fields0.mother.idNumber), residence: null };
      father = fields0.father ? { record: fields0.father, found: !!fields0.father.idNumber && found.has(fields0.father.idNumber), residence: null } : null;
    }
    const fields = { ...this.moi.regFields(reg), mother: mother.record, father: father?.record ?? null };
    const issues: ValidationIssue[] =
      reg.status === REQUEST_STATUS.UNSUBMITTED
        ? await this.moi.validate(fields, { notification: { gender: fields.gender, birthDate: fields.dob }, excludeRegistrationId: id })
        : (reg.issues as unknown as ValidationIssue[]);
    const route = routeCheck(fields.dob, reg.submittedAt ? toIctDateString(reg.submittedAt) : todayIct());
    const namesFilled = CHILD_NAME_FIELDS.every((k) => fields[k].trim());
    const openCorrection = !!notice?.corrections.some((c) => c.status === 'OPEN');
    const rec = reg.rootRecordId ? await this.db.rootRecord.findUnique({ where: { rootRecordId: reg.rootRecordId } }) : null;
    return {
      registrationId: reg.id,
      status: reg.status,
      channel: reg.requestChannel ?? 'PORTAL',
      noticeRef: reg.notificationRef ?? '',
      requestedByYou: reg.requestedByNid === nid,
      canEdit: reg.status === REQUEST_STATUS.UNSUBMITTED && reg.requestedByNid === nid,
      canSubmit: reg.status === REQUEST_STATUS.UNSUBMITTED && reg.requestedByNid === nid && namesFilled && !hasErrors(issues) && !!notice && !openCorrection && route.ok,
      route: route.route,
      daysSinceBirth: route.daysSinceBirth,
      notice,
      noticeError,
      parents: { mother: this.parentView(mother.record, mother.found, mother.residence), father: father ? this.parentView(father.record, father.found, father.residence) : null, fatherFromNotice: ev.fatherFromNotice },
      child: { lastNameKh: fields.lastNameKh, firstNameKh: fields.firstNameKh, lastNameEn: fields.lastNameEn, firstNameEn: fields.firstNameEn },
      commune: await this.moi.communeOf(reg.communeCode),
      residenceAtBirth: await this.moi.residence(fields),
      placeOfBirth: await this.moi.place(fields.placeOfBirthCode),
      issues,
      confirmation: reg.confirmationMethod && reg.confirmedAt ? { method: reg.confirmationMethod, confirmedAt: reg.confirmedAt.toISOString() } : null,
      clerkChanges: (reg.clerkChanges as unknown as Array<{ field: string; old: unknown; new: unknown }> | null) ?? [],
      reconfirmation: (() => {
        const r = reg.reconfirmation as unknown as { method: string; at: string } | null;
        return r ? { method: r.method, confirmedAt: r.at } : null;
      })(),
      requestedAt: (reg.requestedAt ?? reg.createdAt).toISOString(),
      submittedAt: reg.submittedAt?.toISOString() ?? null,
      kidc: reg.rootRecordId,
      qrToken: rec ? this.moi.qrFor(rec) : null,
      registeredAt: rec?.registeredAt.toISOString() ?? null,
    };
  }

  /**
   * The parent enters the child's name (Khmer + Latin), and the father's ID number when the notice has none. Hospital
   * data and identity data are refused with their owner (FIELD_OWNED_BY_MOH / FIELD_OWNED_BY_GDI). A name that breaks a
   * rule → 422, nothing saved.
   */
  async update(id: string, nid: string, patch: Record<string, unknown>) {
    const reg = await this.mine(id, nid);
    this.ownDraft(reg, nid);
    const ev = (reg.evidence as unknown as Evidence | null) ?? { fatherFromNotice: false };
    const keys = Object.keys(patch).filter((k) => patch[k] !== undefined);
    const check = checkParentEdit(keys, { noticeHasFather: ev.fatherFromNotice });
    if (!check.ok) {
      const how =
        check.owner === 'MOH'
          ? 'Use “រាយការណ៍កំហុស” to ask the hospital to correct its notice'
          : check.owner === 'GDI'
            ? 'Identity data is corrected through the GDI correction process'
            : 'This field cannot be changed here';
      throw apiError(422, check.code, `${check.field} cannot be changed in this request. ${how}`, { field: check.field, owner: check.owner });
    }
    const current = this.moi.regFields(reg);
    const next: DraftFields = { ...current };
    for (const k of ['lastNameKh', 'firstNameKh'] as const) if (typeof patch[k] === 'string') next[k] = normaliseKhmerName(patch[k] as string);
    for (const k of ['lastNameEn', 'firstNameEn'] as const) if (typeof patch[k] === 'string') next[k] = normaliseLatinName(patch[k] as string);
    if (typeof patch['fatherIdNumber'] === 'string') {
      const fid = (patch['fatherIdNumber'] as string).trim();
      next.father = fid ? this.parentOf(fid, await this.gdiIdentity(fid)) : null;
    }
    const issues = await this.moi.validate(next, { notification: { gender: next.gender, birthDate: next.dob }, excludeRegistrationId: id });
    // Only what this edit touched blocks the save (the other names may still be empty while the parent types).
    const relevant = issues.filter(
      (i) => i.severity === 'ERROR' && ((keys.includes(i.field) && (CHILD_NAME_FIELDS as readonly string[]).includes(i.field)) || (i.field.startsWith('father') && keys.includes('fatherIdNumber'))),
    );
    if (relevant.length) throw apiError(422, ErrorCode.VALIDATION_FAILED, 'Not saved: fix the errors below', { issues: relevant });
    await this.db.registration.update({ where: { id }, data: { ...this.moi.toDb(next), issues: json(issues), parentEditedAt: new Date() } });
    return this.view(id, nid);
  }

  /**
   * Confirm and submit: the informant's confirmation (CamDigiKey in the portal, a thumbprint at the commune office).
   * MoI pulls the notice and the parents once more, checks the names, the 30-day rule and that no hospital correction is
   * open, stores the notice fields it used with their version and hash, routes the request to the commune of the
   * parents' residence, marks the unclaimed notice claimed and tells MOH.
   */
  async submit(id: string, nid: string, confirmation: Confirmation) {
    const reg = await this.mine(id, nid);
    this.ownDraft(reg, nid);
    const notice = await this.pullNotice({ noticeRef: reg.notificationRef! }, nid);
    if (notice.corrections.some((c) => c.status === 'OPEN')) {
      throw apiError(409, 'HOSPITAL_CORRECTION_OPEN', 'The hospital has not answered your correction request yet: submit once it has corrected the notice');
    }
    const route = routeCheck(notice.birthDate, todayIct());
    if (!route.ok) throw apiError(409, 'LATE_REGISTRATION', `The birth was ${route.daysSinceBirth} days ago: the late-registration rules apply`, { route: 'BIRTH_DECLARATION', daysSinceBirth: route.daysSinceBirth });
    if (await this.db.registration.findUnique({ where: { confirmationRef: confirmation.ref }, select: { id: true } })) {
      throw apiError(409, 'CONFIRMATION_ALREADY_USED', 'This confirmation was already used: confirm again');
    }
    const current = this.moi.regFields(reg);
    const nids = [current.mother.idNumber, current.father?.idNumber].filter((n): n is string => !!n);
    const ids = new Map(await Promise.all(nids.map(async (n) => [n, await this.gdiIdentity(n)] as const)));
    const fields: DraftFields = {
      ...current,
      gender: notice.childGender,
      dob: notice.birthDate,
      lunarDob: computeLunarDate(notice.birthDate),
      mother: this.parentOf(current.mother.idNumber ?? notice.motherNid, ids.get(current.mother.idNumber ?? '') ?? null),
      father: current.father?.idNumber ? this.parentOf(current.father.idNumber, ids.get(current.father.idNumber) ?? null) : current.father,
    };
    const missingName = CHILD_NAME_FIELDS.filter((k) => !fields[k].trim());
    if (missingName.length) throw apiError(422, ErrorCode.VALIDATION_FAILED, 'Enter the child’s name in Khmer and Latin letters first', { missing: missingName });
    const issues = await this.moi.validate(fields, { notification: { gender: fields.gender, birthDate: fields.dob }, excludeRegistrationId: id });
    if (hasErrors(issues)) throw apiError(422, ErrorCode.VALIDATION_FAILED, 'Not submitted: fix the errors below', { issues });
    const { corrections: _c, status: _s, ...used } = notice;
    const ev: Evidence = {
      fatherFromNotice: !!notice.fatherNid,
      notice: used,
      noticeVersion: notice.version,
      noticeHash: notice.hash,
      pulledAt: new Date().toISOString(),
      gdi: nids.map((n) => ({ nid: n, found: !!ids.get(n) })),
    };
    const now = new Date();
    await this.db.registration.update({
      where: { id },
      data: {
        ...this.moi.toDb(fields),
        status: REQUEST_STATUS.SUBMITTED,
        birthAt: new Date(notice.birthAt),
        hospitalId: notice.placeOfDelivery.hospitalId,
        notifiedGender: notice.childGender,
        notifiedBirthAt: new Date(notice.birthAt),
        notifiedPlaceCode: notice.placeOfDelivery.villageCode,
        evidence: json(ev),
        noticeVersion: notice.version,
        noticeHash: notice.hash,
        confirmedSnapshot: json(snapshotOf(fields)),
        clerkChanges: json([]),
        confirmationMethod: confirmation.method,
        confirmationRef: confirmation.ref,
        confirmedByNid: nid,
        confirmedAt: now,
        submittedAt: now,
        issues: json(issues),
      },
    });
    await this.db.birthSignal.upsert({
      where: { noticeRef: notice.noticeRef },
      create: { noticeRef: notice.noticeRef, residenceCommuneCode: notice.parentsResidence.communeCode, birthDate: parseDateOnly(notice.birthDate), claimedAt: now, registrationId: id },
      update: { claimedAt: now, registrationId: id },
    });
    try {
      await this.gateway.call({ method: 'POST', member: MemberCode.MOH, service: ServiceCode.setBirthNoticeStatus, path: notice.noticeRef, body: { status: 'CLAIMED' } });
    } catch (err) {
      this.log.warn(`setBirthNoticeStatus CLAIMED for ${notice.noticeRef} failed: ${String(err)}`);
    }
    return this.view(id, nid);
  }

  /** The one re-confirmation after a clerk change: the parent saw old → new; the birth is then registered. */
  async reconfirm(id: string, nid: string, confirmation: Confirmation) {
    const reg = await this.mine(id, nid);
    if (reg.requestedByNid !== nid) throw apiError(403, 'NOT_THE_REQUESTER', 'Only the parent who submitted the request can re-confirm it');
    const check = reconfirmCheck(reg.status);
    if (!check.ok) throw apiError(409, check.code, check.message);
    const at = new Date();
    const changes = (reg.clerkChanges as unknown as unknown[] | null) ?? [];
    await this.moi.register(reg, null, {
      reconfirmation: json({ method: confirmation.method, ref: confirmation.ref, at: at.toISOString(), changes }),
      confirmedSnapshot: json(snapshotOf(this.moi.regFields(reg))),
      approvedAt: at,
    });
    if (notifiesRequester(reg.requestChannel)) await this.moi.notifyCitizen([nid], 'BIRTH_REGISTERED', `/portal?request=${id}`);
    return this.view(id, nid);
  }

  // ── the commune ─────────────────────────────────────────────────────────
  /** Step 8: notice ref valid at MOH, IDs valid at GDI, 30-day rule, duplicates, marriage record lookup. */
  async checksFor(reg: Registration): Promise<AutoCheck[] | null> {
    if (reg.source !== REGISTRATION_SOURCE.HOSPITAL || !reg.submittedAt || !reg.notificationRef || !NOTICE_REF_PATTERN.test(reg.notificationRef)) return null;
    let notice: PulledNotice | null = null;
    try {
      notice = await this.pullNotice({ noticeRef: reg.notificationRef }, reg.requestedByNid ?? reg.motherIdNumber ?? '');
    } catch {
      notice = null;
    }
    const nids = [reg.motherIdNumber, reg.fatherIdNumber].filter((n): n is string => !!n);
    const ids = await Promise.all(nids.map(async (n) => ({ nid: n, found: !!(await this.gdiIdentity(n).catch(() => null)) })));
    const dupes = reg.motherIdNumber
      ? await this.db.registration.findMany({
          where: { id: { not: reg.id }, motherIdNumber: reg.motherIdNumber, dob: reg.dob, status: { not: REQUEST_STATUS.UNSUBMITTED } },
          select: { id: true, rootRecordId: true },
        })
      : [];
    return autoChecks({
      notice: { found: !!notice, version: notice?.version ?? null, confirmedVersion: reg.noticeVersion },
      ids,
      birthDate: dateOnly(reg.dob),
      submittedOn: toIctDateString(reg.submittedAt),
      duplicates: dupes.map((d) => d.rootRecordId ?? `draft ${d.id}`),
      hasFather: !!reg.fatherIdNumber,
    });
  }

  /** The clerk's view of a registration, with the automatic checks for a submitted hospital request. */
  async clerkView(id: string, withChecks = true) {
    const reg = await this.db.registration.findUnique({ where: { id } });
    if (!reg) throw apiError(404, ErrorCode.NOT_FOUND, `Registration ${id} not found`);
    return { ...(await this.moi.present(reg)), autoChecks: withChecks ? await this.checksFor(reg) : null };
  }

  /** The clerk approves a submitted request with no changes: registered directly (no second confirmation). */
  async approve(id: string) {
    const reg = await this.db.registration.findUnique({ where: { id } });
    if (!reg) throw apiError(404, ErrorCode.NOT_FOUND, `Registration ${id} not found`);
    const ok = approveCheck(reg.status);
    if (!ok.ok) throw apiError(409, ok.code, ok.message);
    const checks = await this.checksFor(reg);
    if (checks && !autoChecksPass(checks)) throw apiError(422, 'AUTO_CHECKS_FAILED', 'An automatic check failed: see the checks', { checks });
    const result = await this.moi.register(reg, null, { approvedAt: new Date() });
    if (notifiesRequester(reg.requestChannel) && reg.requestedByNid) await this.moi.notifyCitizen([reg.requestedByNid], 'BIRTH_REGISTERED', `/portal?request=${id}`);
    return { ...result, autoChecks: checks };
  }

  // ── the commune office: the clerk opens the same form for the family ────
  private async officeReg(id: string) {
    const reg = await this.db.registration.findUnique({ where: { id } });
    if (!reg || reg.requestChannel !== 'COMMUNE_OFFICE' || !reg.requestedByNid) throw apiError(404, ErrorCode.NOT_FOUND, 'No such commune-office request');
    return reg;
  }

  async officeView(id: string) {
    const reg = await this.officeReg(id);
    return this.view(id, reg.requestedByNid!);
  }

  async officeUpdate(id: string, patch: Record<string, unknown>) {
    const reg = await this.officeReg(id);
    return this.update(id, reg.requestedByNid!, patch);
  }

  /** The informant confirms with a thumbprint on the printed form, at the counter. */
  async officeSubmit(id: string) {
    const reg = await this.officeReg(id);
    return this.submit(id, reg.requestedByNid!, { method: 'THUMBPRINT', ref: `THUMBPRINT:${id}:${Date.now()}` });
  }

  async officeReconfirm(id: string) {
    const reg = await this.officeReg(id);
    return this.reconfirm(id, reg.requestedByNid!, { method: 'THUMBPRINT', ref: `THUMBPRINT:${id}:${Date.now()}` });
  }

  // ── for the portal: births waiting for this person's confirmation ───────
  /** Paper certificates and declarations still confirm after the clerk sends them (registration.awaiting_parent). */
  async confirmations(nid: string) {
    const rows = await this.db.registration.findMany({
      where: {
        source: { in: [REGISTRATION_SOURCE.PAPER, REGISTRATION_SOURCE.DECLARATION, REGISTRATION_SOURCE.HOSPITAL] },
        status: { in: ['AWAITING_PARENT', 'CONFIRMED'] },
        requestChannel: null,
        OR: [{ motherIdNumber: nid }, { fatherIdNumber: nid }, { subjectIdNumber: nid }],
      },
      orderBy: { updatedAt: 'desc' },
      take: 20,
    });
    const mine = rows.filter((r) => this.moi.confirmersOf(r).nids.includes(nid) || r.confirmedByNid === nid);
    return {
      confirmations: await Promise.all(
        mine.map(async (r) => {
          const p = await this.moi.place(r.placeOfBirthCode);
          return {
            registrationId: r.id,
            status: r.status === 'CONFIRMED' ? 'CONFIRMED' : 'PENDING',
            childNameKh: `${r.lastNameKh} ${r.firstNameKh}`.trim(),
            childNameEn: `${r.lastNameEn} ${r.firstNameEn}`.trim(),
            gender: r.gender,
            dob: dateOnly(r.dob),
            placeOfBirth: [p.village, p.commune, p.district, p.province].filter(Boolean).join(', ') || null,
            confirmerRole: this.moi.confirmersOf(r).role,
            kidc: r.rootRecordId,
            createdAt: r.createdAt.toISOString(),
          };
        }),
      ),
    };
  }

  /** GDI-owned: a register entry for a parent (getParentIdentity, MoI only). */
  async idRegisterIdentity(nid: string): Promise<GdiIdentity> {
    const c = await this.db.nationalIdCitizen.findUnique({ where: { nid } });
    if (!c) throw apiError(404, ErrorCode.NOT_FOUND, `NID ${nid} not found in the national ID register`);
    const parent = await this.moi.parentFromRegister(c);
    return {
      nid: c.nid,
      lastNameKh: c.lastNameKh,
      firstNameKh: c.firstNameKh,
      lastNameEn: c.lastNameEn,
      firstNameEn: c.firstNameEn,
      gender: c.gender,
      dob: dateOnly(c.dob),
      nationality: c.nationality,
      placeOfBirth: parent.placeOfBirth,
      residence: await this.moi.residence({ residenceVillageCode: c.residenceVillageCode }),
    };
  }
}

