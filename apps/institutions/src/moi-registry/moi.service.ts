import { Injectable, Logger } from '@nestjs/common';
import { randomInt } from 'node:crypto';
import {
  AREA_TYPES_BY_LEVEL,
  AreaLevel,
  CAMBODIA_KH,
  CORRECTION_FIELDS,
  CorrectionLegalBasis,
  CorrectionType,
  adminCodesOf,
  ErrorCode,
  EventType,
  FamilyBookMemberAddRequest,
  FamilyBookMemberAddResult,
  Gender,
  GuardianRef,
  GuardiansView,
  MemberCode,
  NATIONAL_ID_MIN_AGE,
  NationalIdCard,
  NationalIdIssuedData,
  ParentRecord,
  Place,
  RegistrationAwaitingParentData,
  Residence,
  RecordCorrectedData,
  RootRecordView,
  ServiceCode,
  ageInYears,
  familyBookEnabled,
  areaLevel,
  areaPath,
  dateOnly,
  formatKhmerLongDate,
  fullNameEn,
  fullNameKh,
  isIsoDate,
  nationalIdExpiry,
  nationalIdMrz,
  printedFieldsChanged,
  normaliseKhmerName,
  normaliseLatinName,
  normaliseCourtDecisionNo,
  parseDateOnly,
  pickFields,
  randomToken,
  registrarTitle,
  toIctDateString,
  todayIct,
  villageChain,
  MOH_OWNED_RECORD_FIELDS,
  NOTICE_REF_PATTERN,
  type NotificationKind,
  type ValueChange,
} from '@rr/shared';
import { apiError } from '../common/api-error';
import { instConfig } from '../common/config';
import { GatewayClient } from '../common/gateway-client';
import { assessCorrection } from './corrections';
import { type ClerkEditable, REQUEST_STATUS, checkClerkEdit, clerkEditOutcome, notifiesRequester, snapshotOf } from './birth-request-flow';
import {
  ClerkDraftDto,
  CorrectionDto,
  CreateDeclarationDto,
  CreateDraftDto,
  CreatePaperDraftDto,
  ParentPatchDto,
  RegisterNationalIdDto,
  UpdateDraftDto,
  VerifyRegisterBookDto,
} from './dto';
import { Prisma, type AdminArea, type NationalIdCitizen, type Registration, type RootRecord } from './generated/prisma/client';
import { computeLunarDate } from './lunar';
import { MoiPrisma } from './moi-prisma.service';
import { certificateStatus, signQr, verifyQr } from './qr';
import { placesFromNotification } from './places';
import { allocateCertificateNo, allocateRootRecordId } from './root-record-id';
import {
  CitizenRef,
  DeclarationEvidence,
  DraftFields,
  LegacyType,
  RegisterBookCheck,
  ValidationIssue,
  WitnessMethod,
  confirmersFor,
  declarationTier,
  hasErrors,
  registerBookStatus,
  validateDraft,
} from './validation';

const json = (v: unknown) => v as Prisma.InputJsonValue;

/**
 * Where a registration comes from: a hospital birth notice (MOH), a paper certificate the clerk digitises, or a birth
 * with no hospital notice that is declared at the commune counter with evidence.
 */
export const REGISTRATION_SOURCE = { HOSPITAL: 'HOSPITAL_NOTICE', PAPER: 'PAPER_CERTIFICATE', DECLARATION: 'BIRTH_DECLARATION' } as const;

/** Evidence of a declared birth as stored on the registration (witnesses by ID number only). */
interface StoredDeclaration {
  witnesses: Array<{ nid: string; confirmedBy: WitnessMethod }>;
  villageChief: { name: string; statementDate: string } | null;
  lateReason: string | null;
  /** Where the child was actually born: evidence only (the place of birth on the record is the residence). */
  birthPlace: { villageCode: string | null; detail: string | null } | null;
}


/** A paper draft the issuing commune has not (or not successfully) checked against its register book. */
const NEEDS_VERIFICATION = 'NEEDS_VERIFICATION';

/** What the commune police did with the new child (FAILED: not reached; the registration stands). */
export type FamilyBookOutcome =
  | (FamilyBookMemberAddResult & { gatewayRequestId: string })
  | (Omit<FamilyBookMemberAddResult, 'status'> & { status: 'FAILED'; gatewayRequestId: null });

/** A parent's names and date of birth, without an ID card (see createDraft). */
export type ParentNames = Pick<ParentRecord, 'lastNameKh' | 'firstNameKh' | 'lastNameEn' | 'firstNameEn' | 'dob'>;

/** The four name parts of a parent on a record, or null: nothing else (no ID number, no date of birth). */
function namesOf(p: unknown): { lastNameKh: string; firstNameKh: string; lastNameEn: string; firstNameEn: string } | null {
  if (!p || typeof p !== 'object') return null;
  const o = p as Record<string, unknown>;
  const str = (k: string) => (typeof o[k] === 'string' ? (o[k] as string) : '');
  return { lastNameKh: str('lastNameKh'), firstNameKh: str('firstNameKh'), lastNameEn: str('lastNameEn'), firstNameEn: str('firstNameEn') };
}

@Injectable()
export class MoiService {
  private readonly log = new Logger('MOI');
  private readonly gateway = new GatewayClient(MemberCode.MOI);
  private areaCache: { byCode: Map<string, AdminArea>; byParent: Map<string, AdminArea[]>; loadedAt: number } | null = null;

  constructor(private readonly db: MoiPrisma) {}

  // ── reference data ──────────────────────────────────────────────────────
  /**
   * The admin-area list (about 15,000 rows) is kept in memory, indexed by code and by parent. It is re-read after
   * a minute (a demo reset reseeds it while the server runs), and never cached while empty.
   */
  private async areaIndex() {
    if (!this.areaCache || !this.areaCache.byCode.size || Date.now() - this.areaCache.loadedAt > 60_000) {
      const rows = await this.db.adminArea.findMany({ orderBy: { code: 'asc' } });
      const byParent = new Map<string, AdminArea[]>();
      for (const a of rows) {
        const key = a.parentCode ?? '';
        byParent.set(key, [...(byParent.get(key) ?? []), a]);
      }
      this.areaCache = { byCode: new Map(rows.map((a) => [a.code, a])), byParent, loadedAt: Date.now() };
    }
    return this.areaCache;
  }

  async areas(): Promise<Map<string, AdminArea>> {
    return (await this.areaIndex()).byCode;
  }

  private static presentArea(a: AdminArea) {
    return { ...a, level: areaLevel(a.type) ?? a.type };
  }

  /**
   * Areas for cascading dropdowns. `parent` lists the children of an area (no parent = provinces); `type` is
   * a level (PROVINCE, DISTRICT, COMMUNE, VILLAGE) or a specific type (KHAN, KRONG, SANGKAT…).
   */
  async listAreas(parent: string | undefined, type: string | undefined) {
    const idx = await this.areaIndex();
    const types = type ? (AREA_TYPES_BY_LEVEL[type as AreaLevel] ?? [type]) : null;
    let rows: AdminArea[];
    if (parent) {
      if (!idx.byCode.has(parent)) throw apiError(404, ErrorCode.NOT_FOUND, `Unknown admin area ${parent}`);
      rows = idx.byParent.get(parent) ?? [];
    } else if (types) {
      rows = [...idx.byCode.values()];
    } else {
      rows = idx.byParent.get('') ?? [];
    }
    return rows.filter((a) => !types || types.includes(a.type)).map(MoiService.presentArea);
  }

  /** One area and its parents (province first). */
  async getArea(code: string) {
    const path = areaPath(await this.areas(), code);
    if (!path.length) throw apiError(404, ErrorCode.NOT_FOUND, `Unknown admin area ${code}`);
    return { ...MoiService.presentArea(path[path.length - 1]), path: path.map(MoiService.presentArea) };
  }

