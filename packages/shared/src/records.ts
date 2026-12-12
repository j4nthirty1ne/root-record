import { MemberCode } from './constants';

/**
 * Top-level fields of a birth (root) record that can be released through the gateway.
 * Shape follows the Cambodian birth certificate ("សេចក្តីចម្លងសំបុត្រកំណើត"): child, father, mother,
 * residence at birth and the registration entry. Field-level minimisation can also use dotted
 * paths into the parents, e.g. `father.lastNameKh` (see RECORD_PATHS).
 */
export enum RecordField {
  kidc = 'kidc',
  lastNameKh = 'lastNameKh',
  firstNameKh = 'firstNameKh',
  lastNameEn = 'lastNameEn',
  firstNameEn = 'firstNameEn',
  gender = 'gender',
  dob = 'dob',
  lunarDob = 'lunarDob',
  nationality = 'nationality',
  placeOfBirth = 'placeOfBirth',
  father = 'father',
  mother = 'mother',
  residenceAtBirth = 'residenceAtBirth',
  registerBookNo = 'registerBookNo',
  certificateNo = 'certificateNo',
  registeredAt = 'registeredAt',
  issuedAtPlace = 'issuedAtPlace',
  registrarName = 'registrarName',
}

export const ALL_RECORD_FIELDS: RecordField[] = Object.values(RecordField);

/** Fields of each parent on the record. idNumber is the most sensitive one. */
export const PARENT_FIELDS = ['lastNameKh', 'firstNameKh', 'lastNameEn', 'firstNameEn', 'nationality', 'dob', 'placeOfBirth', 'idNumber'] as const;
export type ParentField = (typeof PARENT_FIELDS)[number];

/** Every path the ACL and consent may name: top-level fields plus `father.<field>` / `mother.<field>`. */
export const RECORD_PATHS: string[] = [
  ...ALL_RECORD_FIELDS,
  ...(['father', 'mother'] as const).flatMap((p) => PARENT_FIELDS.map((f) => `${p}.${f}`)),
];

/** The four name fields of a person, as on the certificate (family name first). */
export const NAME_FIELDS = ['lastNameKh', 'firstNameKh', 'lastNameEn', 'firstNameEn'] as const;
export const PARENT_NAME_PATHS = (['father', 'mother'] as const).flatMap((p) => NAME_FIELDS.map((f) => `${p}.${f}`));

export type Gender = 'M' | 'F';
export type ParentRelationship = 'MOTHER' | 'FATHER';

/**
 * Place names as written on the certificate (Khmer). In Cambodia `code` is the village code from the
 * Ministry of Planning list and the names come from that list; abroad `code` is null and the names are free text.
 */
export interface Place {
  code: string | null;
  village: string;
  commune: string;
  district: string;
  province: string;
  country: string;
}

export type Residence = Omit<Place, 'country'>;

export interface PersonNames {
  lastNameKh: string;
  firstNameKh: string;
  lastNameEn: string;
  firstNameEn: string;
}

export interface ParentRecord extends PersonNames {
  nationality: string;
  /** yyyy-MM-dd */
  dob: string;
  placeOfBirth: Place;
  /** National ID number (optional: not every parent has one). */
  idNumber: string | null;
}

/** Canonical birth record MOI returns; the gateway strips paths per ACL ∩ consent. */
export interface RootRecordView extends PersonNames {
  /** KIDC (prototype, NSPI 2017–2026). */
  kidc: string;
  gender: Gender;
  /** yyyy-MM-dd (Cambodia local date). */
  dob: string;
  lunarDob: string | null;
  nationality: string;
  placeOfBirth: Place;
  father: ParentRecord | null;
  mother: ParentRecord | null;
  residenceAtBirth: Residence;
  registerBookNo: string;
  certificateNo: string;
  /** ISO date-time of the registration. */
  registeredAt: string;
  issuedAtPlace: string;
  registrarName: string;
}

export interface GuardianRef {
  relationship: ParentRelationship;
  idNumber: string;
}

