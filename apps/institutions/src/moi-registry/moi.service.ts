import { Injectable, Logger } from '@nestjs/common';
import {
  CORRECTION_FIELDS,
  CorrectionType,
  ErrorCode,
  EventType,
  GuardiansView,
  MemberCode,
  ParentName,
  ParentNid,
  RootRecordView,
  dateOnly,
  isIsoDate,
  normaliseKhmerName,
  normaliseLatinName,
  parseDateOnly,
  pickFields,
  randomToken,
  toIctDateString,
  todayIct,
} from '@rr/shared';
import { apiError } from '../common/api-error';
import { instConfig } from '../common/config';
import { GatewayClient } from '../common/gateway-client';
import { assessCorrection } from './corrections';
import { CorrectionDto, CreateDraftDto, UpdateDraftDto } from './dto';
import type { AdminArea, Prisma, Registration, RootRecord } from './generated/prisma/client';
import { computeLunarDate } from './lunar';
import { MoiPrisma } from './moi-prisma.service';
import { signQr, verifyQr } from './qr';
import { allocateRootRecordId } from './root-record-id';
import { DraftFields, ValidationIssue, hasErrors, validateDraft } from './validation';

const json = (v: unknown) => v as Prisma.InputJsonValue;

@Injectable()
export class MoiService {
  private readonly log = new Logger('MOI');
  private readonly gateway = new GatewayClient(MemberCode.MOI);
  private areaCache: Map<string, AdminArea> | null = null;

  constructor(private readonly db: MoiPrisma) {}

  // ── reference data ──────────────────────────────────────────────────────
  async areas(): Promise<Map<string, AdminArea>> {
    if (!this.areaCache) {
      const rows = await this.db.adminArea.findMany();
      this.areaCache = new Map(rows.map((a) => [a.code, a]));
    }
    return this.areaCache;
  }

  async listAreas() {
    return [...(await this.areas()).values()].sort((a, b) => a.code.localeCompare(b.code));
  }

  private async chain(communeCode: string): Promise<{ province: AdminArea; district: AdminArea; commune: AdminArea } | null> {
    const areas = await this.areas();
    const commune = areas.get(communeCode);
    const district = commune?.parentCode ? areas.get(commune.parentCode) : undefined;
    const province = district?.parentCode ? areas.get(district.parentCode) : undefined;
    return commune && district && province ? { province, district, commune } : null;
  }

  // ── validation ──────────────────────────────────────────────────────────
  private async validate(
    f: DraftFields,
    opts: { notification: { sex: string; birthDate: string; placeCode: string } | null; hospitalId: string | null; excludeRegistrationId?: string },
  ): Promise<ValidationIssue[]> {
    const [mother, father, hospital, same] = await Promise.all([
      this.db.nationalIdCitizen.findUnique({ where: { nid: f.motherNid } }),
      f.fatherNid ? this.db.nationalIdCitizen.findUnique({ where: { nid: f.fatherNid } }) : null,
      opts.hospitalId ? this.db.hospitalLocation.findUnique({ where: { hospitalId: opts.hospitalId } }) : null,
      isIsoDate(f.dateOfBirth)
        ? this.db.registration.findMany({
            where: {
              motherNid: f.motherNid,
              dateOfBirth: parseDateOnly(f.dateOfBirth),
              ...(opts.excludeRegistrationId ? { id: { not: opts.excludeRegistrationId } } : {}),
            },
          })
        : [],
    ]);
    const cit = (c: typeof mother) => (c ? { nid: c.nid, dateOfBirth: dateOnly(c.dateOfBirth), sex: c.sex } : null);
    return validateDraft(f, {
      today: todayIct(),
      notification: opts.notification,
      hospitalCommuneCode: hospital?.communeCode ?? null,
      areas: await this.areas(),
      mother: cit(mother),
      father: cit(father),
      sameMotherSameDob: same.map((r) => ({ ref: r.rootRecordId ?? `draft ${r.id}`, nameKh: r.nameKh, nameLatin: r.nameLatin })),
      expectedLunar: isIsoDate(f.dateOfBirth) ? computeLunarDate(f.dateOfBirth) : f.lunarDateOfBirth,
    });
  }

