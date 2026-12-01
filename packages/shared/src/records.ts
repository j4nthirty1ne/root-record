import { MemberCode } from './constants';

/** Every field of a root record that can be released through the gateway. */
export enum RecordField {
  rootRecordId = 'rootRecordId',
  nameKh = 'nameKh',
  nameLatin = 'nameLatin',
  dateOfBirth = 'dateOfBirth',
  sex = 'sex',
  lunarDateOfBirth = 'lunarDateOfBirth',
  placeOfBirth = 'placeOfBirth',
  /** Parent names + relationship (no identifiers). */
  parents = 'parents',
  /** Parent national ID numbers — more sensitive than names. */
  parentNids = 'parentNids',
  nationality = 'nationality',
}

export const ALL_RECORD_FIELDS: RecordField[] = Object.values(RecordField);

export type Sex = 'M' | 'F';
export type ParentRelationship = 'MOTHER' | 'FATHER';

export interface PlaceOfBirth {
  provinceCode: string;
  districtCode: string;
  communeCode: string;
  hospitalId: string | null;
  label: string;
}

export interface ParentName {
  relationship: ParentRelationship;
  nameKh: string;
  nameLatin: string;
}

export interface ParentNid {
  relationship: ParentRelationship;
  nid: string;
}

/** Canonical shape MOI returns; the gateway strips keys per ACL ∩ consent. */
export interface RootRecordView {
  rootRecordId: string;
  nameKh: string;
  nameLatin: string;
  /** ISO date YYYY-MM-DD (Cambodia local date). */
  dateOfBirth: string;
  sex: Sex;
  lunarDateOfBirth: string;
  placeOfBirth: PlaceOfBirth;
  parents: ParentName[];
  parentNids: ParentNid[];
  nationality: string;
}

export interface GuardiansView {
  rootRecordId: string;
  nameKh: string;
  nameLatin: string;
  dateOfBirth: string;
  parentNids: ParentNid[];
}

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
  SEX = 'SEX',
  DATE_OF_BIRTH = 'DATE_OF_BIRTH',
  LUNAR_DATE_OF_BIRTH = 'LUNAR_DATE_OF_BIRTH',
  PLACE_OF_BIRTH = 'PLACE_OF_BIRTH',
  REGISTRATION_ADDRESS = 'REGISTRATION_ADDRESS',
  PARENT_DETAILS = 'PARENT_DETAILS',
  DUPLICATE_REGISTRATION = 'DUPLICATE_REGISTRATION',
}

export const ALL_CORRECTION_TYPES = Object.values(CorrectionType);

/** Released record fields each correction type can change (drives event payloads). */
export const CORRECTION_FIELDS: Record<CorrectionType, RecordField[]> = {
  [CorrectionType.NAME_KH_SPELLING]: [RecordField.nameKh],
  [CorrectionType.NAME_LATIN_SPELLING]: [RecordField.nameLatin],
  [CorrectionType.SEX]: [RecordField.sex],
  [CorrectionType.DATE_OF_BIRTH]: [RecordField.dateOfBirth, RecordField.lunarDateOfBirth],
  [CorrectionType.LUNAR_DATE_OF_BIRTH]: [RecordField.lunarDateOfBirth],
  [CorrectionType.PLACE_OF_BIRTH]: [RecordField.placeOfBirth],
  // Registration commune is internal (encoded in rootRecordId) — not released.
  [CorrectionType.REGISTRATION_ADDRESS]: [],
  [CorrectionType.PARENT_DETAILS]: [RecordField.parents, RecordField.parentNids],
  // Cancelling a duplicate record does not change released fields of the surviving one.
  [CorrectionType.DUPLICATE_REGISTRATION]: [],
};

export enum EventType {
  RecordCreated = 'record.created',
  RecordCorrected = 'record.corrected',
  /** CamDigiKey → the requesting institution only. */
  ConsentDecided = 'consent.decided',
  /** MOI → CamDigiKey: ask the parents to confirm a draft registration. */
  RegistrationAwaitingParent = 'registration.awaiting_parent',
  /** MOI → audit/exchange only: a correction was refused (court order required). */
  CorrectionRejected = 'correction.rejected',
}

export interface ConsentDecidedData {
  consentRequestId: string;
  requesterMember: string;
  status: 'APPROVED' | 'REJECTED';
}

export interface RegistrationAwaitingParentData {
  registrationId: string;
  parentNids: string[];
  child: { nameKh: string; nameLatin: string; sex: string; dateOfBirth: string };
  hospitalName: string | null;
  communeCode: string;
}

/** KH-120101-2020-000001 → KH-1201••-2020-••••01 (for public dashboards). */
export function maskRootRecordId(id: string | null | undefined): string | null {
  if (!id) return null;
  const m = /^KH-(\d{4})\d{2}-(\d{4})-\d{4}(\d{2})$/.exec(id);
  return m ? `KH-${m[1]}••-${m[2]}-••••${m[3]}` : `${id.slice(0, 4)}••••`;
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
  rootRecordId: string;
  /** MOH notification id the record originated from (if any). */
  notificationRef: string | null;
}

export interface RecordCorrectedData {
  version: number;
  correctionType: CorrectionType;
  changedFields: RecordField[];
  /** New values of the changed fields (filtered per subscriber by the gateway). */
  record: Partial<RootRecordView>;
}

export type ConsentApproverRole = 'GUARDIAN' | 'SUBJECT';

/** Claims inside a CamDigiKey consent token. */
export interface ConsentClaims {
  iss: 'CAMDIGIKEY';
  /** Subject root record id. */
  sub: string;
  /** Requesting member code. */
  aud: MemberCode | string;
  purpose: string;
  fields: RecordField[];
  /** Consent id. */
  jti: string;
  iat: number;
  exp: number;
  approver: { userId: string; role: ConsentApproverRole };
}

export const CONSENT_TTL_SECONDS = 15 * 60;
export const AGE_OF_SELF_CONSENT = 15;