  private async chain(communeCode: string): Promise<{ province: AdminArea; district: AdminArea; commune: AdminArea } | null> {
    const [province, district, commune] = areaPath(await this.areas(), communeCode);
    return commune?.code === communeCode && areaLevel(commune.type) === 'COMMUNE' ? { province, district, commune } : null;
  }

  // ── places and parents ──────────────────────────────────────────────────
  /** Place names (Khmer) for a village code from the admin-area list. Unknown codes keep the code with empty names. */
  async place(villageCode: string): Promise<Place> {
    const c = villageChain(await this.areas(), villageCode);
    return {
      code: villageCode || null,
      village: c?.village.nameKh ?? '',
      commune: c?.commune.nameKh ?? '',
      district: c?.district.nameKh ?? '',
      province: c?.province.nameKh ?? '',
      country: CAMBODIA_KH,
    };
  }

  async residence(f: Pick<DraftFields, 'residenceVillageCode'>): Promise<Residence> {
    const { country: _country, ...rest } = await this.place(f.residenceVillageCode);
    return rest;
  }

  /** A place in Cambodia takes its names from the list (so they always match the code); abroad is kept as typed. */
  async resolvePlace(p: Place): Promise<Place> {
    const abroad = !!p.country?.trim() && p.country.trim() !== CAMBODIA_KH;
    if (abroad) return { ...p, code: null };
    if (!p.code || !villageChain(await this.areas(), p.code)) return { ...p, code: p.code || null, country: CAMBODIA_KH };
    return this.place(p.code);
  }

  async parentFromRegister(c: NationalIdCitizen): Promise<ParentRecord> {
    return {
      lastNameKh: c.lastNameKh,
      firstNameKh: c.firstNameKh,
      lastNameEn: c.lastNameEn,
      firstNameEn: c.firstNameEn,
      nationality: c.nationality,
      dob: dateOnly(c.dob),
      placeOfBirth: await this.resolvePlace({
        code: c.pobVillageCode,
        village: c.pobVillage,
        commune: c.pobCommune,
        district: c.pobDistrict,
        province: c.pobProvince,
        country: c.pobCountry,
      }),
      idNumber: c.nid,
    };
  }

  /** A parent known only by an ID number that is not in the register: validation will flag it. */
  unknownParent(idNumber: string | null): ParentRecord {
    return {
      lastNameKh: '',
      firstNameKh: '',
      lastNameEn: '',
      firstNameEn: '',
      nationality: 'KHM',
      dob: '',
      placeOfBirth: { code: null, village: '', commune: '', district: '', province: '', country: '' },
      idNumber,
    };
  }

  async parentById(idNumber: string): Promise<ParentRecord> {
    const c = await this.db.nationalIdCitizen.findUnique({ where: { nid: idNumber } });
    return c ? await this.parentFromRegister(c) : this.unknownParent(idNumber);
  }

  /** Merge a clerk's patch into a parent; a new ID number re-fills the parent from the register first. */
  private async patchParent(current: ParentRecord | null, patch: ParentPatchDto | undefined): Promise<ParentRecord | null> {
    if (!patch) return current;
    let base = current ?? this.unknownParent(null);
    if (patch.idNumber && patch.idNumber !== current?.idNumber) base = await this.parentById(patch.idNumber);
    const { placeOfBirth, idNumber: _id, ...rest } = patch;
    const defined = Object.fromEntries(Object.entries(rest).filter(([, v]) => v !== undefined));
    const pob = placeOfBirth ? Object.fromEntries(Object.entries(placeOfBirth).filter(([, v]) => v !== undefined)) : {};
    return { ...base, ...defined, placeOfBirth: await this.resolvePlace({ ...base.placeOfBirth, ...pob }) };
  }

  citizenRef(c: NationalIdCitizen | null): CitizenRef | null {
    return c
      ? { nid: c.nid, lastNameKh: c.lastNameKh, firstNameKh: c.firstNameKh, lastNameEn: c.lastNameEn, firstNameEn: c.firstNameEn, dob: dateOnly(c.dob), gender: c.gender }
      : null;
  }

  // ── validation ──────────────────────────────────────────────────────────
  async validate(
    f: DraftFields,
    opts: {
      notification: { gender: string; birthDate: string } | null;
      excludeRegistrationId?: string;
      paperRegisteredAt?: string | null;
      paperLegacyType?: LegacyType | null;
      declaration?: DeclarationEvidence | null;
      subject?: { nid: string; ref: CitizenRef | null } | null;
    },
  ): Promise<ValidationIssue[]> {
    const motherId = f.mother?.idNumber ?? null;
    const fatherId = f.father?.idNumber ?? null;
    const [mother, father, same] = await Promise.all([
      motherId ? this.db.nationalIdCitizen.findUnique({ where: { nid: motherId } }) : null,
      fatherId ? this.db.nationalIdCitizen.findUnique({ where: { nid: fatherId } }) : null,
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
      areas: await this.areas(),
      mother: this.citizenRef(mother),
      father: this.citizenRef(father),
      sameMotherSameDob: same.map((r) => ({ ref: r.rootRecordId ?? `draft ${r.id}`, nameKh: fullNameKh(r), nameEn: fullNameEn(r) })),
      expectedLunar: isIsoDate(f.dob) ? computeLunarDate(f.dob) : null,
      paperRegisteredAt: opts.paperRegisteredAt ?? null,
      paperLegacyType: opts.paperLegacyType ?? null,
      declaration: opts.declaration ?? null,
      subject: opts.subject ?? null,
    });
  }

