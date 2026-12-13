import { AGE_OF_SELF_CONSENT } from './records';

/**
 * Flow 3: a first national ID card, applied for in the citizen portal (confirmed with the user on 2026-12-13).
 *
 * From 15 the portal reminds the parent; the parent picks the child, an ID office and the current address, and confirms
 * once (the consent). GDI receives the application and pulls the record from MoI; the teen goes to the office for the
 * photo and fingerprints; the national ID register gives the number. Fees, lost or renewed cards, time slots and a teen
 * with no parent on the birth record are a future plan.
 */
export const ID_APPLICATION_STATUS = {
  /** The parent confirmed; GDI waits for the record from MoI. */
  SENT: 'SENT',
  /** The record arrived: the teen comes to the ID office for the photo and fingerprints. */
  READY_FOR_COUNTER: 'READY_FOR_COUNTER',
  ISSUED: 'ISSUED',
  /** Under 15 when GDI checked (nothing released), or the record could not be read. */
  FAILED: 'FAILED',
  /** The family withdrew the consent before the record arrived. */
  WITHDRAWN: 'WITHDRAWN',
} as const;
export type IdApplicationStatus = (typeof ID_APPLICATION_STATUS)[keyof typeof ID_APPLICATION_STATUS];

/** The age from which a first national ID card is issued (the same age a person starts deciding for themself). */
export const ID_CARD_MIN_AGE = AGE_OF_SELF_CONSENT;

/**
 * The birth-record fields printed on a national ID card or a passport. When a correction changes one of them after
 * the card or passport was issued, it "differs from the birth record": the holder needs a replacement (a future plan;
 * for now they are told, and the old document stays valid until replaced).
 */
export const PRINTED_RECORD_FIELDS = ['lastNameKh', 'firstNameKh', 'lastNameEn', 'firstNameEn', 'gender', 'dob', 'placeOfBirth', 'nationality'] as const;

/** Which of the changed fields are printed on the document (in the order printed). */
export function printedFieldsChanged(changedFields: readonly string[]): string[] {
  return PRINTED_RECORD_FIELDS.filter((f) => changedFields.includes(f));
}

export interface IdCardEligibility {
  selectable: boolean;
  reason: 'TOO_YOUNG' | 'ALREADY_APPLIED' | 'HAS_CARD' | 'SUBJECT_MUST_APPROVE' | null;
}

/** May the parent apply for this child now? From 15, once, and not when the young person already decides themself. */
export function idCardEligibility(input: { age: number; existing: IdApplicationStatus | null; subjectMustApprove: boolean }): IdCardEligibility {
  if (input.existing === 'ISSUED') return { selectable: false, reason: 'HAS_CARD' };
  if (input.existing === 'SENT' || input.existing === 'READY_FOR_COUNTER') return { selectable: false, reason: 'ALREADY_APPLIED' };
  if (input.age < ID_CARD_MIN_AGE) return { selectable: false, reason: 'TOO_YOUNG' };
  if (input.subjectMustApprove) return { selectable: false, reason: 'SUBJECT_MUST_APPROVE' };
  return { selectable: true, reason: null };
}