/** What CamDigiKey needs to decide who may approve consent. */
export interface GuardiansView extends PersonNames {
  kidc: string;
  dob: string;
  guardians: GuardianRef[];
  /** The person's own ID card number, if they hold one (the portal checks whether they have an account). */
  subjectNid?: string | null;
}

/** "LAST FIRST" — for display only. */
export const fullNameKh = (p: Pick<PersonNames, 'lastNameKh' | 'firstNameKh'>) => `${p.lastNameKh} ${p.firstNameKh}`.trim();
export const fullNameEn = (p: Pick<PersonNames, 'lastNameEn' | 'firstNameEn'>) => `${p.lastNameEn} ${p.firstNameEn}`.trim();

/** Keep only the listed top-level keys (always keeps nothing else). */
export function pickFields<T extends object>(obj: T, fields: readonly string[]): Partial<T> {
  const out: Partial<T> = {};
  for (const f of fields) {
    if (Object.prototype.hasOwnProperty.call(obj, f)) {
      (out as Record<string, unknown>)[f] = (obj as Record<string, unknown>)[f];
    }
  }
  return out;
}

const isPlainObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/** `a` covers `b` when they are equal or `b` is inside `a` (`father` covers `father.dob`). */
export const pathCovers = (a: string, b: string): boolean => a === b || b.startsWith(`${a}.`);

/**
 * Keep only the given paths. A top-level path keeps the whole value; `father.lastNameKh` keeps that one
 * key of `father` (a null parent stays null).
 */
export function pickPaths(obj: Record<string, unknown>, paths: readonly string[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const path of paths) {
    const [head, ...rest] = path.split('.');
    if (!head || !Object.prototype.hasOwnProperty.call(obj, head)) continue;
    const value = obj[head];
    if (rest.length === 0) {
      out[head] = value;
      continue;
    }
    if (!isPlainObject(value)) {
      if (value === null) out[head] = null; // e.g. no father on the record
      continue;
    }
    const sub = pickPaths(value, [rest.join('.')]);
    const prev = out[head];
    out[head] = isPlainObject(prev) ? { ...prev, ...sub } : sub;
  }
  return out;
}

/** Tree intersection of two path lists (`father` ∩ `father.dob` = `father.dob`). */
export function intersectPaths(a: readonly string[], b: readonly string[]): string[] {
  const out: string[] = [];
  for (const p of a) {
    for (const q of b) {
      if (pathCovers(q, p)) out.push(p);
      else if (pathCovers(p, q)) out.push(q);
    }
  }
  return [...new Set(out)];
}

/**
 * Paths returned and stripped by a pickPaths call, for the audit log: whole top-level keys, or
 * `parent.key` entries for an object that was only partly released.
 */
export function describePick(original: unknown, picked: Record<string, unknown>): { returned: string[]; stripped: string[] } {
  const returned: string[] = [];
  const stripped: string[] = [];
  if (!isPlainObject(original)) return { returned, stripped };
  for (const [k, v] of Object.entries(original)) {
    if (!(k in picked)) {
      stripped.push(k);
      continue;
    }
    const got = picked[k];
    if (isPlainObject(v) && isPlainObject(got) && Object.keys(got).length < Object.keys(v).length) {
      for (const sub of Object.keys(v)) (sub in got ? returned : stripped).push(`${k}.${sub}`);
    } else {
      returned.push(k);
    }
  }
  return { returned, stripped };
}

/**
 * The nine correctable (administrative, commune-level) error types. Each MOI
 * validation rule reports one of these, so whatever validation can catch, a clerk
 * can later correct. Anything outside this list — or too large a change within
 * it — needs a court order.
 * TODO(policy): confirm names/scope against the official MOI correction list.
 */