  regFields(r: Registration | RootRecord): DraftFields {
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
      provinceCode: r.provinceCode,
      districtCode: r.districtCode,
      communeCode: r.communeCode,
      residenceVillageCode: r.residenceVillageCode,
      mother: r.mother as unknown as ParentRecord,
      father: (r.father as unknown as ParentRecord | null) ?? null,
    };
  }

  /** DraftFields → columns shared by registration and root_record. */
  toDb(f: DraftFields) {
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
      provinceCode: f.provinceCode,
      districtCode: f.districtCode,
      communeCode: f.communeCode,
      residenceVillageCode: f.residenceVillageCode,
      mother: json(f.mother),
      father: f.father ? json(f.father) : Prisma.DbNull,
      motherIdNumber: f.mother?.idNumber ?? null,
      fatherIdNumber: f.father?.idNumber ?? null,
    };
  }

  /** What the hospital notified. The place of delivery is shown to the clerk only; it is never part of the record. */
  notificationOf(r: Registration) {
    return r.notifiedGender && r.notifiedBirthAt && r.notifiedPlaceCode
      ? { gender: r.notifiedGender, birthDate: toIctDateString(r.notifiedBirthAt), placeOfDeliveryCode: r.notifiedPlaceCode }
      : null;
  }

  /** The entry of the paper certificate a draft digitises (null for a hospital draft). */
  private paperOf(r: Registration) {
    return r.source === REGISTRATION_SOURCE.PAPER && r.paperRegisterBookNo && r.paperCertificateNo && r.paperRegisteredAt
      ? {
          legacyType: (r.paperLegacyType ?? 'BIRTH_CERTIFICATE') as LegacyType,
          registerBookNo: r.paperRegisterBookNo,
          certificateNo: r.paperCertificateNo,
          registeredAt: dateOnly(r.paperRegisteredAt),
          registrarName: r.paperRegistrarName ?? '',
        }
      : null;
  }

  /** Paper certificate: has the issuing commune found the entry in its register book? */
  private async verificationOf(r: Registration) {
    const paper = this.paperOf(r);
    if (!paper) return null;
    const check = (r.registerBookCheck as unknown as (RegisterBookCheck & { at: string }) | null) ?? null;
    const result = registerBookStatus(check, { communeCode: r.communeCode, certificateNo: paper.certificateNo });
    return {
      ...result,
      issuingCommune: await this.communeOf(r.communeCode),
      createdByCommune: r.createdByCommuneCode ? await this.communeOf(r.createdByCommuneCode) : null,
      check,
    };
  }

  /** The person's own ID card on a clerk-started draft, looked up in the register. */
  private async subjectOf(r: { subjectIdNumber?: string | null }) {
    if (!r.subjectIdNumber) return null;
    const c = await this.db.nationalIdCitizen.findUnique({ where: { nid: r.subjectIdNumber } });
    return { nid: r.subjectIdNumber, ref: this.citizenRef(c) };
  }

  /** Who confirms in the citizen portal: a parent, or from 15 the person themself (with an ID card). */
  confirmersOf(r: Registration) {
    return confirmersFor({
      dob: dateOnly(r.dob),
      today: todayIct(),
      subjectIdNumber: r.subjectIdNumber,
      motherIdNumber: r.motherIdNumber,
      fatherIdNumber: r.fatherIdNumber,
    });
  }

  /** The evidence of a declared birth, with each witness looked up in the national ID register (null otherwise). */
  private async declarationOf(r: Registration): Promise<DeclarationEvidence | null> {
    if (r.source !== REGISTRATION_SOURCE.DECLARATION || !r.declaredAt || !r.declaration) return null;
    return this.resolveDeclaration(r.declaration as unknown as StoredDeclaration, dateOnly(r.declaredAt));
  }

  private async resolveDeclaration(stored: StoredDeclaration, declaredAt: string): Promise<DeclarationEvidence> {
    const nids = stored.witnesses.map((w) => w.nid);
    const rows = nids.length ? await this.db.nationalIdCitizen.findMany({ where: { nid: { in: nids } } }) : [];
    const byNid = new Map(rows.map((c) => [c.nid, c]));
    return {
      declaredAt,
      witnesses: stored.witnesses.map((w) => ({ nid: w.nid, confirmedBy: w.confirmedBy, ref: this.citizenRef(byNid.get(w.nid) ?? null) })),
      villageChief: stored.villageChief,
      lateReason: stored.lateReason,
    };
  }

  /** What a draft is checked against besides its own fields: the hospital notice, the paper certificate, or the evidence. */
  private async sourceChecks(r: Registration) {
    const paper = this.paperOf(r);
    return {
      notification: this.notificationOf(r),
      paperRegisteredAt: paper?.registeredAt ?? null,
      paperLegacyType: paper?.legacyType ?? null,
      declaration: await this.declarationOf(r),
      subject: await this.subjectOf(r),
    };
  }

  /** The commune/sangkat a registration is addressed to (the parents' residence), which issues the record. */
  async communeOf(code: string) {
    const a = (await this.areas()).get(code);
    return { code, nameKh: a?.nameKh ?? '', nameEn: a?.nameEn ?? '' };
  }

  /** A declared birth for the clerk: lateness tier, witnesses by name, chief, court number. */
  private async declarationView(r: Registration, dob: string) {
    const ev = await this.declarationOf(r);
    if (!ev) return null;
    return {
      declaredAt: ev.declaredAt,
      tier: isIsoDate(dob) ? declarationTier(dob, ev.declaredAt) : null,
      birthSetting: r.birthSetting ?? 'OTHER',
      witnesses: ev.witnesses.map((w) => ({
        nid: w.nid,
        confirmedBy: w.confirmedBy,
        nameKh: w.ref ? `${w.ref.lastNameKh} ${w.ref.firstNameKh}` : null,
        nameEn: w.ref ? `${w.ref.lastNameEn} ${w.ref.firstNameEn}` : null,
      })),
      villageChief: ev.villageChief,
      lateReason: ev.lateReason,
      birthPlace: (r.declaration as unknown as StoredDeclaration).birthPlace ?? null,
    };
  }

  async present(r: Registration) {
    const fields = this.regFields(r);
    return {
      registrationId: r.id,
      status: r.status,
      notificationRef: r.notificationRef,
      source: r.source,
      paper: this.paperOf(r),
      verification: await this.verificationOf(r),
      declaration: await this.declarationView(r, fields.dob),
      subjectIdNumber: r.subjectIdNumber,
      confirmerRole: this.confirmersOf(r).role,
      commune: await this.communeOf(r.communeCode),
      fields,
      placeOfBirth: await this.place(fields.placeOfBirthCode),
      residenceAtBirth: await this.residence(fields),
      notified: this.notificationOf(r),
      request: this.requestOf(r),
      confirmation: r.confirmationMethod && r.confirmedAt ? { method: r.confirmationMethod, confirmedAt: r.confirmedAt.toISOString() } : null,
      clerkChanges: (r.clerkChanges as unknown as ValueChange[] | null) ?? [],
      reconfirmation: (r.reconfirmation as unknown as { method: string; at: string } | null) ?? null,
      noticeVersion: r.noticeVersion,
      lockedFields: await this.lockedFields(r),
      issues: r.issues as unknown as ValidationIssue[],
      kidc: r.rootRecordId,
      createdAt: r.createdAt.toISOString(),
      updatedAt: r.updatedAt.toISOString(),
    };
  }

  /**
   * What the clerk cannot change on this registration: on a hospital birth, the hospital's data (sex, date of birth)
   * and any parent whose identity comes from the national ID register (corrected at GDI).
   */
  async lockedFields(r: Registration): Promise<string[]> {
    if (r.source !== REGISTRATION_SOURCE.HOSPITAL) return [];
    const nids = [r.motherIdNumber, r.fatherIdNumber].filter((n): n is string => !!n);
    const found = new Set(nids.length ? (await this.db.nationalIdCitizen.findMany({ where: { nid: { in: nids } }, select: { nid: true } })).map((c) => c.nid) : []);
    return [...MOH_OWNED_RECORD_FIELDS, ...(r.motherIdNumber && found.has(r.motherIdNumber) ? ['mother'] : []), ...(r.fatherIdNumber && found.has(r.fatherIdNumber) ? ['father'] : [])];
  }

  private requestOf(r: Registration) {
    if (!r.requestedByNid || !r.requestedAt || !r.requestChannel) return null;
    return {
      requestedBy: r.requestedByNid === r.fatherIdNumber ? ('FATHER' as const) : ('MOTHER' as const),
      requestedByNid: r.requestedByNid,
      requestedAt: r.requestedAt.toISOString(),
      channel: r.requestChannel,
      parentEditedAt: r.parentEditedAt?.toISOString() ?? null,
    };
  }

  /** Registrar inbox (newest first); `communeCode` = only the notices addressed to that commune/sangkat. */
  async listRegistrations(statuses: string[], communeCode?: string) {
    const rows = await this.db.registration.findMany({
      // Hospital notices, digitised paper certificates and declared births (not the seed's rows for existing records).
      where: {
        OR: [{ notificationRef: { not: null } }, { source: { in: [REGISTRATION_SOURCE.PAPER, REGISTRATION_SOURCE.DECLARATION] } }],
        // A parent's unsubmitted request is theirs alone until they confirm and submit it.
        status: statuses.length ? { in: statuses.filter((st) => st !== REQUEST_STATUS.UNSUBMITTED) } : { not: REQUEST_STATUS.UNSUBMITTED },
        ...(communeCode ? { communeCode } : {}),
      },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
    return Promise.all(rows.map((r) => this.present(r)));
  }

  /** Clerk is done: ask the parents (in the citizen portal) to confirm. */
  async sendToParents(id: string) {
    const reg = await this.db.registration.findUnique({ where: { id } });
    if (!reg) throw apiError(404, ErrorCode.NOT_FOUND, `Registration ${id} not found`);
    if (reg.status === NEEDS_VERIFICATION) {
      throw apiError(409, NEEDS_VERIFICATION, 'The issuing commune has not verified this certificate in its register book', {
        verification: await this.verificationOf(reg),
      });
    }
    if (reg.status !== 'DRAFT') throw apiError(409, 'NOT_A_DRAFT', `Registration is already ${reg.status}`);
    const fields = this.regFields(reg);
    const issues = await this.validate(fields, { ...(await this.sourceChecks(reg)), excludeRegistrationId: id });
    if (hasErrors(issues)) throw apiError(422, ErrorCode.VALIDATION_FAILED, 'Fix the errors before sending it for confirmation', { issues });
    const confirmers = this.confirmersOf(reg);
    const saved = await this.db.registration.update({ where: { id }, data: { status: 'AWAITING_PARENT', issues: json(issues) } });
    const data: RegistrationAwaitingParentData = {
      registrationId: id,
      parentIdNumbers: confirmers.nids,
      confirmerRole: confirmers.role,
      child: {
        lastNameKh: fields.lastNameKh,
        firstNameKh: fields.firstNameKh,
        lastNameEn: fields.lastNameEn,
        firstNameEn: fields.firstNameEn,
        gender: fields.gender,
        dob: fields.dob,
      },
      placeOfBirth: await this.place(fields.placeOfBirthCode),
      communeCode: reg.communeCode,
    };
    await this.publishSafe(EventType.RegistrationAwaitingParent, null, data);
    return this.present(saved);
  }

  async publishSafe(eventType: EventType, subject: string | null, data: unknown): Promise<string | null> {
    try {
      return (await this.gateway.publish(eventType, subject, data)).eventId;
    } catch (err) {
      this.log.warn(`${eventType} publish failed: ${String(err)}`);
      return null;
    }
  }

  // ── lookups for other institutions (gateway only) ───────────────────────
  /** A parent from the national ID register: names and registered residence (pre-fills the hospital notice). */
  async citizenSummary(nid: string) {
    const c = await this.db.nationalIdCitizen.findUnique({ where: { nid } });
    if (!c) throw apiError(404, ErrorCode.NOT_FOUND, `NID ${nid} not found in the national ID register`);
    const home = villageChain(await this.areas(), c.residenceVillageCode);
    return {
      nid: c.nid,
      lastNameKh: c.lastNameKh,
      firstNameKh: c.firstNameKh,
      lastNameEn: c.lastNameEn,
      firstNameEn: c.firstNameEn,
      residence: home ? adminCodesOf(home) : null,
    };
  }

  /** The children of a parent, for the citizen portal family view. */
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
        // Assumed MoI change for Flow 2: the parents' names as on the child's own record (names only, never their ID
        // numbers), so the parent sees in the portal exactly what a school will receive.
        mother: namesOf(r.mother),
        father: namesOf(r.father),
      })),
    };
  }

  /**
   * Flow 5 (option 1): a correction changed what is printed on the person's ID card. The card stays valid (a printed card
   * cannot change itself) but now differs from the birth record: the register marks it, and whoever decides for the
   * person is told in the portal to get a replacement at the ID office (the replacement itself is a future plan).
   */
  private async flagCardIfPrintedChanged(kidc: string, changedFields: string[]) {
    const printed = printedFieldsChanged(changedFields);
    if (!printed.length) return;
    const holder = await this.db.nationalIdCitizen.findUnique({ where: { rootRecordId: kidc } });
    if (!holder) return;
    const fields = [...new Set([...holder.outdatedFields, ...printed])];
    await this.db.nationalIdCitizen.update({ where: { nid: holder.nid }, data: { outdatedFields: fields, outdatedAt: holder.outdatedAt ?? new Date() } });
    try {
      await this.gateway.call({ method: 'POST', member: MemberCode.PORTAL, service: ServiceCode.notifyCitizen, body: { subjects: [kidc], kind: 'ID_CARD_REPLACEMENT_NEEDED', link: '/portal?idcard=status' } });
    } catch (err) {
      this.log.warn(`notifyCitizen ID_CARD_REPLACEMENT_NEEDED failed: ${String(err)}`);
    }
  }

  // ── national ID register ────────────────────────────────────────────────
  /** A register entry as printed on the card, with its machine-readable lines. */
  private async card(c: NationalIdCitizen): Promise<NationalIdCard> {
    const printed = {
      nid: c.nid,
      lastNameKh: c.lastNameKh,
      firstNameKh: c.firstNameKh,
      lastNameEn: c.lastNameEn,
      firstNameEn: c.firstNameEn,
      gender: c.gender as Gender,
      dob: dateOnly(c.dob),
      nationality: c.nationality,
      heightCm: c.heightCm,
      placeOfBirth: await this.resolvePlace({
        code: c.pobVillageCode,
        village: c.pobVillage,
        commune: c.pobCommune,
        district: c.pobDistrict,
        province: c.pobProvince,
        country: c.pobCountry,
      }),
      address: await this.place(c.residenceVillageCode),
      distinguishingMarks: c.distinguishingMarks,
      issuedDate: dateOnly(c.issuedDate),
      expiredDate: dateOnly(c.expiredDate),
    };
    return { ...printed, mrz: nationalIdMrz(printed), outdatedFields: c.outdatedFields, outdatedSince: c.outdatedAt?.toISOString() ?? null };
  }

  /** The holder's own card, for the digital ID card (CamDigiKey app and citizen portal). */
  async idCard(nid: string): Promise<NationalIdCard> {
    const c = await this.db.nationalIdCitizen.findUnique({ where: { nid } });
    if (!c) throw apiError(404, ErrorCode.NOT_FOUND, `NID ${nid} not found in the national ID register`);
    return this.card(c);
  }

  /**
   * GDI has taken the photo and fingerprints of a first-card applicant: enter the card in the register, which assigns
   * the number. Names, sex, date and place of birth come from the root record itself, not from the caller; the
   * address is the registered residence. GDI only adds what it measured at the counter. CamDigiKey is then told
   * (national_id.issued), so its KYC check knows the card and the young person can open an account with it.
   */
  async registerNationalId(kidc: string, dto: RegisterNationalIdDto): Promise<NationalIdCard> {
    const rec = await this.activeRecord(kidc);
    const dob = dateOnly(rec.dob);
    const age = ageInYears(dob);
    if (age < NATIONAL_ID_MIN_AGE) {
      throw apiError(422, ErrorCode.SUBJECT_TOO_YOUNG, `National ID cards are issued from age ${NATIONAL_ID_MIN_AGE}; subject is ${age}`);
    }
    const holder = await this.db.nationalIdCitizen.findUnique({ where: { rootRecordId: kidc } });
    if (holder) throw apiError(409, ErrorCode.ALREADY_EXISTS, `KIDC ${kidc} already holds national ID ${holder.nid}`, { nid: holder.nid });

    const pob = await this.place(rec.placeOfBirthCode);
    if (dto.residenceVillageCode && !(await this.db.adminArea.findUnique({ where: { code: dto.residenceVillageCode } }))) {
      throw apiError(422, ErrorCode.VALIDATION_FAILED, `Unknown village ${dto.residenceVillageCode}`);
    }
    const issuedDate = todayIct();
    const entry = {
      rootRecordId: kidc,
      lastNameKh: rec.lastNameKh,
      firstNameKh: rec.firstNameKh,
      lastNameEn: rec.lastNameEn,
      firstNameEn: rec.firstNameEn,
      gender: rec.gender,
      dob: rec.dob,
      nationality: rec.nationality,
      pobVillageCode: pob.code,
      pobVillage: pob.village,
      pobCommune: pob.commune,
      pobDistrict: pob.district,
      pobProvince: pob.province,
      pobCountry: pob.country,
      communeCode: rec.communeCode,
      residenceVillageCode: dto.residenceVillageCode ?? rec.residenceVillageCode,
      heightCm: dto.heightCm,
      distinguishingMarks: dto.distinguishingMarks?.trim() || null,
      issuedDate: parseDateOnly(issuedDate),
      expiredDate: parseDateOnly(nationalIdExpiry(issuedDate)),
    };
    // A random 9-digit number not yet in the register. ON CONFLICT DO NOTHING covers both unique keys, so a
    // collision on the KIDC (two issues at once) is told apart from a taken number.
    let saved: NationalIdCitizen | null = null;
    for (let attempt = 0; attempt < 20 && !saved; attempt++) {
      const nid = String(randomInt(100_000_000, 1_000_000_000));
      const { count } = await this.db.nationalIdCitizen.createMany({ data: [{ ...entry, nid }], skipDuplicates: true });
      if (count === 1) saved = await this.db.nationalIdCitizen.findUnique({ where: { nid } });
      else if (await this.db.nationalIdCitizen.findUnique({ where: { rootRecordId: kidc } })) {
        throw apiError(409, ErrorCode.ALREADY_EXISTS, `KIDC ${kidc} already holds a national ID`);
      }
    }
    if (!saved) throw new Error('Could not allocate an unused national ID number');

    const card = await this.card(saved);
    const event: NationalIdIssuedData = {
      nid: card.nid,
      rootRecordId: kidc,
      lastNameKh: card.lastNameKh,
      firstNameKh: card.firstNameKh,
      lastNameEn: card.lastNameEn,
      firstNameEn: card.firstNameEn,
      gender: card.gender,
      dob: card.dob,
      issuedDate: card.issuedDate,
      expiredDate: card.expiredDate,
    };
    await this.publishSafe(EventType.NationalIdIssued, kidc, event);
    return card;
  }

  qrFor(r: RootRecord): string {
    return signQr({ q: r.qrTokenId, c: r.communeCode, d: todayIct(r.registeredAt), r: r.version, v: 1 });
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

  /**
   * Data for the printable certificate copy, incl. the signed QR (Ed25519 is deterministic → same token per version).
   * `dobKh` is the date of birth as printed (solar, Khmer numerals; the lunar date is not printed). The signer's
   * title follows the issuing commune's type: ឃុំ → មេឃុំ, សង្កាត់ → ចៅសង្កាត់ (+ ស្តីទី when acting).
   */
  async certificate(kidc: string) {
    const rec = await this.activeRecord(kidc);
    const c = await this.chain(rec.communeCode);
    const qrToken = this.qrFor(rec);
    const record = await this.view(rec);
    const title = c ? registrarTitle(c.commune.type, rec.registrarActing) : null;
    return {
      record,
      version: rec.version,
      issueDate: todayIct(rec.registeredAt),
      dobKh: formatKhmerLongDate(record.dob),
      registrar: { name: rec.registrarName, titleKh: title?.kh ?? '', titleEn: title?.en ?? '', acting: rec.registrarActing },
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
  /**
   * `withoutId`: a parent known by name only (no card in the register), e.g. from the CamDX sandbox import. Used only
   * when that parent has no ID number in the notice; the clerk sees the usual issues for what is missing.
   */
  async createDraft(dto: CreateDraftDto, withoutId: { mother?: ParentNames; father?: ParentNames } = {}) {
    const existing = await this.db.registration.findUnique({ where: { notificationRef: dto.notificationId } });
    if (existing) return this.present(existing);

    const [motherRow, father] = await Promise.all([
      this.db.nationalIdCitizen.findUnique({ where: { nid: dto.motherIdNumber } }),
      dto.fatherIdNumber ? this.parentById(dto.fatherIdNumber) : Promise.resolve(withoutId.father ? { ...this.unknownParent(null), ...withoutId.father } : null),
    ]);
    const dob = toIctDateString(dto.birthAt);
    const fields: DraftFields = {
      lastNameKh: normaliseKhmerName(dto.lastNameKh),
      firstNameKh: normaliseKhmerName(dto.firstNameKh),
      lastNameEn: normaliseLatinName(dto.lastNameEn),
      firstNameEn: normaliseLatinName(dto.firstNameEn),
      gender: dto.gender,
      dob,
      lunarDob: computeLunarDate(dob),
      nationality: 'KHM',
      // MoI handbook: place of birth = residence at birth = the parents' permanent residence, and the draft is
      // addressed to (and the record issued by) its commune/sangkat. The place of delivery is never copied in.
      ...placesFromNotification(dto.parentsResidence),
      mother: motherRow
        ? await this.parentFromRegister(motherRow)
        : { ...this.unknownParent(dto.motherIdNumber || null), ...(dto.motherIdNumber ? {} : (withoutId.mother ?? {})) },
      father,
    };
    const issues = await this.validate(fields, { notification: { gender: dto.gender, birthDate: dob } });
    const reg = await this.db.registration.create({
      data: {
        ...this.toDb(fields),
        birthAt: new Date(dto.birthAt),
        notificationRef: dto.notificationId,
        // Notification snapshot for the clerk (hospital notice box) — not part of the birth record.
        hospitalId: dto.placeOfDelivery.hospitalId,
        notifiedGender: dto.gender,
        notifiedBirthAt: new Date(dto.birthAt),
        notifiedPlaceCode: dto.placeOfDelivery.villageCode,
        issues: json(issues),
      },
    });
    return this.present(reg);
  }

  /** The child, residence and parents of a draft the clerk starts (paper certificate or declaration). */
  private async clerkDraftFields(dto: ClerkDraftDto, placeOfBirthCode?: string): Promise<DraftFields> {
    const places = placesFromNotification(dto.residenceAtBirth);
    return {
      lastNameKh: normaliseKhmerName(dto.lastNameKh),
      firstNameKh: normaliseKhmerName(dto.firstNameKh),
      lastNameEn: normaliseLatinName(dto.lastNameEn),
      firstNameEn: normaliseLatinName(dto.firstNameEn),
      gender: dto.gender,
      dob: dto.dob,
      lunarDob: isIsoDate(dto.dob) ? computeLunarDate(dto.dob) : null,
      nationality: 'KHM',
      ...places,
      // The place of birth on the certificate is the parents' permanent residence, as for a hospital birth.
      placeOfBirthCode: placeOfBirthCode ?? places.placeOfBirthCode,
      mother: (await this.patchParent(null, dto.mother)) ?? this.unknownParent(null),
      father: await this.patchParent(null, dto.father),
    };
  }

  /**
   * [clerk] Declare a birth with no hospital notice (born at home, or never registered). The evidence it needs depends
   * on how late it is declared (see `checkDeclaration`). Then the same path as a hospital draft; on confirmation it
   * gets the next entry in this year's register book. Any ERROR → 422 and nothing is saved.
   */
  async createDeclaration(dto: CreateDeclarationDto) {
    const fields = await this.clerkDraftFields(dto);
    const ev = dto.declaration;
    const stored: StoredDeclaration = {
      witnesses: (ev.witnesses ?? []).map((w) => ({ nid: w.nid, confirmedBy: w.confirmedBy })),
      villageChief: ev.villageChief ? { name: ev.villageChief.name.trim(), statementDate: ev.villageChief.statementDate } : null,
      lateReason: ev.lateReason?.trim() || null,
      birthPlace: ev.birthPlace ? { villageCode: ev.birthPlace.villageCode ?? null, detail: ev.birthPlace.detail?.trim() || null } : null,
    };
    const declaredAt = todayIct();
    const evidence = await this.resolveDeclaration(stored, declaredAt);
    const subject = await this.subjectOf(dto);
    const issues = await this.validate(fields, { notification: null, declaration: evidence, subject });
    if (hasErrors(issues)) {
      throw apiError(422, ErrorCode.VALIDATION_FAILED, 'Birth declaration NOT saved: fix the errors below', { issues, attempted: dto });
    }
    const reg = await this.db.registration.create({
      data: {
        ...this.toDb(fields),
        source: REGISTRATION_SOURCE.DECLARATION,
        subjectIdNumber: dto.subjectIdNumber ?? null,
        declaredAt: parseDateOnly(declaredAt),
        birthSetting: dto.birthSetting,
        declaration: json(stored),
        issues: json(issues),
      },
    });
    return this.present(reg);
  }

  private registerBookCheckFrom(
    dto: { checked: boolean; entryNo?: string; note?: string } | undefined,
    byCommuneCode: string,
  ): (RegisterBookCheck & { at: string }) | null {
    if (!dto) return null;
    return { checked: dto.checked, entryNo: dto.entryNo?.trim() || null, note: dto.note?.trim() || null, byCommuneCode, at: new Date().toISOString() };
  }

  /**
   * [clerk] The issuing commune checks its register book for a paper certificate draft. Another commune is refused
   * (403 NOT_ISSUING_COMMUNE). A matching entry makes it a DRAFT that can be sent; otherwise it stays NEEDS_VERIFICATION.
   */
  async verifyRegisterBook(id: string, dto: VerifyRegisterBookDto) {
    const reg = await this.db.registration.findUnique({ where: { id } });
    if (!reg) throw apiError(404, ErrorCode.NOT_FOUND, `Registration ${id} not found`);
    const paper = this.paperOf(reg);
    if (!paper) throw apiError(409, 'NOT_A_PAPER_CERTIFICATE', 'Only a digitised paper certificate is checked against a register book');
    if (reg.status !== NEEDS_VERIFICATION && reg.status !== 'DRAFT') throw apiError(409, 'NOT_A_DRAFT', `Registration is already ${reg.status}`);
    if (dto.actingCommuneCode !== reg.communeCode) {
      throw apiError(403, 'NOT_ISSUING_COMMUNE', 'Only the commune/sangkat that issued the certificate can check its register book', {
        issuingCommune: await this.communeOf(reg.communeCode),
      });
    }
    const check = this.registerBookCheckFrom(dto, dto.actingCommuneCode)!;
    const verification = registerBookStatus(check, { communeCode: reg.communeCode, certificateNo: paper.certificateNo });
    const saved = await this.db.registration.update({
      where: { id },
      data: { registerBookCheck: json(check), status: verification.status === 'VERIFIED' ? 'DRAFT' : NEEDS_VERIFICATION },
    });
    return this.present(saved);
  }

  /**
   * [clerk] Digitise an existing paper birth certificate (a child born before the system). It becomes a draft like a
   * hospital one: validated, editable, sent to the parents, confirmed by a parent in the citizen portal. On confirmation the
   * record keeps the certificate's own register entry. Like a clerk edit, any ERROR → 422 and nothing is saved.
   */
  async createPaperDraft(dto: CreatePaperDraftDto) {
    const paper = {
      registerBookNo: dto.paper.registerBookNo.trim(),
      certificateNo: dto.paper.certificateNo.trim(),
      registeredAt: dto.paper.registeredAt,
      registrarName: dto.paper.registrarName.trim(),
    };
    const communeCode = dto.residenceAtBirth.communeCode;
    const [recorded, drafted] = await Promise.all([
      this.db.rootRecord.findUnique({
        where: { communeCode_registerBookNo_certificateNo: { communeCode, registerBookNo: paper.registerBookNo, certificateNo: paper.certificateNo } },
      }),
      this.db.registration.findFirst({
        where: { source: REGISTRATION_SOURCE.PAPER, communeCode, paperRegisterBookNo: paper.registerBookNo, paperCertificateNo: paper.certificateNo },
      }),
    ]);
    if (recorded || drafted) {
      throw apiError(409, 'PAPER_CERTIFICATE_ALREADY_DIGITISED', `Certificate ${paper.certificateNo} of book ${paper.registerBookNo} is already in the system`, {
        kidc: recorded?.rootRecordId ?? drafted?.rootRecordId ?? null,
        registrationId: drafted?.id ?? recorded?.registrationId ?? null,
      });
    }

    const fields = await this.clerkDraftFields(dto, dto.placeOfBirthCode);
    const subject = await this.subjectOf(dto);
    const issues = await this.validate(fields, { notification: null, paperRegisteredAt: paper.registeredAt, paperLegacyType: dto.paper.legacyType, subject });
    if (hasErrors(issues)) {
      throw apiError(422, ErrorCode.VALIDATION_FAILED, 'Paper certificate NOT saved: fix the errors below', { issues, attempted: dto });
    }
    const check = this.registerBookCheckFrom(dto.registerBookCheck, dto.actingCommuneCode);
    const verification = registerBookStatus(check, { communeCode, certificateNo: paper.certificateNo });
    const reg = await this.db.registration.create({
      data: {
        ...this.toDb(fields),
        source: REGISTRATION_SOURCE.PAPER,
        // Only the issuing commune can verify the certificate in its register book; until then it cannot be sent.
        status: verification.status === 'VERIFIED' ? 'DRAFT' : NEEDS_VERIFICATION,
        registerBookCheck: check ? json(check) : Prisma.DbNull,
        createdByCommuneCode: dto.actingCommuneCode,
        subjectIdNumber: dto.subjectIdNumber ?? null,
        paperLegacyType: dto.paper.legacyType,
        paperRegisterBookNo: paper.registerBookNo,
        paperCertificateNo: paper.certificateNo,
        paperRegisteredAt: parseDateOnly(paper.registeredAt),
        paperRegistrarName: paper.registrarName,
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

  /**
   * Clerk edit. Validation runs on every edit; any ERROR blocks the save (nothing is written). On a hospital birth the
   * hospital's data and register-backed parents are refused (owned by MOH / GDI). A submitted request may be edited:
   * any difference from what the parent confirmed sends it back for one re-confirmation (old → new).
   */
  async updateDraft(id: string, dto: UpdateDraftDto, dryRun: boolean) {
    const reg = await this.db.registration.findUnique({ where: { id } });
    if (!reg) throw apiError(404, ErrorCode.NOT_FOUND, `Registration ${id} not found`);
    const submitted = reg.status === REQUEST_STATUS.SUBMITTED || reg.status === REQUEST_STATUS.RECONFIRM;
    if (reg.status !== 'DRAFT' && reg.status !== NEEDS_VERIFICATION && !submitted) throw apiError(409, 'NOT_A_DRAFT', `Registration is ${reg.status}`);
    const { mother, father, ...scalars } = dto;
    const patch = Object.fromEntries(Object.entries(scalars).filter(([, v]) => v !== undefined)) as Partial<DraftFields>;
    if (reg.source === REGISTRATION_SOURCE.HOSPITAL) {
      const locked = await this.lockedFields(reg);
      const check = checkClerkEdit([...Object.keys(patch), ...(mother ? ['mother'] : []), ...(father ? ['father'] : [])], {
        motherLocked: locked.includes('mother'),
        fatherLocked: locked.includes('father'),
      });
      if (!check.ok) {
        const where = check.owner === 'MOH' ? 'The hospital corrects its own notice (the parent reports the mistake in the portal)' : 'Identity data is corrected at GDI';
        throw apiError(422, check.code, `${check.field} comes from ${check.owner}: it cannot be changed here. ${where}`, { field: check.field, owner: check.owner });
      }
    }
    const current = this.regFields(reg);
    const next: DraftFields = { ...current, ...patch };
    // The place of birth defaults to the residence: it follows a new residence unless the clerk set it apart.
    if (patch.residenceVillageCode !== undefined && patch.placeOfBirthCode === undefined && current.placeOfBirthCode === current.residenceVillageCode) {
      next.placeOfBirthCode = next.residenceVillageCode;
    }
    next.mother = (await this.patchParent(current.mother, mother)) ?? current.mother;
    next.father = await this.patchParent(current.father, father);
    for (const k of ['lastNameKh', 'firstNameKh'] as const) next[k] = normaliseKhmerName(next[k]);
    for (const k of ['lastNameEn', 'firstNameEn'] as const) next[k] = normaliseLatinName(next[k]);
    next.lunarDob = isIsoDate(next.dob) ? computeLunarDate(next.dob) : null;
    const issues = await this.validate(next, { ...(await this.sourceChecks(reg)), excludeRegistrationId: id });
    if (dryRun) return { valid: !hasErrors(issues), saved: false, issues };
    if (hasErrors(issues)) {
      throw apiError(422, ErrorCode.VALIDATION_FAILED, 'Draft NOT saved: fix the errors below', { issues, attempted: dto });
    }
    if (!submitted) {
      const saved = await this.db.registration.update({ where: { id }, data: { ...this.toDb(next), issues: json(issues) } });
      return this.present(saved);
    }
    const confirmed = (reg.confirmedSnapshot as unknown as Record<ClerkEditable, unknown> | null) ?? snapshotOf(current);
    const outcome = clerkEditOutcome(confirmed, snapshotOf(next));
    const saved = await this.db.registration.update({
      where: { id },
      data: { ...this.toDb(next), issues: json(issues), status: outcome.status, clerkChanges: json(outcome.changes) },
    });
    if (outcome.status === REQUEST_STATUS.RECONFIRM && reg.status !== REQUEST_STATUS.RECONFIRM && notifiesRequester(reg.requestChannel) && reg.requestedByNid) {
      await this.notifyCitizen([reg.requestedByNid], 'BIRTH_REQUEST_RECONFIRM', `/portal?request=${id}`);
    }
    return this.present(saved);
  }

  /** A portal notification (a kind and a link: never personal data) for whoever of these people has an account. */
  async notifyCitizen(nids: string[], kind: NotificationKind, link: string): Promise<number> {
    try {
      const res = await this.gateway.call<{ delivered: number }>({ method: 'POST', member: MemberCode.PORTAL, service: ServiceCode.notifyCitizen, body: { nids, kind, link } });
      return res.body.delivered;
    } catch (err) {
      this.log.warn(`notifyCitizen ${kind} failed: ${String(err)}`);
      return 0;
    }
  }

  /** Parent confirms the draft → CONFIRMED → KIDC + register entry + signed QR. */
  async parentConfirm(id: string, confirmedByNid: string) {
    const reg = await this.db.registration.findUnique({ where: { id } });
    if (!reg) throw apiError(404, ErrorCode.NOT_FOUND, `Registration ${id} not found`);
    if (reg.status !== 'DRAFT' && reg.status !== 'AWAITING_PARENT') throw apiError(409, 'NOT_A_DRAFT', `Registration is already ${reg.status}`);
    const confirmers = this.confirmersOf(reg);
    if (!confirmers.nids.includes(confirmedByNid)) {
      if (confirmers.role === 'SUBJECT' && (confirmedByNid === reg.motherIdNumber || confirmedByNid === reg.fatherIdNumber)) {
        throw apiError(403, 'SUBJECT_MUST_CONFIRM', 'This person is 15 or over and holds an ID card: only they can confirm their own registration');
      }
      throw apiError(403, ErrorCode.NOT_A_PARENT, 'Only the mother or father named on the draft can confirm it');
    }
    return this.register(reg, { confirmedByNid, confirmedAt: new Date() });
  }

  /**
   * Register: CONFIRMED → KIDC + register entry + signed QR. `confirmation` is given when the confirmation happens now
   * (paper certificates and declarations); a hospital request was confirmed by the informant when it was submitted.
   */
  async register(reg: Registration, confirmation: { confirmedByNid: string; confirmedAt: Date } | null, extra: Prisma.RegistrationUpdateInput = {}) {
    const id = reg.id;
    const fields = this.regFields(reg);
    const issues = await this.validate(fields, { ...(await this.sourceChecks(reg)), excludeRegistrationId: id });
    if (hasErrors(issues)) throw apiError(422, ErrorCode.VALIDATION_FAILED, 'Draft has unresolved errors', { issues });

    const registeredAt = new Date();
    const commune = (await this.areas()).get(reg.communeCode);
    // A digitised paper certificate keeps its own entry (book, number, date, signing chief); a new birth gets the
    // next entry in this year's register book, signed by the current chief.
    const paper = this.paperOf(reg);
    const rec = await this.db.$transaction(async (tx) => {
      const kidc = await allocateRootRecordId(tx); // KIDC, assigned only now
      const entry = paper
        ? {
            registerBookNo: paper.registerBookNo,
            certificateNo: paper.certificateNo,
            registeredAt: parseDateOnly(paper.registeredAt),
            registrarName: paper.registrarName,
            registrarActing: false,
          }
        : {
            ...(await allocateCertificateNo(tx, reg.communeCode, Number(todayIct(registeredAt).slice(0, 4)))),
            registeredAt,
            // The chief who signs; the title (មេឃុំ / ចៅសង្កាត់) is derived from the commune type when printing.
            registrarName: commune?.registrarName ?? '',
            registrarActing: commune?.registrarActing ?? false,
          };
      const created = await tx.rootRecord.create({
        data: {
          ...this.toDb(fields),
          rootRecordId: kidc,
          registrationId: reg.id,
          ...entry,
          issuedAtPlace: commune?.nameKh ?? '',
          qrTokenId: randomToken(12),
        },
      });
      await tx.registration.update({
        where: { id },
        data: { ...extra, status: 'CONFIRMED', rootRecordId: kidc, ...(confirmation ?? {}), issues: json(issues) },
      });
      return created;
    });

    const qrToken = this.qrFor(rec);
    await this.publishSafe(EventType.RecordCreated, rec.rootRecordId, { kidc: rec.rootRecordId, notificationRef: reg.notificationRef, source: reg.source });
    // The hospital's notice is now registered: MoI tells MOH over CamDX (setBirthNoticeStatus).
    if (reg.notificationRef && NOTICE_REF_PATTERN.test(reg.notificationRef)) {
      try {
        await this.gateway.call({
          method: 'POST',
          member: MemberCode.MOH,
          service: ServiceCode.setBirthNoticeStatus,
          path: reg.notificationRef,
          body: { status: 'REGISTERED', rootRecordId: rec.rootRecordId },
        });
      } catch (err) {
        this.log.warn(`setBirthNoticeStatus REGISTERED for ${reg.notificationRef} failed: ${String(err)}`);
      }
    }
    // Family book: a prototype outside the MVP (FEATURE_FAMILY_BOOK). Off, MOI does not call the commune police at all.
    // It adds a newborn; a child digitised from a paper certificate is older and is not added automatically.
    const familyBook = familyBookEnabled() && !paper ? await this.addToFamilyBook(rec) : null;
    return {
      kidc: rec.rootRecordId,
      status: 'CONFIRMED',
      registeredAt: rec.registeredAt.toISOString(),
      qrToken,
      verifyUrl: `${instConfig.institutionsUrl()}/moi/verify/${qrToken}`,
      warnings: issues,
      record: await this.view(rec),
      familyBook,
    };
  }

  /**
   * The family book follows the birth record: MOI sends the commune police (family-book-member-add via CamDX) only
   * what the book needs: the record reference and version, the KIDC, the child's name, sex and date of birth, and
   * the parents' ID numbers. No informant, no occupation, no place of birth. Best effort: the birth is registered
   * whatever the police post answers.
   */
  private async addToFamilyBook(rec: RootRecord): Promise<FamilyBookOutcome> {
    const body: FamilyBookMemberAddRequest = {
      recordRef: { communeCode: rec.communeCode, registerBookNo: rec.registerBookNo, certificateNo: rec.certificateNo, version: rec.version },
      kidc: rec.rootRecordId,
      lastNameKh: rec.lastNameKh,
      firstNameKh: rec.firstNameKh,
      lastNameEn: rec.lastNameEn,
      firstNameEn: rec.firstNameEn,
      gender: rec.gender as Gender,
      dob: dateOnly(rec.dob),
      motherNid: rec.motherIdNumber,
      fatherNid: rec.fatherIdNumber,
    };
    try {
      const res = await this.gateway.call<FamilyBookMemberAddResult>({
        method: 'POST',
        member: MemberCode.COMMUNE_POLICE,
        service: ServiceCode.familyBookMemberAdd,
        body,
      });
      return { ...res.body, gatewayRequestId: res.requestId };
    } catch (err) {
      this.log.warn(`family-book-member-add for ${rec.rootRecordId} failed: ${String(err)}`);
      return { status: 'FAILED', familyBookNo: null, seq: null, relationship: null, task: null, gatewayRequestId: null };
    }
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
      placeOfBirth: await this.place(f.placeOfBirthCode),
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
      subjectNid: (await this.db.nationalIdCitizen.findUnique({ where: { rootRecordId: kidc }, select: { nid: true } }))?.nid ?? null,
    };
  }

  // ── corrections ─────────────────────────────────────────────────────────
  /**
   * Apply (or, with dryRun, preview) one of the 9 administrative corrections — or a change only a court may order,
   * when the clerk enters the court decision number (kept with the revision). Without it, that change is refused.
   */
  async correct(kidc: string, dto: CorrectionDto, dryRun = false) {
    const rec = await this.activeRecord(kidc);
    const current = this.regFields(rec);
    const courtDecisionNo = dto.courtDecisionNo?.trim() ? normaliseCourtDecisionNo(dto.courtDecisionNo) : null;
    if (dto.courtDecisionNo?.trim() && !courtDecisionNo) {
      throw apiError(422, ErrorCode.VALIDATION_FAILED, 'A court decision number has 3–40 characters and at least one digit (e.g. ១២៣/២០២៦)');
    }
    const a = assessCorrection(
      dto.type,
      { ...current, motherIdNumber: rec.motherIdNumber, fatherIdNumber: rec.fatherIdNumber },
      dto.changes ?? {},
      { courtDecisionNo },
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
          legalBasis: courtDecisionNo ? ('COURT_DECISION' as const) : ('ADMINISTRATIVE' as const),
          courtDecisionNo,
          before: {},
          after: {},
          internalChanges: { status: ['ACTIVE', 'CANCELLED_DUPLICATE'] },
          warnings: [],
          eventId: null,
        };
      }
      return this.cancelDuplicate(rec, a.changes.duplicateOf as string, dto, courtDecisionNo);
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
    const issues = await this.validate(next, { notification: null, excludeRegistrationId: rec.registrationId });
    if (hasErrors(issues)) throw apiError(422, ErrorCode.VALIDATION_FAILED, 'Corrected record would be invalid', { issues });

    const before = await this.view(rec);
    const internalChanges = Object.fromEntries(
      (Object.keys(next) as (keyof DraftFields)[])
        .filter((k) => JSON.stringify(next[k]) !== JSON.stringify(current[k]))
        .map((k) => [k, [current[k], next[k]]]),
    );
    const legalBasis: CorrectionLegalBasis = a.byCourt ? 'COURT_DECISION' : 'ADMINISTRATIVE';
    const courtNo = a.byCourt ? courtDecisionNo : null;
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
        legalBasis,
        courtDecisionNo: courtNo,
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
        courtDecisionNo: courtNo,
      },
    });

    let eventId: string | null = null;
    if (changedFields.length > 0) {
      // A notice with the field NAMES only: each holder pulls the values it holds through CamDX (getRecordUpdate).
      const notice: RecordCorrectedData = { version: updated.version, correctionType: a.type, legalBasis, changedFields };
      eventId = await this.publishSafe(EventType.RecordCorrected, kidc, notice);
      if (eventId) await this.db.recordRevision.update({ where: { id: revision.id }, data: { eventId } });
      await this.flagCardIfPrintedChanged(kidc, changedFields);
    }
    return {
      dryRun: false,
      internalChanges,
      kidc,
      version: updated.version,
      correctionType: a.type,
      changedFields,
      legalBasis,
      courtDecisionNo: courtNo,
      before: pickFields(before, changedFields),
      after: pickFields(after, changedFields),
      eventId,
      warnings: issues,
    };
  }

  /**
   * getRecordUpdate (gateway only): after a record.corrected notice, a holder pulls the current values of the fields
   * changed since `since`. The gateway lets only holders call it and releases only the fields each one holds.
   */
  async recordUpdate(kidc: string, since: number): Promise<Partial<RootRecordView>> {
    const rec = await this.activeRecord(kidc);
    const revisions = await this.db.recordRevision.findMany({ where: { rootRecordId: kidc, version: { gt: since } }, select: { changedFields: true } });
    const changed = [...new Set(revisions.flatMap((r) => r.changedFields))];
    return { kidc, ...pickFields(await this.view(rec), changed) };
  }

  private async cancelDuplicate(rec: RootRecord, duplicateOf: string, dto: CorrectionDto, courtDecisionNo: string | null) {
    if (duplicateOf === rec.rootRecordId) throw apiError(422, ErrorCode.VALIDATION_FAILED, 'A record cannot duplicate itself');
    const survivor = await this.activeRecord(duplicateOf);
    const administrative = survivor.motherIdNumber === rec.motherIdNumber && dateOnly(survivor.dob) === dateOnly(rec.dob);
    if (!administrative && !courtDecisionNo) {
      throw apiError(
        422,
        ErrorCode.COURT_ORDER_REQUIRED,
        'Records do not share mother and date of birth — not an administrative duplicate. Enter the court decision number to apply a court order',
      );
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
        courtDecisionNo: administrative ? null : courtDecisionNo,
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
  /**
   * Public QR check. A genuine copy answers ONLY: status (valid / revoked / superseded), certificate no., the
   * child's name (Khmer + Latin), issue date and issuing commune — never the parents, the KIDC or other fields.
   * A forged or unknown code answers status "invalid" and a reason, nothing else.
   */
  async verify(token: string) {
    const p = verifyQr(token);
    if (!p) return { status: 'invalid' as const, reason: 'SIGNATURE_INVALID' };
    const rec = await this.db.rootRecord.findUnique({
      where: { qrTokenId: p.q },
      select: { status: true, version: true, communeCode: true, certificateNo: true, lastNameKh: true, firstNameKh: true, lastNameEn: true, firstNameEn: true },
    });
    const status = rec ? certificateStatus(rec, p) : null;
    if (!rec || !status) return { status: 'invalid' as const, reason: 'UNKNOWN_CERTIFICATE' };
    const commune = (await this.areas()).get(p.c);
    return {
      status,
      certificateNo: rec.certificateNo,
      childNameKh: fullNameKh(rec),
      childNameEn: fullNameEn(rec),
      issueDate: p.d,
      issuingCommune: { code: p.c, nameKh: commune?.nameKh ?? null, nameEn: commune?.nameEn ?? null },
    };
  }
}
