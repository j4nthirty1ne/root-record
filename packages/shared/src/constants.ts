/** CamDX (X-Road style) identifiers used by every member. */
export const XROAD_INSTANCE = 'CAMBODIA';
export const MEMBER_CLASS = 'GOV';

export enum MemberCode {
  MOH = 'MOH',
  MOI = 'MOI',
  CAMDIGIKEY = 'CAMDIGIKEY',
  MOEYS = 'MOEYS',
  GDI = 'GDI',
  PASSPORT = 'PASSPORT',
  /** Commune administrative police post (ប៉ុស្តិ៍នគរបាលរដ្ឋបាល): family books and residence books. */
  COMMUNE_POLICE = 'COMMUNE_POLICE',
  /**
   * Citizen portal: the government's online service for people. A CamDX member of its own: it holds sessions
   * (opened from a CamDigiKey identity assertion), collects consent and signs consent tokens, and forwards a
   * signed-in person's requests (birth certificate, confirmations, own records) to the institutions.
   */
  PORTAL = 'PORTAL',
}

export const ALL_MEMBER_CODES = Object.values(MemberCode);

/** Each member exposes exactly one subsystem in this prototype. */
export const MEMBER_SUBSYSTEM: Record<MemberCode, string> = {
  [MemberCode.MOH]: 'BIRTH_NOTIFY',
  [MemberCode.MOI]: 'CIVIL_REGISTRY',
  [MemberCode.CAMDIGIKEY]: 'IDENTITY',
  [MemberCode.MOEYS]: 'SIS',
  [MemberCode.GDI]: 'ID_REGISTRY',
  [MemberCode.PASSPORT]: 'PASSPORT_REGISTRY',
  [MemberCode.COMMUNE_POLICE]: 'HOUSEHOLD_REGISTRY',
  [MemberCode.PORTAL]: 'CITIZEN_SERVICES',
};

/** Client identity the gateway uses when it pushes events to subscribers. */
export const GATEWAY_EVENTS_CLIENT = `${XROAD_INSTANCE}/${MEMBER_CLASS}/GATEWAY/EVENTS`;

