import { Injectable, Logger } from '@nestjs/common';
import {
  CORRECTION_FIELDS,
  CorrectionType,
  ErrorCode,
  EventType,
  GuardianRef,
  GuardiansView,
  MemberCode,
  ParentRecord,
  Place,
  RegistrationAwaitingParentData,
  Residence,
  RootRecordView,
  dateOnly,
  fullNameEn,
  fullNameKh,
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
import { CorrectionDto, CreateDraftDto, ParentPatchDto, UpdateDraftDto } from './dto';
import { Prisma, type AdminArea, type NationalIdCitizen, type Registration, type RootRecord } from './generated/prisma/client';
import { computeLunarDate } from './lunar';
import { MoiPrisma } from './moi-prisma.service';
import { signQr, verifyQr } from './qr';
import { allocateCertificateNo, allocateRootRecordId } from './root-record-id';
import { CitizenRef, DraftFields, ValidationIssue, hasErrors, validateDraft } from './validation';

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

  // ── places and parents ──────────────────────────────────────────────────
  /** Place names (Khmer) for a commune code from the admin-area list + a village. */
  private async place(communeCode: string, village: string): Promise<Place> {
    const c = await this.chain(communeCode);
    return { village, commune: c?.commune.nameKh ?? '', district: c?.district.nameKh ?? '', province: c?.province.nameKh ?? '', country: 'កម្ពុជា' };
  }

  private async residence(f: Pick<DraftFields, 'communeCode' | 'residenceVillage'>): Promise<Residence> {
    const { country: _country, ...rest } = await this.place(f.communeCode, f.residenceVillage);
    return rest;
  }

  private parentFromRegister(c: NationalIdCitizen): ParentRecord {
    return {
      lastNameKh: c.lastNameKh,
      firstNameKh: c.firstNameKh,
      lastNameEn: c.lastNameEn,
      firstNameEn: c.firstNameEn,
      nationality: c.nationality,
      dob: dateOnly(c.dob),
      placeOfBirth: { village: c.pobVillage, commune: c.pobCommune, district: c.pobDistrict, province: c.pobProvince, country: c.pobCountry },
      idNumber: c.nid,
    };
  }

  /** A parent known only by an ID number that is not in the register: validation will flag it. */
  private unknownParent(idNumber: string | null): ParentRecord {
    return {
      lastNameKh: '',
      firstNameKh: '',
      lastNameEn: '',
      firstNameEn: '',
      nationality: 'KHM',
      dob: '',
      placeOfBirth: { village: '', commune: '', district: '', province: '', country: '' },
      idNumber,
    };
  }

  private async parentById(idNumber: string): Promise<ParentRecord> {
    const c = await this.db.nationalIdCitizen.findUnique({ where: { nid: idNumber } });
    return c ? this.parentFromRegister(c) : this.unknownParent(idNumber);
  }

  /** Merge a clerk's patch into a parent; a new ID number re-fills the parent from the register first. */
  private async patchParent(current: ParentRecord | null, patch: ParentPatchDto | undefined): Promise<ParentRecord | null> {
    if (!patch) return current;
    let base = current ?? this.unknownParent(null);
    if (patch.idNumber && patch.idNumber !== current?.idNumber) base = await this.parentById(patch.idNumber);
    const { placeOfBirth, idNumber: _id, ...rest } = patch;
    const defined = Object.fromEntries(Object.entries(rest).filter(([, v]) => v !== undefined));
    const pob = placeOfBirth ? Object.fromEntries(Object.entries(placeOfBirth).filter(([, v]) => v !== undefined)) : {};
    return { ...base, ...defined, placeOfBirth: { ...base.placeOfBirth, ...pob } };
  }

  private citizenRef(c: NationalIdCitizen | null): CitizenRef | null {
    return c
      ? { nid: c.nid, lastNameKh: c.lastNameKh, firstNameKh: c.firstNameKh, lastNameEn: c.lastNameEn, firstNameEn: c.firstNameEn, dob: dateOnly(c.dob), gender: c.gender }
      : null;
  }

  // ── validation ──────────────────────────────────────────────────────────
  private async validate(
    f: DraftFields,
    opts: { notification: { gender: string; birthDate: string; placeCode: string } | null; hospitalId: string | null; excludeRegistrationId?: string },
  ): Promise<ValidationIssue[]> {
    const motherId = f.mother?.idNumber ?? null;
    const fatherId = f.father?.idNumber ?? null;
    const [mother, father, hospital, same] = await Promise.all([
      motherId ? this.db.nationalIdCitizen.findUnique({ where: { nid: motherId } }) : null,
      fatherId ? this.db.nationalIdCitizen.findUnique({ where: { nid: fatherId } }) : null,
      opts.hospitalId ? this.db.hospitalLocation.findUnique({ where: { hospitalId: opts.hospitalId } }) : null,
      motherId && isIsoDate(f.dob)
        ? this.db.registration.findMany({
            where: {
              motherIdNumber: motherId,
              dob: parseDateOnly(f.dob),
              ...(opts.excludeRegistrationId ? { id: { not: opts.excludeRegistrationId } } : {}),
            },
          })
        : [],
    ]);
    return validateDraft(f, {
      today: todayIct(),
      notification: opts.notification,
      hospitalCommuneCode: hospital?.communeCode ?? null,
      areas: await this.areas(),
      mother: this.citizenRef(mother),
      father: this.citizenRef(father),
      sameMotherSameDob: same.map((r) => ({ ref: r.rootRecordId ?? `draft ${r.id}`, nameKh: fullNameKh(r), nameEn: fullNameEn(r) })),
      expectedLunar: isIsoDate(f.dob) ? computeLunarDate(f.dob) : null,
    });
  }

  private regFields(r: Registration | RootRecord): DraftFields {
    return {
      lastNameKh: r.lastNameKh,
      firstNameKh: r.firstNameKh,
      lastNameEn: r.lastNameEn,
      firstNameEn: r.firstNameEn,
      gender: r.gender,
      dob: dateOnly(r.dob),
      lunarDob: r.lunarDob,
      nationality: r.nationality,
      placeOfBirthCode: r.placeOfBirthCode,
      pobVillage: r.pobVillage,
      provinceCode: r.provinceCode,
      districtCode: r.districtCode,
      communeCode: r.communeCode,
      residenceVillage: r.residenceVillage,
      mother: r.mother as unknown as ParentRecord,
      father: (r.father as unknown as ParentRecord | null) ?? null,
    };
  }

  /** DraftFields → columns shared by registration and root_record. */
  private toDb(f: DraftFields) {
    return {
      lastNameKh: f.lastNameKh,
      firstNameKh: f.firstNameKh,
      lastNameEn: f.lastNameEn,
      firstNameEn: f.firstNameEn,
      gender: f.gender,
      dob: parseDateOnly(f.dob),
      lunarDob: f.lunarDob,
      nationality: f.nationality,
      placeOfBirthCode: f.placeOfBirthCode,
      pobVillage: f.pobVillage,
      provinceCode: f.provinceCode,
      districtCode: f.districtCode,
      communeCode: f.communeCode,
      residenceVillage: f.residenceVillage,
      mother: json(f.mother),
      father: f.father ? json(f.father) : Prisma.DbNull,
      motherIdNumber: f.mother?.idNumber ?? null,
      fatherIdNumber: f.father?.idNumber ?? null,
    };
  }

  private notificationOf(r: Registration) {
    return r.notifiedGender && r.notifiedBirthAt && r.notifiedPlaceCode
      ? { gender: r.notifiedGender, birthDate: toIctDateString(r.notifiedBirthAt), placeCode: r.notifiedPlaceCode }
      : null;
  }

  private async present(r: Registration) {
    const fields = this.regFields(r);
    return {
      registrationId: r.id,
      status: r.status,
      notificationRef: r.notificationRef,
      fields,
      placeOfBirth: await this.place(fields.placeOfBirthCode, fields.pobVillage),
      residenceAtBirth: await this.residence(fields),
      notified: this.notificationOf(r),
      issues: r.issues as unknown as ValidationIssue[],
      kidc: r.rootRecordId,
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
    return Promise.all(rows.map((r) => this.present(r)));
  }

  /** Clerk is done: ask the parents (through CamDigiKey) to confirm. */
  async sendToParents(id: string) {
    const reg = await this.db.registration.findUnique({ where: { id } });
    if (!reg) throw apiError(404, ErrorCode.NOT_FOUND, `Registration ${id} not found`);
    if (reg.status !== 'DRAFT') throw apiError(409, 'NOT_A_DRAFT', `Registration is already ${reg.status}`);
    const fields = this.regFields(reg);
    const issues = await this.validate(fields, { notification: this.notificationOf(reg), hospitalId: reg.hospitalId, excludeRegistrationId: id });
    if (hasErrors(issues)) throw apiError(422, ErrorCode.VALIDATION_FAILED, 'Fix the errors before sending to the parents', { issues });
    const saved = await this.db.registration.update({ where: { id }, data: { status: 'AWAITING_PARENT', issues: json(issues) } });
    const data: RegistrationAwaitingParentData = {
      registrationId: id,
      parentIdNumbers: [reg.motherIdNumber, reg.fatherIdNumber].filter((x): x is string => !!x),
      child: {
        lastNameKh: fields.lastNameKh,
        firstNameKh: fields.firstNameKh,
        lastNameEn: fields.lastNameEn,
        firstNameEn: fields.firstNameEn,
        gender: fields.gender,
        dob: fields.dob,
      },
      placeOfBirth: await this.place(fields.placeOfBirthCode, fields.pobVillage),
      communeCode: reg.communeCode,
    };
    await this.publishSafe(EventType.RegistrationAwaitingParent, null, data);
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
    return { nid: c.nid, lastNameKh: c.lastNameKh, firstNameKh: c.firstNameKh, lastNameEn: c.lastNameEn, firstNameEn: c.firstNameEn };
  }

  /** The children of a parent, for the CamDigiKey family view. */
  async children(parentNid: string) {
    const recs = await this.db.rootRecord.findMany({
      where: { status: 'ACTIVE', OR: [{ motherIdNumber: parentNid }, { fatherIdNumber: parentNid }] },
      orderBy: { dob: 'asc' },
    });
    return {
      parentNid,
      children: recs.map((r) => ({
        kidc: r.rootRecordId,
        lastNameKh: r.lastNameKh,
        firstNameKh: r.firstNameKh,
        lastNameEn: r.lastNameEn,
        firstNameEn: r.firstNameEn,
        gender: r.gender,
        dob: dateOnly(r.dob),
        lunarDob: r.lunarDob,
        relationship: r.motherIdNumber === parentNid ? 'MOTHER' : 'FATHER',
        registeredAt: r.registeredAt.toISOString(),
        qrToken: this.qrFor(r),
      })),
    };
  }

  private qrFor(r: RootRecord): string {
    return signQr({ q: r.qrTokenId, c: r.communeCode, d: todayIct(r.registeredAt), v: 1 });
  }

  // ── clerk console ───────────────────────────────────────────────────────
  async searchRecords(q: string | undefined) {
    const term = (q ?? '').trim();
    const recs = await this.db.rootRecord.findMany({
      where: term
        ? {
            OR: [
              { rootRecordId: { contains: term } },
              { lastNameEn: { contains: term, mode: 'insensitive' } },
              { firstNameEn: { contains: term, mode: 'insensitive' } },
              { lastNameKh: { contains: term } },
              { firstNameKh: { contains: term } },
            ],
          }
        : {},
      orderBy: { updatedAt: 'desc' },
      take: 50,
    });
    return recs.map((r) => ({
      kidc: r.rootRecordId,
      lastNameKh: r.lastNameKh,
      firstNameKh: r.firstNameKh,
      lastNameEn: r.lastNameEn,
      firstNameEn: r.firstNameEn,
      gender: r.gender,
      dob: dateOnly(r.dob),
      status: r.status,
      version: r.version,
      updatedAt: r.updatedAt.toISOString(),
    }));
  }

  async clerkRecord(kidc: string) {
    const rec = await this.db.rootRecord.findUnique({ where: { rootRecordId: kidc } });
    if (!rec) throw apiError(404, ErrorCode.NOT_FOUND, `Root record ${kidc} not found`);
    return { record: await this.view(rec), version: rec.version, status: rec.status, internal: this.regFields(rec) };
  }

  /** Data for the printable certificate copy, incl. the signed QR (Ed25519 is deterministic → same token). */
  async certificate(kidc: string) {
    const rec = await this.activeRecord(kidc);
    const c = await this.chain(rec.communeCode);
    const qrToken = this.qrFor(rec);
    return {
      record: await this.view(rec),
      version: rec.version,
      issueDate: todayIct(rec.registeredAt),
      issuingCommune: {
        code: rec.communeCode,
        nameKh: c?.commune.nameKh ?? '',
        nameEn: c?.commune.nameEn ?? '',
        districtKh: c?.district.nameKh ?? '',
        districtEn: c?.district.nameEn ?? '',
        provinceKh: c?.province.nameKh ?? '',
        provinceEn: c?.province.nameEn ?? '',
      },
      qrToken,
      verifyUrl: `${instConfig.institutionsUrl()}/moi/verify/${qrToken}`,
    };
  }

  // ── drafts ──────────────────────────────────────────────────────────────
  async createDraft(dto: CreateDraftDto) {
    const existing = await this.db.registration.findUnique({ where: { notificationRef: dto.notificationId } });
    if (existing) return this.present(existing);

    const [motherRow, father] = await Promise.all([
      this.db.nationalIdCitizen.findUnique({ where: { nid: dto.motherIdNumber } }),
      dto.fatherIdNumber ? this.parentById(dto.fatherIdNumber) : Promise.resolve(null),
    ]);
    const dob = toIctDateString(dto.birthAt);
    // Residence at birth = the mother's registered residence (else the place of birth).
    const regCommune = motherRow?.communeCode ?? dto.placeCode;
    const chain = await this.chain(regCommune);
    const fields: DraftFields = {
      lastNameKh: normaliseKhmerName(dto.lastNameKh),
      firstNameKh: normaliseKhmerName(dto.firstNameKh),
      lastNameEn: normaliseLatinName(dto.lastNameEn),
      firstNameEn: normaliseLatinName(dto.firstNameEn),
      gender: dto.gender,
      dob,
      lunarDob: computeLunarDate(dob),
      nationality: 'KHM',
      placeOfBirthCode: dto.placeCode,
      pobVillage: dto.placeVillage ?? '',
      provinceCode: chain?.province.code ?? '',
      districtCode: chain?.district.code ?? '',
      communeCode: regCommune,
      residenceVillage: motherRow?.residenceVillage ?? '',
      mother: motherRow ? this.parentFromRegister(motherRow) : this.unknownParent(dto.motherIdNumber),
      father,
    };
    const issues = await this.validate(fields, {
      notification: { gender: dto.gender, birthDate: dob, placeCode: dto.placeCode },
      hospitalId: dto.hospitalId,
    });
    const reg = await this.db.registration.create({
      data: {
        ...this.toDb(fields),
        birthAt: new Date(dto.birthAt),
        notificationRef: dto.notificationId,
        hospitalId: dto.hospitalId,
        notifiedGender: dto.gender,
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
    const { mother, father, ...scalars } = dto;
    const patch = Object.fromEntries(Object.entries(scalars).filter(([, v]) => v !== undefined)) as Partial<DraftFields>;
    const current = this.regFields(reg);
    const next: DraftFields = { ...current, ...patch };
    next.mother = (await this.patchParent(current.mother, mother)) ?? current.mother;
    next.father = await this.patchParent(current.father, father);
    for (const k of ['lastNameKh', 'firstNameKh'] as const) next[k] = normaliseKhmerName(next[k]);
    for (const k of ['lastNameEn', 'firstNameEn'] as const) next[k] = normaliseLatinName(next[k]);
    next.lunarDob = isIsoDate(next.dob) ? computeLunarDate(next.dob) : null;
    const issues = await this.validate(next, { notification: this.notificationOf(reg), hospitalId: reg.hospitalId, excludeRegistrationId: id });
    if (dryRun) return { valid: !hasErrors(issues), saved: false, issues };
    if (hasErrors(issues)) {
      throw apiError(422, ErrorCode.VALIDATION_FAILED, 'Draft NOT saved: fix the errors below', { issues, attempted: dto });
    }
    const saved = await this.db.registration.update({ where: { id }, data: { ...this.toDb(next), issues: json(issues) } });
    return this.present(saved);
  }

  /** Parent confirms the draft → CONFIRMED → KIDC + register entry + signed QR. */
  async parentConfirm(id: string, confirmedByNid: string) {
    const reg = await this.db.registration.findUnique({ where: { id } });
    if (!reg) throw apiError(404, ErrorCode.NOT_FOUND, `Registration ${id} not found`);
    if (reg.status !== 'DRAFT' && reg.status !== 'AWAITING_PARENT') throw apiError(409, 'NOT_A_DRAFT', `Registration is already ${reg.status}`);
    if (confirmedByNid !== reg.motherIdNumber && confirmedByNid !== reg.fatherIdNumber) {
      throw apiError(403, ErrorCode.NOT_A_PARENT, 'Only the mother or father named on the draft can confirm it');
    }
    const fields = this.regFields(reg);
    const issues = await this.validate(fields, { notification: this.notificationOf(reg), hospitalId: reg.hospitalId, excludeRegistrationId: id });
    if (hasErrors(issues)) throw apiError(422, ErrorCode.VALIDATION_FAILED, 'Draft has unresolved errors', { issues });

    const registeredAt = new Date();
    const commune = (await this.areas()).get(reg.communeCode);
    const rec = await this.db.$transaction(async (tx) => {
      const kidc = await allocateRootRecordId(tx); // KIDC, assigned only now that the parent has confirmed
      const entry = await allocateCertificateNo(tx, reg.communeCode, Number(todayIct(registeredAt).slice(0, 4)));
      const created = await tx.rootRecord.create({
        data: {
          ...this.toDb(fields),
          rootRecordId: kidc,
          registrationId: reg.id,
          ...entry,
          registeredAt,
          issuedAtPlace: commune?.nameKh ?? '',
          registrarName: commune?.registrarName ?? 'មន្ត្រីអត្រានុកូលដ្ឋាន',
          qrTokenId: randomToken(12),
        },
      });
      await tx.registration.update({
        where: { id },
        data: { status: 'CONFIRMED', rootRecordId: kidc, confirmedByNid, confirmedAt: registeredAt, issues: json(issues) },
      });
      return created;
    });

    const qrToken = this.qrFor(rec);
    await this.publishSafe(EventType.RecordCreated, rec.rootRecordId, { kidc: rec.rootRecordId, notificationRef: reg.notificationRef });
    return {
      kidc: rec.rootRecordId,
      status: 'CONFIRMED',
      registeredAt: rec.registeredAt.toISOString(),
      qrToken,
      verifyUrl: `${instConfig.institutionsUrl()}/moi/verify/${qrToken}`,
      warnings: issues,
      record: await this.view(rec),
    };
  }

  // ── root records ────────────────────────────────────────────────────────
  private async activeRecord(kidc: string): Promise<RootRecord> {
    const rec = await this.db.rootRecord.findUnique({ where: { rootRecordId: kidc } });
    if (!rec || rec.status !== 'ACTIVE') throw apiError(404, ErrorCode.NOT_FOUND, `Root record ${kidc} not found`);
    return rec;
  }

  /** Canonical record (the gateway strips paths per ACL ∩ consent). */
  async view(rec: RootRecord): Promise<RootRecordView> {
    const f = this.regFields(rec);
    return {
      kidc: rec.rootRecordId,
      lastNameKh: f.lastNameKh,
      firstNameKh: f.firstNameKh,
      lastNameEn: f.lastNameEn,
      firstNameEn: f.firstNameEn,
      gender: f.gender as 'M' | 'F',
      dob: f.dob,
      lunarDob: f.lunarDob,
      nationality: f.nationality,
      placeOfBirth: await this.place(f.placeOfBirthCode, f.pobVillage),
      father: f.father,
      mother: f.mother,
      residenceAtBirth: await this.residence(f),
      registerBookNo: rec.registerBookNo,
      certificateNo: rec.certificateNo,
      registeredAt: rec.registeredAt.toISOString(),
      issuedAtPlace: rec.issuedAtPlace,
      registrarName: rec.registrarName,
    };
  }

  async getRecord(kidc: string): Promise<RootRecordView> {
    return this.view(await this.activeRecord(kidc));
  }

  async guardians(kidc: string): Promise<GuardiansView> {
    const rec = await this.activeRecord(kidc);
    const guardians: GuardianRef[] = [
      ...(rec.motherIdNumber ? [{ relationship: 'MOTHER' as const, idNumber: rec.motherIdNumber }] : []),
      ...(rec.fatherIdNumber ? [{ relationship: 'FATHER' as const, idNumber: rec.fatherIdNumber }] : []),
    ];
    return {
      kidc,
      lastNameKh: rec.lastNameKh,
      firstNameKh: rec.firstNameKh,
      lastNameEn: rec.lastNameEn,
      firstNameEn: rec.firstNameEn,
      dob: dateOnly(rec.dob),
      guardians,
    };
  }

  // ── corrections ─────────────────────────────────────────────────────────
  /** Apply (or, with dryRun, preview) one of the 9 administrative corrections. */
  async correct(kidc: string, dto: CorrectionDto, dryRun = false) {
    const rec = await this.activeRecord(kidc);
    const current = this.regFields(rec);
    const a = assessCorrection(
      dto.type,
      { ...current, motherIdNumber: rec.motherIdNumber, fatherIdNumber: rec.fatherIdNumber },
      dto.changes ?? {},
    );
    if (!a.ok) {
      if (!dryRun && a.error === ErrorCode.COURT_ORDER_REQUIRED) {
        // Make the refusal visible on the CamDX exchange (audit only, no subscribers).
        await this.publishSafe(EventType.CorrectionRejected, kidc, { type: dto.type, reason: a.message });
      }
      throw apiError(422, a.error, a.message, { type: dto.type, changes: dto.changes ?? {} });
    }

    if (a.type === CorrectionType.DUPLICATE_REGISTRATION) {
      if (dryRun) {
        return {
          dryRun: true,
          kidc,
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
    for (const [k, v] of Object.entries(a.changes)) {
      if (k === 'motherIdNumber') next.mother = await this.parentById(v as string);
      else if (k === 'fatherIdNumber') next.father = await this.parentById(v as string);
      else (next as unknown as Record<string, unknown>)[k] = v ?? '';
    }
    if (a.type === CorrectionType.DATE_OF_BIRTH || a.type === CorrectionType.LUNAR_DATE_OF_BIRTH) {
      next.lunarDob = computeLunarDate(next.dob);
    }
    if (JSON.stringify(next) === JSON.stringify(current)) {
      throw apiError(422, ErrorCode.VALIDATION_FAILED, 'Nothing to correct: the record already has these values');
    }
    const issues = await this.validate(next, { notification: null, hospitalId: null, excludeRegistrationId: rec.registrationId });
    if (hasErrors(issues)) throw apiError(422, ErrorCode.VALIDATION_FAILED, 'Corrected record would be invalid', { issues });

    const before = await this.view(rec);
    const internalChanges = Object.fromEntries(
      (Object.keys(next) as (keyof DraftFields)[])
        .filter((k) => JSON.stringify(next[k]) !== JSON.stringify(current[k]))
        .map((k) => [k, [current[k], next[k]]]),
    );
    const changedOf = (after: RootRecordView) =>
      CORRECTION_FIELDS[a.type].filter((f) => JSON.stringify(before[f as keyof RootRecordView]) !== JSON.stringify(after[f as keyof RootRecordView]));
    if (dryRun) {
      const db = this.toDb(next);
      const after = await this.view({ ...rec, ...db, mother: db.mother as Prisma.JsonValue, father: next.father as unknown as Prisma.JsonValue });
      const changedFields = changedOf(after);
      return {
        dryRun: true,
        kidc,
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
    const updated = await this.db.rootRecord.update({ where: { rootRecordId: kidc }, data: { ...this.toDb(next), version: rec.version + 1 } });
    const after = await this.view(updated);
    const changedFields = changedOf(after);
    const revision = await this.db.recordRevision.create({
      data: {
        rootRecordId: kidc,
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
      eventId = await this.publishSafe(EventType.RecordCorrected, kidc, {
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
      kidc,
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
    if (survivor.motherIdNumber !== rec.motherIdNumber || dateOnly(survivor.dob) !== dateOnly(rec.dob)) {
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
    return { kidc: rec.rootRecordId, version: updated.version, correctionType: CorrectionType.DUPLICATE_REGISTRATION, status: updated.status, duplicateOf };
  }

  async history(kidc: string) {
    const rec = await this.db.rootRecord.findUnique({ where: { rootRecordId: kidc }, include: { revisions: { orderBy: { version: 'asc' } } } });
    if (!rec) throw apiError(404, ErrorCode.NOT_FOUND, `Root record ${kidc} not found`);
    return { kidc, currentVersion: rec.version, status: rec.status, revisions: rec.revisions };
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
