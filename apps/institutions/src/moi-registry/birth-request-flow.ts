import {
  CHILD_NAME_FIELDS,
  GDI_OWNED_PARENT_FIELDS,
  MOH_OWNED_RECORD_FIELDS,
  type BirthRoute,
  type ValueChange,
  daysBetween,
  fieldDiff,
  routeForBirth,
} from '@rr/shared';

/**
 * Confirmed Flow 1, the rules (pure, unit tested). The parent fills in the child's name and confirms; the clerk
 * approves, or changes a field and the parent re-confirms once. Hospital data is corrected by the hospital, parents'
 * identity data by GDI: neither the parent nor the clerk changes them in this flow.
 */

export const REQUEST_STATUS = {
  /** The parent's own draft in MOI DB: not yet visible to the commune. */
  UNSUBMITTED: 'DRAFT_UNSUBMITTED',
  /** Confirmed by the informant (CamDigiKey or thumbprint): the commune checks and approves. */
  SUBMITTED: 'SUBMITTED',
  /** The clerk changed a field: the parent re-confirms once, then it is registered. */
  RECONFIRM: 'AWAITING_RECONFIRMATION',
  CONFIRMED: 'CONFIRMED',
} as const;

/** Who owns a field the caller tried to change: the hospital (MOH) or GDI. */
export type FieldOwner = 'MOH' | 'GDI';
export type EditRefusal = { ok: false; code: 'FIELD_OWNED_BY_MOH' | 'FIELD_OWNED_BY_GDI' | 'FIELD_NOT_EDITABLE'; field: string; owner: FieldOwner | 'COMMUNE' };

/** What the parent may change before submitting: the child's name, and the father's ID number when the notice has none. */
export const PARENT_EDITABLE = [...CHILD_NAME_FIELDS, 'fatherIdNumber'] as const;

const ownerOf = (field: string): FieldOwner | null => {
  if ((MOH_OWNED_RECORD_FIELDS as readonly string[]).includes(field) || ['childGender', 'birthWeightGrams', 'placeOfDelivery', 'birthTime'].includes(field)) return 'MOH';
  if (field === 'mother' || field === 'father' || field.startsWith('mother.') || field.startsWith('father.') || field === 'motherIdNumber') return 'GDI';
  return null;
};

/** The parent's edit: only the child's name (and a missing father ID number). Anything else names its owner. */
export function checkParentEdit(keys: string[], opts: { noticeHasFather: boolean }): { ok: true } | EditRefusal {
  for (const k of keys) {
    if ((CHILD_NAME_FIELDS as readonly string[]).includes(k)) continue;
    if (k === 'fatherIdNumber' && !opts.noticeHasFather) continue;
    const owner = ownerOf(k) ?? (k === 'fatherIdNumber' ? 'MOH' : null);
    if (owner === 'MOH') return { ok: false, code: 'FIELD_OWNED_BY_MOH', field: k, owner };
    if (owner === 'GDI') return { ok: false, code: 'FIELD_OWNED_BY_GDI', field: k, owner };
    return { ok: false, code: 'FIELD_NOT_EDITABLE', field: k, owner: 'COMMUNE' };
  }
  return { ok: true };
}

/** Fields a clerk may change on a hospital birth (each change sends it back to the parent for one re-confirmation). */
export const CLERK_EDITABLE = [...CHILD_NAME_FIELDS, 'nationality', 'residenceVillageCode', 'placeOfBirthCode'] as const;
export type ClerkEditable = (typeof CLERK_EDITABLE)[number];

/**
 * The clerk's edit of a hospital birth. MOH fields (sex, date and time of birth) are refused; so is a parent whose
 * identity comes from the national ID register (corrected at GDI). A parent with no register entry stays editable.
 */
export function checkClerkEdit(
  keys: string[],
  parents: { motherLocked: boolean; fatherLocked: boolean },
): { ok: true } | EditRefusal {
  for (const k of keys) {
    if ((MOH_OWNED_RECORD_FIELDS as readonly string[]).includes(k)) return { ok: false, code: 'FIELD_OWNED_BY_MOH', field: k, owner: 'MOH' };
    if ((k === 'mother' && parents.motherLocked) || (k === 'father' && parents.fatherLocked)) {
      return { ok: false, code: 'FIELD_OWNED_BY_GDI', field: k, owner: 'GDI' };
    }
  }
  return { ok: true };
}

/** The clerk-editable fields as the parent confirmed them (the base for old → new). */
export function snapshotOf(f: Record<ClerkEditable, unknown>): Record<ClerkEditable, unknown> {
  return Object.fromEntries(CLERK_EDITABLE.map((k) => [k, f[k] ?? null])) as Record<ClerkEditable, unknown>;
}

/**
 * After a clerk edit of a submitted request: no difference from what the parent confirmed → still SUBMITTED (the clerk
 * can approve); any difference → AWAITING_RECONFIRMATION with the old → new list.
 */
export function clerkEditOutcome(confirmed: Record<ClerkEditable, unknown>, next: Record<ClerkEditable, unknown>): { status: string; changes: ValueChange[] } {
  const changes = fieldDiff(confirmed, next, CLERK_EDITABLE);
  return { status: changes.length ? REQUEST_STATUS.RECONFIRM : REQUEST_STATUS.SUBMITTED, changes };
}