export const ServiceCode = {
  // ── Flow 1: getting a birth certificate (confirmed flow) ──────────────────
  /** MOH → MOI: a notice was saved. { noticeRef, residenceCommuneCode, birthDate } only: no names, no ID numbers. */
  sendBirthSignal: 'sendBirthSignal',
  /** MOI → MOH: pull one notice by its reference (or by mother ID + birth date + hospital), on each preview. */
  getBirthNotice: 'getBirthNotice',
  /** MOI → MOH: the notice was claimed (request submitted) or registered (KIDC issued). */
  setBirthNoticeStatus: 'setBirthNoticeStatus',
  /** MOI → MOH: remind the mother of an unclaimed notice (MOH knows who she is; MoI does not). */
  remindBirthNotice: 'remindBirthNotice',
  /** Portal → MOH: a parent reports a mistake in hospital data; the hospital corrects its own notice. */
  reportBirthNoticeMistake: 'reportBirthNoticeMistake',
  /** MOI → GDI: a parent's identity from the national ID register (GDI is a department of MoI). */
  getParentIdentity: 'getParentIdentity',
  /** MOH or MOI → portal: a notification for a person with a portal account (a kind and a link, no personal data). */
  notifyCitizen: 'notifyCitizen',
  /** Portal → MOI: start a request (DRAFT_UNSUBMITTED in MOI DB, owned by the signed-in parent). */
  startBirthRequest: 'startBirthRequest',
  /** Portal → MOI: the parent's requests. */
  listBirthRequests: 'listBirthRequests',
  /** Portal → MOI: one request with its full preview (MOH and GDI data pulled again on every view). */
  getBirthRequest: 'getBirthRequest',
  /** Portal → MOI: the parent enters the child's name (and the father's ID number if the notice has none). */
  updateBirthRequest: 'updateBirthRequest',
  /** Portal → MOI: confirm and submit with CamDigiKey (the informant's confirmation). */
  submitBirthRequest: 'submitBirthRequest',
  /** Portal → MOI: re-confirm once after the clerk changed a field (the parent sees old → new). */
  reconfirmBirthRequest: 'reconfirmBirthRequest',
  /** Portal → MOI: births waiting for this person's confirmation (paper certificates and declarations). */
  listConfirmations: 'listConfirmations',
  /** Portal → MOI: consent requests and decisions are captured in the portal but stored by MoI (one service per action). */
  storeConsentRequest: 'storeConsentRequest',
  listStoredConsents: 'listStoredConsents',
  getStoredConsent: 'getStoredConsent',
  decideStoredConsent: 'decideStoredConsent',
  revokeStoredConsent: 'revokeStoredConsent',
  collectStoredConsent: 'collectStoredConsent',
  getRecord: 'getRecord',
  getGuardians: 'getGuardians',
  lookupParent: 'lookupParent',
  getChildren: 'getChildren',
  /** Portal → MOI: a parent signed in to the portal confirms a birth registration. */
  confirmRegistration: 'confirmRegistration',
  /** Requester → portal: ask the person (or their guardian) for consent; they decide in the citizen portal. */
  createConsentRequest: 'createConsentRequest',
  /** Requester → portal: collect the portal-signed consent token once the request is approved. */
  getConsentToken: 'getConsentToken',
  /**
   * Holder → MOI: after a record.corrected notice (field names only), pull the new values. No consent token: the
   * gateway lets only a member that already holds the record call it, and releases only the fields it holds.
   */
  getRecordUpdate: 'getRecordUpdate',
  /** GDI → MOI: enter a newly issued card in the national ID register (the register assigns the number). */
  registerNationalId: 'registerNationalId',
  /** CamDigiKey or portal → MOI: the signed-in holder's own card (digital ID card in the app and the portal). */
  getIdCard: 'getIdCard',
  /** MOI → commune police: add a newly registered child to the parents' family book (the birth record is the evidence). */
  familyBookMemberAdd: 'family-book-member-add',
  /** Portal → commune police: the signed-in person's own family book. */
  familyBookGet: 'family-book-get',
  // ── Flow 2 (enrolling at school from the school's QR form) ─────────────
  /** Portal → MoEYS: the school's enrolment form (school, year, grades, the fields it asks for). */
  getEnrollmentForm: 'getEnrollmentForm',
  /** Portal → MoEYS: a parent's application for one or more children, each with its consent request. */
  submitEnrollmentApplication: 'submitEnrollmentApplication',
  /** Portal → MoEYS: the applications and places of these children (the parent's own), with the school's answer. */
  listEnrollmentApplications: 'listEnrollmentApplications',
  // ── Flow 3 (first national ID card, applied for in the portal) ─────────
  /** Portal → GDI: the ID offices and what GDI asks for. */
  getIdApplicationForm: 'getIdApplicationForm',
  /** Portal → GDI: a parent's application for a child's first card, with its consent request. */
  submitIdApplication: 'submitIdApplication',
  /** Portal → GDI: the card applications of these children (the parent's own), with their status. */
  listIdApplications: 'listIdApplications',
  // ── Flow 4 (passport, applied for in the portal by the adult) ──────────
  /** Portal → passport office: its offices and the fields it receives. */
  getPassportApplicationForm: 'getPassportApplicationForm',
  /** Portal → passport office: the signed-in adult's application (office, own ID number, consent request). */
  submitPassportApplication: 'submitPassportApplication',
  /** Portal → passport office: the person's own passport applications and their status. */
  listPassportApplications: 'listPassportApplications',
  // ── Flow 5 (a correction requested in the portal) ──────────────────────
  /** Portal → MoI: check a correction first (old → new, clerical or not); nothing is stored. */
  previewCorrectionRequest: 'previewCorrectionRequest',
  /** Portal → MoI: whoever decides for the person asks for a clerical correction; a commune clerk reviews it. */
  requestCorrection: 'requestCorrection',
  /** Portal → MoI: the current details and the correction requests of these records (the person's own and their children's). */
  listCorrectionRequests: 'listCorrectionRequests',
} as const;

