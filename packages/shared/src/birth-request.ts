import { daysBetween } from './dates';

/**
 * Flow 1 (getting a birth certificate), as confirmed. Who owns what:
 * - the hospital (MOH) owns the birth notice;
 * - GDI (a department of MoI) owns the parents' identity data (the national ID register);
 * - the commune (MoI civil registry) owns the birth record;
 * - the citizen portal is the front door and stores no personal data;
 * - CamDigiKey does eKYC only (login + confirmation);
 * - CamDX connects the systems: every cross-system call is signed and logged.
 */

/**
 * The birth signal MOH sends to MoI when a notice is saved: enough to route and watch the notice, nothing about the
 * people (no names, no ID numbers). MoI keeps it as an "unclaimed notice" until a parent asks.
 */
export interface BirthSignal {
  /** The reference printed on the mother's slip (BN-XXXXXXXX). */
  noticeRef: string;
  /** Commune/sangkat of the parents' permanent residence: the commune that will register the birth. */
  residenceCommuneCode: string;
  /** yyyy-MM-dd (Cambodia time). */
  birthDate: string;
}
export const BIRTH_SIGNAL_FIELDS = ['noticeRef', 'residenceCommuneCode', 'birthDate'] as const;

/** A notice reference on the slip: BN- and 8 capital letters or digits. */
export const NOTICE_REF_PATTERN = /^BN-[0-9A-Z]{8}$/;

/** Up to this many days after the birth, a parent can ask online; later it is a late registration (declaration rules). */
export const ONLINE_REQUEST_MAX_DAYS = 30;
/** An unclaimed notice this many days after the birth is highlighted at the commune, with a reminder action. */
export const UNCLAIMED_REMINDER_DAYS = 20;

export type BirthRoute = 'ONLINE_REQUEST' | 'LATE_REGISTRATION';

/** Within 30 days: the online request (or the same form at the commune). Later: the late-registration (declaration) rules. */
export function routeForBirth(birthDate: string, today: string): BirthRoute {
  return daysBetween(birthDate, today) > ONLINE_REQUEST_MAX_DAYS ? 'LATE_REGISTRATION' : 'ONLINE_REQUEST';
}

/** How an unclaimed notice looks in the commune list. */
export function unclaimedAlert(birthDate: string, today: string): { daysSinceBirth: number; remind: boolean; late: boolean } {
  const daysSinceBirth = daysBetween(birthDate, today);
  return { daysSinceBirth, remind: daysSinceBirth >= UNCLAIMED_REMINDER_DAYS, late: daysSinceBirth > ONLINE_REQUEST_MAX_DAYS };
}

/** Fields of the hospital notice shown read-only in the preview (lock icon, badge "ពី MOH ✓"). */
export const MOH_NOTICE_FIELDS = ['childGender', 'birthAt', 'birthWeightGrams', 'placeOfDelivery'] as const;
export type MohNoticeField = (typeof MOH_NOTICE_FIELDS)[number];

/** Fields of the birth record that come from the hospital notice: neither the parent nor the clerk may change them. */
export const MOH_OWNED_RECORD_FIELDS = ['gender', 'dob', 'birthAt'] as const;
/** Parent fields that come from the national ID register (GDI): corrected at GDI, never in this flow. */
export const GDI_OWNED_PARENT_FIELDS = ['lastNameKh', 'firstNameKh', 'lastNameEn', 'firstNameEn', 'dob', 'nationality', 'placeOfBirth'] as const;
/** What the parent fills in: the child's name (Khmer + Latin). */
export const CHILD_NAME_FIELDS = ['lastNameKh', 'firstNameKh', 'lastNameEn', 'firstNameEn'] as const;

/** How the informant confirmed: CamDigiKey in the portal, or a thumbprint on the form at the commune office. */
export type ConfirmationMethod = 'CAMDIGIKEY' | 'THUMBPRINT';
export type RequestChannel = 'PORTAL' | 'COMMUNE_OFFICE';

/** One changed field, old → new (what the parent re-confirms after a clerk edit). */
export interface ValueChange {
  field: string;
  old: unknown;
  new: unknown;
}

/** The fields that differ between two versions (only the given keys, in their order). */
export function fieldDiff<T extends object>(before: T, after: T, keys: readonly (keyof T & string)[]): ValueChange[] {
  return keys
    .filter((k) => JSON.stringify(before[k] ?? null) !== JSON.stringify(after[k] ?? null))
    .map((k) => ({ field: k, old: before[k] ?? null, new: after[k] ?? null }));
}

/** Portal notifications carry a kind and a link only: never a name, a date of birth or an ID number. */
export type NotificationKind =
  | 'BIRTH_NOTICE_REMINDER'
  | 'BIRTH_REQUEST_RECONFIRM'
  | 'BIRTH_REGISTERED'
  | 'REGISTRATION_TO_CONFIRM'
  /** Flow 2: the school's answer to an enrolment application (the portal shows the status, fetched from MoEYS). */
  | 'SCHOOL_APPLICATION_RECEIVED'
  | 'SCHOOL_APPLICATION_ACCEPTED'
  | 'SCHOOL_APPLICATION_REFUSED'
  /** Flow 3: GDI received the record (the teen comes to the ID office), then the card was issued. */
  | 'ID_APPLICATION_READY'
  | 'ID_CARD_ISSUED'
  /** Flow 4: the passport office received the record (come in), then issued the passport. */
  | 'PASSPORT_APPLICATION_READY'
  | 'PASSPORT_ISSUED'
  /** A birth-record correction changed what is printed on an issued ID card or passport: a replacement is needed. */
  | 'ID_CARD_REPLACEMENT_NEEDED'
  | 'PASSPORT_REPLACEMENT_NEEDED'
  /** Flow 5: the commune clerk's answer to a correction requested in the portal. */
  | 'CORRECTION_APPLIED'
  | 'CORRECTION_DOCUMENTS_REQUESTED'
  | 'CORRECTION_REFUSED';

export const NOTIFICATION_KINDS: NotificationKind[] = [
  'BIRTH_NOTICE_REMINDER',
  'BIRTH_REQUEST_RECONFIRM',
  'BIRTH_REGISTERED',
  'REGISTRATION_TO_CONFIRM',
  'SCHOOL_APPLICATION_RECEIVED',
  'SCHOOL_APPLICATION_ACCEPTED',
  'SCHOOL_APPLICATION_REFUSED',
  'ID_APPLICATION_READY',
  'ID_CARD_ISSUED',
  'PASSPORT_APPLICATION_READY',
  'PASSPORT_ISSUED',
  'ID_CARD_REPLACEMENT_NEEDED',
  'PASSPORT_REPLACEMENT_NEEDED',
  'CORRECTION_APPLIED',
  'CORRECTION_DOCUMENTS_REQUESTED',
  'CORRECTION_REFUSED',
];