export enum CorrectionType {
  NAME_KH_SPELLING = 'NAME_KH_SPELLING',
  NAME_LATIN_SPELLING = 'NAME_LATIN_SPELLING',
  GENDER = 'GENDER',
  DATE_OF_BIRTH = 'DATE_OF_BIRTH',
  LUNAR_DATE_OF_BIRTH = 'LUNAR_DATE_OF_BIRTH',
  PLACE_OF_BIRTH = 'PLACE_OF_BIRTH',
  REGISTRATION_ADDRESS = 'REGISTRATION_ADDRESS',
  PARENT_DETAILS = 'PARENT_DETAILS',
  DUPLICATE_REGISTRATION = 'DUPLICATE_REGISTRATION',
  /** Court only: a change of name (Khmer and Latin together), applied by the commune with the court decision number. */
  NAME_CHANGE = 'NAME_CHANGE',
}

/** Changes only a court may order. The commune applies them when the clerk enters the court decision number. */
export const COURT_ONLY_CORRECTION_TYPES: readonly CorrectionType[] = [CorrectionType.NAME_CHANGE];

/** The 9 administrative corrections a commune may make on its own. */
export const ALL_CORRECTION_TYPES = Object.values(CorrectionType).filter((t) => !COURT_ONLY_CORRECTION_TYPES.includes(t));

/**
 * A court decision number as written on the decision (e.g. `១២៣/២០២៦` or `123/2026`): 3–40 characters with at least
 * one digit (Latin or Khmer). Anything else is not a number → null.
 */
export function normaliseCourtDecisionNo(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const s = v.trim().replace(/\s+/g, ' ');
  return s.length >= 3 && s.length <= 40 && /[0-9០-៩]/.test(s) ? s : null;
}

/** Released record fields each correction type can change (drives event payloads). */
export const CORRECTION_FIELDS: Record<CorrectionType, RecordField[]> = {
  [CorrectionType.NAME_KH_SPELLING]: [RecordField.lastNameKh, RecordField.firstNameKh],
  [CorrectionType.NAME_LATIN_SPELLING]: [RecordField.lastNameEn, RecordField.firstNameEn],
  [CorrectionType.GENDER]: [RecordField.gender],
  [CorrectionType.DATE_OF_BIRTH]: [RecordField.dob, RecordField.lunarDob],
  [CorrectionType.LUNAR_DATE_OF_BIRTH]: [RecordField.lunarDob],
  [CorrectionType.PLACE_OF_BIRTH]: [RecordField.placeOfBirth],
  [CorrectionType.REGISTRATION_ADDRESS]: [RecordField.residenceAtBirth],
  [CorrectionType.PARENT_DETAILS]: [RecordField.father, RecordField.mother],
  // Cancelling a duplicate record does not change released fields of the surviving one.
  [CorrectionType.DUPLICATE_REGISTRATION]: [],
  [CorrectionType.NAME_CHANGE]: [RecordField.lastNameKh, RecordField.firstNameKh, RecordField.lastNameEn, RecordField.firstNameEn],
};

export enum EventType {
  RecordCreated = 'record.created',
  RecordCorrected = 'record.corrected',
  /** CamDigiKey → the requesting institution only. */
  ConsentDecided = 'consent.decided',
  /** CamDigiKey → the gateway (which refuses the token from then on) and the requesting institution. */
  ConsentRevoked = 'consent.revoked',
  /** MOI → CamDigiKey: ask the parents to confirm a draft registration. */
  RegistrationAwaitingParent = 'registration.awaiting_parent',
  /** MOI → audit/exchange only: a correction was refused (court order required). */
  CorrectionRejected = 'correction.rejected',
  /** MOI → CamDigiKey: a first national ID was entered in the register (links the account, feeds KYC). */
  NationalIdIssued = 'national_id.issued',
}

/** What CamDigiKey needs: the number for the account, and the fields its KYC check compares. */
export interface NationalIdIssuedData extends PersonNames {
  nid: string;
  rootRecordId: string;
  gender: Gender;
  dob: string;
  issuedDate: string;
  expiredDate: string;
}

export interface ConsentDecidedData {
  consentRequestId: string;
  requesterMember: string;
  status: 'APPROVED' | 'REJECTED';
}

