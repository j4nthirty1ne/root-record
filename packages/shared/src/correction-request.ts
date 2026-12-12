import { CorrectionType } from './records';

/**
 * Flow 5: a correction requested in the citizen portal (confirmed with the user on 2026-12-13: 1a, 2a, 3 future,
 * 4 clerk, 5 keep).
 *
 * Whoever decides for the person (a parent on the birth record for a child; the person themself from 15 once they
 * have a portal account) asks for one of the commune's clerical corrections. A commune clerk always reviews it:
 * applies it (a new record version; holders are told as for any correction), asks the family to bring documents to
 * the commune office, or refuses it. Uploading documents, court-ordered changes and withdrawing a request are a
 * future plan. The commune can still start a correction itself (for families without a phone).
 */
export const CORRECTION_REQUEST_STATUS = {
  /** Sent from the portal: waiting for a commune clerk. */
  PENDING: 'PENDING',
  /** The clerk asked the family to bring documents to the commune office (uploading them is a future plan). */
  DOCUMENTS_REQUESTED: 'DOCUMENTS_REQUESTED',
  /** The clerk applied it: the record has a new version. */
  APPLIED: 'APPLIED',
  REFUSED: 'REFUSED',
} as const;
export type CorrectionRequestStatus = (typeof CORRECTION_REQUEST_STATUS)[keyof typeof CORRECTION_REQUEST_STATUS];

/** A request the clerk has not decided yet: one at a time per record. */
export const OPEN_CORRECTION_REQUEST_STATUSES: readonly CorrectionRequestStatus[] = ['PENDING', 'DOCUMENTS_REQUESTED'];
export const isOpenCorrectionRequest = (status: string) => (OPEN_CORRECTION_REQUEST_STATUSES as readonly string[]).includes(status);

/**
 * What a family may ask for in the portal: the commune's clerical corrections of the child's own details. Anything
 * else (sex, the address at birth, a parent, a duplicate, a new name by court decision) is done at the commune office.
 */
export const PORTAL_CORRECTION_TYPES: readonly CorrectionType[] = [
  CorrectionType.NAME_KH_SPELLING,
  CorrectionType.NAME_LATIN_SPELLING,
  CorrectionType.DATE_OF_BIRTH,
  CorrectionType.PLACE_OF_BIRTH,
];
export const isPortalCorrectionType = (type: string): type is CorrectionType => (PORTAL_CORRECTION_TYPES as readonly string[]).includes(type);

export interface CorrectionRequestEligibility {
  selectable: boolean;
  reason: 'SUBJECT_MUST_APPROVE' | 'NOT_A_GUARDIAN' | 'ALREADY_REQUESTED' | null;
}

/**
 * May the signed-in person ask for a correction of this record now? Only whoever decides for the person (the same rule
 * as consent: `refusal` is the code that rule gave, or null when they decide), and one open request per record.
 */
export function correctionRequestEligibility(input: { refusal: string | null; open: boolean }): CorrectionRequestEligibility {
  if (input.refusal === 'SUBJECT_MUST_APPROVE') return { selectable: false, reason: 'SUBJECT_MUST_APPROVE' };
  if (input.refusal) return { selectable: false, reason: 'NOT_A_GUARDIAN' };
  if (input.open) return { selectable: false, reason: 'ALREADY_REQUESTED' };
  return { selectable: true, reason: null };
}