  private regFields(r: Registration | RootRecord): DraftFields {
    return {
      nameKh: r.nameKh,
      nameLatin: r.nameLatin,
      sex: r.sex,
      dateOfBirth: dateOnly(r.dateOfBirth),
      lunarDateOfBirth: r.lunarDateOfBirth,
      provinceCode: r.provinceCode,
      districtCode: r.districtCode,
      communeCode: r.communeCode,
      placeOfBirthCode: r.placeOfBirthCode,
      motherNid: r.motherNid,
      fatherNid: r.fatherNid,
    };
  }

  private notificationOf(r: Registration) {
    return r.notifiedSex && r.notifiedBirthAt && r.notifiedPlaceCode
      ? { sex: r.notifiedSex, birthDate: toIctDateString(r.notifiedBirthAt), placeCode: r.notifiedPlaceCode }
      : null;
  }

  private present(r: Registration) {
    return {
      registrationId: r.id,
      status: r.status,
      notificationRef: r.notificationRef,
      hospitalId: r.hospitalId,
      fields: this.regFields(r),
      notified: this.notificationOf(r),
      issues: r.issues as unknown as ValidationIssue[],
      rootRecordId: r.rootRecordId,
      createdAt: r.createdAt.toISOString(),
      updatedAt: r.updatedAt.toISOString(),
    };
  }