/**
 * The one purpose each requester's consent may name. The gateway's ACL for getRecord accepts a consent token only
 * when it names this purpose, so a token given for school enrolment cannot be used for anything else.
 */
export const CONSENT_PURPOSE: Partial<Record<MemberCode, string>> = {
  [MemberCode.MOEYS]: 'SCHOOL_ENROLLMENT',
  [MemberCode.GDI]: 'NATIONAL_ID_APPLICATION',
  [MemberCode.PASSPORT]: 'PASSPORT_APPLICATION',
};

/**
 * The real CamDigiKey KYC API is published on CamDX under this member and subsystem:
 * /r1/CAMBODIA/GOV/CAMDX-20201222/CAMDIGIKEY_KYC/{endpoint}. It is a provider only (it never calls).
 */
export const CAMDIGIKEY_KYC = { member: 'CAMDX-20201222', subsystem: 'CAMDIGIKEY_KYC' } as const;
export const KYC_ENDPOINTS = ['info-v2.1', 'info-face-v2.1', 'ocr-idcard-v2.1'] as const;
export type KycEndpoint = (typeof KYC_ENDPOINTS)[number];

/** Request body of info-v2.1 / info-face-v2.1 / ocr-idcard-v2.1 (fields as published). */
export interface KycRequest {
  idNumber: string;
  firstNameKh: string;
  lastNameKh: string;
  firstNameEn: string;
  lastNameEn: string;
  gender: 'M' | 'F';
  /** yyyy-MM-dd */
  dob: string;
  /** yyyy-MM-dd: ID card issue date */
  issuedDate: string;
  /** yyyy-MM-dd: ID card expiry date */
  expiredDate: string;
}
export const KYC_COMPARED_FIELDS = ['firstNameKh', 'lastNameKh', 'firstNameEn', 'lastNameEn', 'gender', 'dob', 'issuedDate', 'expiredDate'] as const;

/** Response wrapper: error 0 = success. */
export interface KycResponse {
  error: number;
  message: string;
  data: { idNumber: string; score: number; incorrectFields: string[] } | null;
}

/** Display names (English) for dashboards and logs. */
export const MEMBER_NAMES: Record<string, string> = {
  MOH: 'Ministry of Health',
  MOI: 'Ministry of Interior — Civil Registration',
  CAMDIGIKEY: 'CamDigiKey (digital identity, eKYC)',
  PORTAL: 'Citizen portal',
  MOEYS: 'Ministry of Education, Youth and Sport',
  GDI: 'General Department of Identification',
  PASSPORT: 'Passport Office',
  COMMUNE_POLICE: 'Commune Administrative Police',
  'CAMDX-20201222': 'CamDigiKey KYC',
  GATEWAY: 'CamDX Gateway',
};

/** HTTP header names (lower-case, as Node exposes them). */
export const H = {
  client: 'x-road-client',
  requestId: 'x-road-request-id',
  timestamp: 'x-road-timestamp',
  /** Gateway signature over the response it returns to a client. */
  responseSignature: 'x-road-signature',
  /** Gateway signature over a request it forwards to a provider. */
  gatewaySignature: 'x-gateway-signature',
  consent: 'x-consent-token',
  authorization: 'authorization',
} as const;

export interface ClientId {
  instance: string;
  memberClass: string;
  member: string;
  subsystem: string;
}

export function formatClientId(member: string, subsystem: string): string {
  return `${XROAD_INSTANCE}/${MEMBER_CLASS}/${member}/${subsystem}`;
}

export function parseClientId(value: string | undefined | null): ClientId | null {
  if (!value) return null;
  const parts = value.split('/');
  if (parts.length !== 4 || parts.some((p) => p.length === 0)) return null;
  const [instance, memberClass, member, subsystem] = parts as [string, string, string, string];
  return { instance, memberClass, member, subsystem };
}

/** Cambodia local time (ICT, UTC+7) — used for "date of birth" boundaries. */
export const ICT_OFFSET_MINUTES = 7 * 60;