/** The clerk approves: only a submitted request with nothing waiting for the parent registers directly. */
export function approveCheck(status: string): { ok: true } | { ok: false; code: string; message: string } {
  if (status === REQUEST_STATUS.SUBMITTED) return { ok: true };
  if (status === REQUEST_STATUS.RECONFIRM) return { ok: false, code: 'AWAITING_RECONFIRMATION', message: 'The parent has not re-confirmed your changes yet' };
  if (status === REQUEST_STATUS.UNSUBMITTED) return { ok: false, code: 'NOT_SUBMITTED', message: 'The parent has not submitted the request yet' };
  return { ok: false, code: 'NOT_SUBMITTED', message: `Registration is ${status}` };
}

/** The parent re-confirms once after a clerk change: then it is registered (no second approval). */
/**
 * Who hears about a request in the citizen portal ("please re-confirm", "registered"): the parent who made it, whether
 * they started it in the portal or at the commune office. Without a portal account nothing is delivered, and the
 * commune contacts the family itself. Clerk-started drafts (paper, declaration) and sandbox imports keep their own path.
 */
export function notifiesRequester(channel: string | null | undefined): boolean {
  return channel === 'PORTAL' || channel === 'COMMUNE_OFFICE';
}

export function reconfirmCheck(status: string): { ok: true } | { ok: false; code: string; message: string } {
  return status === REQUEST_STATUS.RECONFIRM ? { ok: true } : { ok: false, code: 'NOTHING_TO_RECONFIRM', message: `Registration is ${status}` };
}

/** Starting or submitting: within 30 days of the birth, else the late-registration (declaration) rules at the commune. */
export function routeCheck(birthDate: string, today: string): { ok: true; route: BirthRoute; daysSinceBirth: number } | { ok: false; route: BirthRoute; daysSinceBirth: number } {
  const route = routeForBirth(birthDate, today);
  return { ok: route === 'ONLINE_REQUEST', route, daysSinceBirth: daysBetween(birthDate, today) };
}

export type AutoCheckCode = 'NOTICE_VALID_AT_MOH' | 'IDS_VALID_AT_GDI' | 'WITHIN_30_DAYS' | 'NO_DUPLICATE' | 'MARRIAGE_RECORD';
export interface AutoCheck {
  code: AutoCheckCode;
  status: 'PASS' | 'FAIL' | 'SKIPPED';
  detail: string;
}

/** The commune's automatic checks (step 8), from what MoI found at MOH, GDI and in its own register. */
export function autoChecks(input: {
  notice: { found: boolean; version: number | null; confirmedVersion: number | null };
  ids: Array<{ nid: string; found: boolean }>;
  birthDate: string;
  submittedOn: string;
  duplicates: string[];
  hasFather: boolean;
}): AutoCheck[] {
  const { notice } = input;
  const days = daysBetween(input.birthDate, input.submittedOn);
  const missing = input.ids.filter((i) => !i.found).map((i) => i.nid);
  return [
    !notice.found
      ? { code: 'NOTICE_VALID_AT_MOH', status: 'FAIL', detail: 'MOH has no such notice for this parent' }
      : notice.confirmedVersion !== null && notice.version !== notice.confirmedVersion
        ? { code: 'NOTICE_VALID_AT_MOH', status: 'FAIL', detail: `The hospital changed the notice (v${notice.confirmedVersion} → v${notice.version}) after the parent confirmed` }
        : { code: 'NOTICE_VALID_AT_MOH', status: 'PASS', detail: `Notice v${notice.version} as confirmed` },
    missing.length
      ? { code: 'IDS_VALID_AT_GDI', status: 'FAIL', detail: `Not in the national ID register: ${missing.join(', ')}` }
      : { code: 'IDS_VALID_AT_GDI', status: 'PASS', detail: `${input.ids.length} ID number(s) found at GDI` },
    days > 30
      ? { code: 'WITHIN_30_DAYS', status: 'FAIL', detail: `Submitted ${days} days after the birth: late-registration rules apply` }
      : { code: 'WITHIN_30_DAYS', status: 'PASS', detail: `Submitted ${days} day(s) after the birth` },
    input.duplicates.length
      ? { code: 'NO_DUPLICATE', status: 'FAIL', detail: `Same mother and date of birth: ${input.duplicates.join(', ')}` }
      : { code: 'NO_DUPLICATE', status: 'PASS', detail: 'No other registration with the same mother and date of birth' },
    input.hasFather
      ? { code: 'MARRIAGE_RECORD', status: 'SKIPPED', detail: 'No marriage register is connected in this prototype (the unmarried-father branch comes later)' }
      : { code: 'MARRIAGE_RECORD', status: 'SKIPPED', detail: 'No father on the notice' },
  ];
}

export const autoChecksPass = (checks: AutoCheck[]) => checks.every((c) => c.status !== 'FAIL');

/** GDI-owned parent fields (for the clerk's locked parent columns). */
export const PARENT_LOCKED_FIELDS = GDI_OWNED_PARENT_FIELDS;