  /** Registrar inbox (newest first). */
  async listRegistrations(statuses: string[]) {
    const rows = await this.db.registration.findMany({
      where: { notificationRef: { not: null }, ...(statuses.length ? { status: { in: statuses } } : {}) },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
    return rows.map((r) => this.present(r));
  }

  /** Clerk is done: ask the parents (through CamDigiKey) to confirm. */
  async sendToParents(id: string) {
    const reg = await this.db.registration.findUnique({ where: { id } });
    if (!reg) throw apiError(404, ErrorCode.NOT_FOUND, `Registration ${id} not found`);
    if (reg.status !== 'DRAFT') throw apiError(409, 'NOT_A_DRAFT', `Registration is already ${reg.status}`);
    const fields = this.regFields(reg);
    const issues = await this.validate(fields, { notification: this.notificationOf(reg), hospitalId: reg.hospitalId, excludeRegistrationId: id });
    if (hasErrors(issues)) throw apiError(422, ErrorCode.VALIDATION_FAILED, 'Fix the errors before sending to the parents', { issues });
    const hospital = reg.hospitalId ? await this.db.hospitalLocation.findUnique({ where: { hospitalId: reg.hospitalId } }) : null;
    const saved = await this.db.registration.update({ where: { id }, data: { status: 'AWAITING_PARENT', issues: json(issues) } });
    await this.publishSafe(EventType.RegistrationAwaitingParent, null, {
      registrationId: id,
      parentNids: [reg.motherNid, ...(reg.fatherNid ? [reg.fatherNid] : [])],
      child: { nameKh: reg.nameKh, nameLatin: reg.nameLatin, sex: reg.sex, dateOfBirth: fields.dateOfBirth },
      hospitalName: hospital?.name ?? null,
      communeCode: reg.communeCode,
    });
    return this.present(saved);
  }

  private async publishSafe(eventType: EventType, subject: string | null, data: unknown): Promise<string | null> {
    try {
      return (await this.gateway.publish(eventType, subject, data)).eventId;
    } catch (err) {
      this.log.warn(`${eventType} publish failed: ${String(err)}`);
      return null;
    }
  }

  // ── lookups for other institutions (gateway only) ───────────────────────
  async citizenSummary(nid: string) {
    const c = await this.db.nationalIdCitizen.findUnique({ where: { nid } });
    if (!c) throw apiError(404, ErrorCode.NOT_FOUND, `NID ${nid} not found in the national ID register`);
    return { nid: c.nid, nameKh: c.nameKh, nameLatin: c.nameLatin };
  }

  /** The children of a parent, for the CamDigiKey family view. */
  async children(parentNid: string) {
    const recs = await this.db.rootRecord.findMany({
      where: { status: 'ACTIVE', OR: [{ motherNid: parentNid }, { fatherNid: parentNid }] },
      orderBy: { dateOfBirth: 'asc' },
    });
    return {
      parentNid,
      children: recs.map((r) => ({
        rootRecordId: r.rootRecordId,
        nameKh: r.nameKh,
        nameLatin: r.nameLatin,
        sex: r.sex,
        dateOfBirth: dateOnly(r.dateOfBirth),
        lunarDateOfBirth: r.lunarDateOfBirth,
        relationship: r.motherNid === parentNid ? 'MOTHER' : 'FATHER',
        issuedAt: r.issuedAt.toISOString(),
        qrToken: this.qrFor(r),
      })),
    };
  }

  private qrFor(r: RootRecord): string {
    return signQr({ q: r.qrTokenId, c: r.communeCode, d: todayIct(r.issuedAt), v: 1 });
  }

  // ── clerk console ───────────────────────────────────────────────────────
  async searchRecords(q: string | undefined) {
    const term = (q ?? '').trim();
    const recs = await this.db.rootRecord.findMany({
      where: term
        ? {
            OR: [
              { rootRecordId: { contains: term, mode: 'insensitive' } },
              { nameLatin: { contains: term, mode: 'insensitive' } },
              { nameKh: { contains: term } },
            ],
          }
        : {},
      orderBy: { updatedAt: 'desc' },
      take: 50,
    });
    return recs.map((r) => ({
      rootRecordId: r.rootRecordId,
      nameKh: r.nameKh,
      nameLatin: r.nameLatin,
      sex: r.sex,
      dateOfBirth: dateOnly(r.dateOfBirth),
      status: r.status,
      version: r.version,
      updatedAt: r.updatedAt.toISOString(),
    }));
  }

  async clerkRecord(rootRecordId: string) {
    const rec = await this.db.rootRecord.findUnique({ where: { rootRecordId } });
    if (!rec) throw apiError(404, ErrorCode.NOT_FOUND, `Root record ${rootRecordId} not found`);
    return { record: await this.view(rec), version: rec.version, status: rec.status, internal: this.regFields(rec) };
  }

  /** Data for the printable A5 certificate, incl. the signed QR (Ed25519 is deterministic → same token). */
  async certificate(rootRecordId: string) {
    const rec = await this.activeRecord(rootRecordId);
    const areas = await this.areas();
    const commune = areas.get(rec.communeCode);
    const district = commune?.parentCode ? areas.get(commune.parentCode) : undefined;
    const province = district?.parentCode ? areas.get(district.parentCode) : undefined;
    const qrToken = this.qrFor(rec);
    return {
      record: await this.view(rec),
      version: rec.version,
      issuedAt: rec.issuedAt.toISOString(),
      issueDate: todayIct(rec.issuedAt),
      issuingCommune: {
        code: rec.communeCode,
        nameKh: commune?.nameKh ?? '',
        nameEn: commune?.nameEn ?? '',
        districtKh: district?.nameKh ?? '',
        districtEn: district?.nameEn ?? '',
        provinceKh: province?.nameKh ?? '',
        provinceEn: province?.nameEn ?? '',
      },
      qrToken,
      verifyUrl: `${instConfig.institutionsUrl()}/moi/verify/${qrToken}`,
    };
  }

  // ── drafts ──────────────────────────────────────────────────────────────
  async createDraft(dto: CreateDraftDto) {
    const existing = await this.db.registration.findUnique({ where: { notificationRef: dto.notificationId } });
    if (existing) return this.present(existing);

    const mother = await this.db.nationalIdCitizen.findUnique({ where: { nid: dto.motherNid } });
    const dob = toIctDateString(dto.birthAt);
    const regCommune = mother?.communeCode ?? dto.placeCode;
    const chain = await this.chain(regCommune);
    const fields: DraftFields = {
      nameKh: normaliseKhmerName(dto.proposedNameKh),
      nameLatin: normaliseLatinName(dto.proposedNameLatin),
      sex: dto.childSex,
      dateOfBirth: dob,
      lunarDateOfBirth: computeLunarDate(dob),
      provinceCode: chain?.province.code ?? '',
      districtCode: chain?.district.code ?? '',
      communeCode: regCommune,
      placeOfBirthCode: dto.placeCode,
      motherNid: dto.motherNid,
      fatherNid: dto.fatherNid ?? null,
    };
    const issues = await this.validate(fields, {
      notification: { sex: dto.childSex, birthDate: dob, placeCode: dto.placeCode },
      hospitalId: dto.hospitalId,
    });
    const reg = await this.db.registration.create({
      data: {
        ...fields,
        dateOfBirth: parseDateOnly(dob),
        birthAt: new Date(dto.birthAt),
        notificationRef: dto.notificationId,
        hospitalId: dto.hospitalId,
        notifiedSex: dto.childSex,
        notifiedBirthAt: new Date(dto.birthAt),
        notifiedPlaceCode: dto.placeCode,
        issues: json(issues),
      },
    });
    return this.present(reg);
  }

  async getDraft(id: string) {
    const reg = await this.db.registration.findUnique({ where: { id } });
    if (!reg) throw apiError(404, ErrorCode.NOT_FOUND, `Registration ${id} not found`);
    return this.present(reg);
  }

  /** Clerk edit. Validation runs on every edit; any ERROR blocks the save (nothing is written). */
  async updateDraft(id: string, dto: UpdateDraftDto, dryRun: boolean) {
    const reg = await this.db.registration.findUnique({ where: { id } });
    if (!reg) throw apiError(404, ErrorCode.NOT_FOUND, `Registration ${id} not found`);
    if (reg.status !== 'DRAFT') throw apiError(409, 'NOT_A_DRAFT', `Registration is ${reg.status}`);
    const patch = Object.fromEntries(Object.entries(dto).filter(([, v]) => v !== undefined)) as Partial<DraftFields>;
    const next: DraftFields = { ...this.regFields(reg), ...patch };
    next.nameKh = normaliseKhmerName(next.nameKh);
    next.nameLatin = normaliseLatinName(next.nameLatin);
    if (isIsoDate(next.dateOfBirth)) next.lunarDateOfBirth = computeLunarDate(next.dateOfBirth);
    const issues = await this.validate(next, { notification: this.notificationOf(reg), hospitalId: reg.hospitalId, excludeRegistrationId: id });
    if (dryRun) return { valid: !hasErrors(issues), saved: false, issues };
    if (hasErrors(issues)) {
      throw apiError(422, ErrorCode.VALIDATION_FAILED, 'Draft NOT saved: fix the errors below', {
        issues,
        attempted: patch,
      });
    }
    const saved = await this.db.registration.update({
      where: { id },
      data: { ...next, dateOfBirth: parseDateOnly(next.dateOfBirth), issues: json(issues) },
    });
    return this.present(saved);
  }

  /** Parent confirms the draft → CONFIRMED → root record + signed QR. */
  async parentConfirm(id: string, confirmedByNid: string) {
    const reg = await this.db.registration.findUnique({ where: { id } });
    if (!reg) throw apiError(404, ErrorCode.NOT_FOUND, `Registration ${id} not found`);
    if (reg.status !== 'DRAFT' && reg.status !== 'AWAITING_PARENT') throw apiError(409, 'NOT_A_DRAFT', `Registration is already ${reg.status}`);
    if (confirmedByNid !== reg.motherNid && confirmedByNid !== reg.fatherNid) {
      throw apiError(403, ErrorCode.NOT_A_PARENT, 'Only the mother or father named on the draft can confirm it');
    }
    const fields = this.regFields(reg);
    const issues = await this.validate(fields, { notification: this.notificationOf(reg), hospitalId: reg.hospitalId, excludeRegistrationId: id });
    if (hasErrors(issues)) throw apiError(422, ErrorCode.VALIDATION_FAILED, 'Draft has unresolved errors', { issues });

    const issuedAt = new Date();
    const rec = await this.db.$transaction(async (tx) => {
      const rootRecordId = await allocateRootRecordId(tx, reg.communeCode, Number(todayIct(issuedAt).slice(0, 4)));
      const created = await tx.rootRecord.create({
        data: {
          ...fields,
          dateOfBirth: reg.dateOfBirth,
          rootRecordId,
          registrationId: reg.id,
          hospitalId: reg.hospitalId,
          qrTokenId: randomToken(12),
          issuedAt,
        },
      });
      await tx.registration.update({
        where: { id },
        data: { status: 'CONFIRMED', rootRecordId, confirmedByNid, confirmedAt: issuedAt, issues: json(issues) },
      });
      return created;
    });

    const qrToken = this.qrFor(rec);
    await this.publishSafe(EventType.RecordCreated, rec.rootRecordId, { rootRecordId: rec.rootRecordId, notificationRef: reg.notificationRef });
    return {
      rootRecordId: rec.rootRecordId,
      status: 'CONFIRMED',
      issuedAt: rec.issuedAt,
      qrToken,
      verifyUrl: `${instConfig.institutionsUrl()}/moi/verify/${qrToken}`,
      warnings: issues,
      record: await this.view(rec),
    };
  }

  // ── root records ────────────────────────────────────────────────────────
  private async activeRecord(rootRecordId: string): Promise<RootRecord> {
    const rec = await this.db.rootRecord.findUnique({ where: { rootRecordId } });
    if (!rec || rec.status !== 'ACTIVE') throw apiError(404, ErrorCode.NOT_FOUND, `Root record ${rootRecordId} not found`);
    return rec;
  }

  /** Canonical record (the gateway strips fields per ACL ∩ consent). */
  async view(rec: RootRecord): Promise<RootRecordView> {
    const [mother, father, hospital, pob] = await Promise.all([
      this.db.nationalIdCitizen.findUnique({ where: { nid: rec.motherNid } }),
      rec.fatherNid ? this.db.nationalIdCitizen.findUnique({ where: { nid: rec.fatherNid } }) : null,
      rec.hospitalId ? this.db.hospitalLocation.findUnique({ where: { hospitalId: rec.hospitalId } }) : null,
      this.chain(rec.placeOfBirthCode),
    ]);
    const parents: ParentName[] = [];
    const parentNids: ParentNid[] = [];
    for (const [relationship, c] of [
      ['MOTHER', mother],
      ['FATHER', father],
    ] as const) {
      if (!c) continue;
      parents.push({ relationship, nameKh: c.nameKh, nameLatin: c.nameLatin });
      parentNids.push({ relationship, nid: c.nid });
    }
    return {
      rootRecordId: rec.rootRecordId,
      nameKh: rec.nameKh,
      nameLatin: rec.nameLatin,
      dateOfBirth: dateOnly(rec.dateOfBirth),
      sex: rec.sex as 'M' | 'F',
      lunarDateOfBirth: rec.lunarDateOfBirth,
      placeOfBirth: {
        provinceCode: pob?.province.code ?? '',
        districtCode: pob?.district.code ?? '',
        communeCode: rec.placeOfBirthCode,
        hospitalId: rec.hospitalId,
        label: [hospital?.name, pob?.commune.nameEn, pob?.district.nameEn, pob?.province.nameEn].filter(Boolean).join(', '),
      },
      parents,
      parentNids,
      nationality: rec.nationality,
    };
  }

  async getRecord(rootRecordId: string): Promise<RootRecordView> {
    return this.view(await this.activeRecord(rootRecordId));
  }

  async guardians(rootRecordId: string): Promise<GuardiansView> {
    const v = await this.getRecord(rootRecordId);
    return { rootRecordId: v.rootRecordId, nameKh: v.nameKh, nameLatin: v.nameLatin, dateOfBirth: v.dateOfBirth, parentNids: v.parentNids };
  }

  // ── corrections ─────────────────────────────────────────────────────────
  /** Apply (or, with dryRun, preview) one of the 9 administrative corrections. */
  async correct(rootRecordId: string, dto: CorrectionDto, dryRun = false) {
    const rec = await this.activeRecord(rootRecordId);
    const current = this.regFields(rec);
    const a = assessCorrection(dto.type, current, dto.changes ?? {});
    if (!a.ok) {
      if (!dryRun && a.error === ErrorCode.COURT_ORDER_REQUIRED) {
        // Make the refusal visible on the CamDX exchange (audit only, no subscribers).
        await this.publishSafe(EventType.CorrectionRejected, rootRecordId, { type: dto.type, reason: a.message });
      }
      throw apiError(422, a.error, a.message, { type: dto.type, changes: dto.changes ?? {} });
    }

    if (a.type === CorrectionType.DUPLICATE_REGISTRATION) {
      if (dryRun) {
        return {
          dryRun: true,
          rootRecordId,
          version: rec.version + 1,
          correctionType: a.type,
          changedFields: [],
          before: {},
          after: {},
          internalChanges: { status: ['ACTIVE', 'CANCELLED_DUPLICATE'] },
          warnings: [],
          eventId: null,
        };
      }
      return this.cancelDuplicate(rec, a.changes.duplicateOf as string, dto);
    }

    const next: DraftFields = { ...current };
    for (const [k, v] of Object.entries(a.changes)) (next as unknown as Record<string, unknown>)[k] = v;
    if (a.type === CorrectionType.DATE_OF_BIRTH || a.type === CorrectionType.LUNAR_DATE_OF_BIRTH) {
      next.lunarDateOfBirth = computeLunarDate(next.dateOfBirth);
    }
    if (JSON.stringify(next) === JSON.stringify(current)) {
      throw apiError(422, ErrorCode.VALIDATION_FAILED, 'Nothing to correct: the record already has these values');
    }
    const issues = await this.validate(next, { notification: null, hospitalId: null, excludeRegistrationId: rec.registrationId });
    if (hasErrors(issues)) throw apiError(422, ErrorCode.VALIDATION_FAILED, 'Corrected record would be invalid', { issues });

    const before = await this.view(rec);
    const internalChanges = Object.fromEntries(
      (Object.keys(next) as (keyof DraftFields)[]).filter((k) => next[k] !== current[k]).map((k) => [k, [current[k], next[k]]]),
    );
    if (dryRun) {
      const after = await this.view({ ...rec, ...next, dateOfBirth: parseDateOnly(next.dateOfBirth) });
      const changedFields = CORRECTION_FIELDS[a.type].filter(
        (f) => JSON.stringify(before[f as keyof RootRecordView]) !== JSON.stringify(after[f as keyof RootRecordView]),
      );
      return {
        dryRun: true,
        rootRecordId,
        version: rec.version + 1,
        correctionType: a.type,
        changedFields,
        before: pickFields(before, changedFields),
        after: pickFields(after, changedFields),
        internalChanges,
        warnings: issues,
        eventId: null,
      };
    }
    const updated = await this.db.rootRecord.update({
      where: { rootRecordId },
      data: { ...next, dateOfBirth: parseDateOnly(next.dateOfBirth), version: rec.version + 1 },
    });
    const after = await this.view(updated);
    const changedFields = CORRECTION_FIELDS[a.type].filter(
      (f) => JSON.stringify(before[f as keyof RootRecordView]) !== JSON.stringify(after[f as keyof RootRecordView]),
    );
    const revision = await this.db.recordRevision.create({
      data: {
        rootRecordId,
        version: updated.version,
        correctionType: a.type,
        changedFields,
        before: json(current),
        after: json(next),
        reason: dto.reason,
        requestedBy: dto.requestedBy,
      },
    });

    let eventId: string | null = null;
    if (changedFields.length > 0) {
      eventId = await this.publishSafe(EventType.RecordCorrected, rootRecordId, {
        version: updated.version,
        correctionType: a.type,
        changedFields,
        record: pickFields(after, changedFields),
      });
      if (eventId) await this.db.recordRevision.update({ where: { id: revision.id }, data: { eventId } });
    }
    return {
      dryRun: false,
      internalChanges,
      rootRecordId,
      version: updated.version,
      correctionType: a.type,
      changedFields,
      before: pickFields(before, changedFields),
      after: pickFields(after, changedFields),
      eventId,
      warnings: issues,
    };
  }

  private async cancelDuplicate(rec: RootRecord, duplicateOf: string, dto: CorrectionDto) {
    if (duplicateOf === rec.rootRecordId) throw apiError(422, ErrorCode.VALIDATION_FAILED, 'A record cannot duplicate itself');
    const survivor = await this.activeRecord(duplicateOf);
    if (survivor.motherNid !== rec.motherNid || dateOnly(survivor.dateOfBirth) !== dateOnly(rec.dateOfBirth)) {
      throw apiError(422, ErrorCode.COURT_ORDER_REQUIRED, 'Records do not share mother and date of birth — not an administrative duplicate');
    }
    const updated = await this.db.rootRecord.update({
      where: { rootRecordId: rec.rootRecordId },
      data: { status: 'CANCELLED_DUPLICATE', duplicateOf, version: rec.version + 1 },
    });
    await this.db.recordRevision.create({
      data: {
        rootRecordId: rec.rootRecordId,
        version: updated.version,
        correctionType: CorrectionType.DUPLICATE_REGISTRATION,
        changedFields: [],
        before: json({ status: rec.status }),
        after: json({ status: updated.status, duplicateOf }),
        reason: dto.reason,
        requestedBy: dto.requestedBy,
      },
    });
    return { rootRecordId: rec.rootRecordId, version: updated.version, correctionType: CorrectionType.DUPLICATE_REGISTRATION, status: updated.status, duplicateOf };
  }

  async history(rootRecordId: string) {
    const rec = await this.db.rootRecord.findUnique({ where: { rootRecordId }, include: { revisions: { orderBy: { version: 'asc' } } } });
    if (!rec) throw apiError(404, ErrorCode.NOT_FOUND, `Root record ${rootRecordId} not found`);
    return { rootRecordId, currentVersion: rec.version, status: rec.status, revisions: rec.revisions };
  }

  // ── public verification (like verify.gov.kh) ────────────────────────────
  async verify(token: string) {
    const p = verifyQr(token);
    if (!p) return { valid: false, reason: 'SIGNATURE_INVALID' };
    const rec = await this.db.rootRecord.findUnique({ where: { qrTokenId: p.q }, select: { status: true, communeCode: true } });
    if (!rec || rec.communeCode !== p.c) return { valid: false, reason: 'UNKNOWN_CERTIFICATE' };
    if (rec.status !== 'ACTIVE') return { valid: false, reason: 'CANCELLED' };
    const commune = (await this.areas()).get(p.c);
    return {
      valid: true,
      document: 'BIRTH_CERTIFICATE',
      issuingCommune: { code: p.c, nameKh: commune?.nameKh ?? null, nameEn: commune?.nameEn ?? null },
      issueDate: p.d,
    };
  }
}
