/**
 * Flow 4: a passport, applied for in the citizen portal by the adult themself (confirmed with the user on 2026-12-13).
 *
 * The person (18+) signs in with CamDigiKey, sees their details from the birth record, picks a passport office and
 * confirms once (the consent, requester PASSPORT). The portal sends their own ID number, verified by CamDigiKey. The
 * passport office pulls the record from MoI, the person comes in for the photo and fingerprints, and the office issues
 * the passport. Minors' passports, fees, express service, other passport types, renewal, lost passports and delivery
 * are a future plan.
 */
export const PASSPORT_APPLICATION_STATUS = {
  /** Confirmed in the portal; the passport office waits for the record from MoI. */
  SENT: 'SENT',
  /** The record arrived: the person comes to the office for the photo and fingerprints. */
  READY_FOR_COUNTER: 'READY_FOR_COUNTER',
  ISSUED: 'ISSUED',
  FAILED: 'FAILED',
  WITHDRAWN: 'WITHDRAWN',
} as const;
export type PassportApplicationStatus = (typeof PASSPORT_APPLICATION_STATUS)[keyof typeof PASSPORT_APPLICATION_STATUS];

/** Adults only in the MVP (a minor's passport is a future plan). */
export const PASSPORT_MIN_AGE = 18;
/** An ordinary adult passport is valid 10 years. */
export const PASSPORT_VALID_YEARS = 10;

export interface PassportEligibility {
  selectable: boolean;
  reason: 'TOO_YOUNG' | 'NO_BIRTH_RECORD' | 'ALREADY_APPLIED' | 'HAS_PASSPORT' | null;
}

/**
 * May the signed-in person apply now? From 18, with a digital birth record (the office fills the application from it;
 * without one, the commune first registers the paper certificate), once (renewal is a future plan).
 */
export function passportEligibility(input: { age: number; hasBirthRecord: boolean; existing: PassportApplicationStatus | null }): PassportEligibility {
  if (input.existing === 'ISSUED') return { selectable: false, reason: 'HAS_PASSPORT' };
  if (input.existing === 'SENT' || input.existing === 'READY_FOR_COUNTER') return { selectable: false, reason: 'ALREADY_APPLIED' };
  if (input.age < PASSPORT_MIN_AGE) return { selectable: false, reason: 'TOO_YOUNG' };
  if (!input.hasBirthRecord) return { selectable: false, reason: 'NO_BIRTH_RECORD' };
  return { selectable: true, reason: null };
}