/** The family withdrew a consent. `consentId` is the token's `jti`. */
export interface ConsentRevokedData {
  consentId: string;
  consentRequestId: string;
  requesterMember: string;
  revokedAt: string;
}

export interface RegistrationAwaitingParentData {
  registrationId: string;
  /**
   * ID numbers of who may confirm in CamDigiKey: the parents on the record, or, for a person aged 15 or over who
   * holds a national ID card, that person only (see `confirmerRole`).
   */
  parentIdNumbers: string[];
  /** PARENT: a parent confirms for a child. SUBJECT: the person (15+, with an ID card) confirms their own registration. */
  confirmerRole: 'PARENT' | 'SUBJECT';
  child: PersonNames & { gender: string; dob: string };
  /** Place of birth as on the certificate (no hospital name: that stays with MoH). */
  placeOfBirth: Place;
  communeCode: string;
}

/** KIDC 1760895687 → 1••••••687 (for public dashboards: reserved digit + last 3 only). */
export function maskRootRecordId(id: string | null | undefined): string | null {
  if (!id) return null;
  return /^\d{10}$/.test(id) ? `${id[0]}••••••${id.slice(-3)}` : `${id.slice(0, 2)}••••`;
}

export interface GatewayEvent<T = unknown> {
  eventId: string;
  eventType: EventType;
  publisher: string;
  subjectRootRecordId: string;
  occurredAt: string;
  data: T;
}

export interface RecordCreatedData {
  kidc: string;
  /** MOH notification id the record originated from (if any). */
  notificationRef: string | null;
}

/** ADMINISTRATIVE: one of the 9 commune corrections. COURT_DECISION: a change only a court may order, with its decision number. */
export type CorrectionLegalBasis = 'ADMINISTRATIVE' | 'COURT_DECISION';

/**
 * A notice, not the data: the version and the NAMES of the changed fields (filtered per holder by the gateway).
 * A holder pulls the new values itself through CamDX (getRecordUpdate), and gets only the fields it holds.
 */
export interface RecordCorrectedData {
  version: number;
  correctionType: CorrectionType;
  legalBasis: CorrectionLegalBasis;
  /** Changed record paths (top-level fields, or `father.x` once filtered for a holder). */
  changedFields: string[];
}

export type ConsentApproverRole = 'GUARDIAN' | 'SUBJECT';

/** Claims inside a consent token. The citizen portal collects the decision and signs the token. */
export interface ConsentClaims {
  iss: 'PORTAL';
  /** Subject root record id. */
  sub: string;
  /** Requesting member code. */
  aud: MemberCode | string;
  purpose: string;
  /** Record paths the subject agreed to release (see RECORD_PATHS). */
  fields: string[];
  /** Consent id. */
  jti: string;
  iat: number;
  exp: number;
  approver: { userId: string; role: ConsentApproverRole };
}

export const CONSENT_TTL_SECONDS = 15 * 60;

/**
 * CamDigiKey's identity assertion (eKYC result): "this person proved, with their ID card, that they are this
 * holder". Signed with CamDigiKey's key for one relying party (the portal), short-lived and single use (jti).
 * CamDigiKey takes no part in consent; the portal opens its own session from this assertion.
 */
export interface IdentityAssertionClaims {
  iss: 'CAMDIGIKEY';
  /** Relying party. */
  aud: 'PORTAL';
  /** CamDigiKey user id. */
  sub: string;
  nid: string;
  rootRecordId: string | null;
  nameKh: string;
  nameLatin: string;
  /** yyyy-MM-dd */
  dateOfBirth: string;
  jti: string;
  iat: number;
  exp: number;
}

export const IDENTITY_ASSERTION_TTL_SECONDS = 2 * 60;
/**
 * From this age a young person decides about their own data — but only once they can sign in to the citizen portal
 * with CamDigiKey, which needs a national ID card. Until then, a parent on the birth record approves.
 */
export const AGE_OF_SELF_CONSENT = 15;
