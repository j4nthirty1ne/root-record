import {
  ALL_CORRECTION_TYPES,
  COURT_ONLY_CORRECTION_TYPES,
  CorrectionType,
  ErrorCode,
  daysBetween,
  isIsoDate,
  levenshtein,
  normaliseCourtDecisionNo,
  normaliseKhmerName,
  normaliseLatinName,
} from '@rr/shared';

/** Keys a clerk must/may send in `changes` for each correction type. */
export const CORRECTION_INPUT: Record<CorrectionType, string[]> = {
  [CorrectionType.NAME_KH_SPELLING]: ['lastNameKh', 'firstNameKh'],
  [CorrectionType.NAME_LATIN_SPELLING]: ['lastNameEn', 'firstNameEn'],
  [CorrectionType.GENDER]: ['gender'],
  [CorrectionType.DATE_OF_BIRTH]: ['dob'],
  [CorrectionType.LUNAR_DATE_OF_BIRTH]: [],
  [CorrectionType.PLACE_OF_BIRTH]: ['placeOfBirthCode'],
  [CorrectionType.REGISTRATION_ADDRESS]: ['provinceCode', 'districtCode', 'communeCode', 'residenceVillageCode'],
  [CorrectionType.PARENT_DETAILS]: ['motherIdNumber', 'fatherIdNumber'],
  [CorrectionType.DUPLICATE_REGISTRATION]: ['duplicateOf'],
  [CorrectionType.NAME_CHANGE]: ['lastNameKh', 'firstNameKh', 'lastNameEn', 'firstNameEn'],
};

/** Limits that keep a correction "clerical". Larger changes are substantive → court. */
export const MAX_LATIN_NAME_EDITS = (len: number): number => Math.max(2, Math.ceil(len * 0.2));
export const MAX_KHMER_NAME_EDITS = 2;
export const MAX_DOB_SHIFT_DAYS = 31;
/** A one-digit typo in a parent ID number. TODO(policy): real process should verify the parent identity documents. */
export const MAX_NID_DIGIT_EDITS = 1;

export interface CurrentForCorrection {
  lastNameKh: string;
  firstNameKh: string;
  lastNameEn: string;
  firstNameEn: string;
  dob: string;
  motherIdNumber: string | null;
  fatherIdNumber: string | null;
}

/**
 * `byCourt`: the change goes beyond what a commune may correct on its own and is applied on a court decision
 * (its number was entered). Without a number, the same change is refused with COURT_ORDER_REQUIRED.
 */
export type CorrectionAssessment =
  | { ok: true; type: CorrectionType; changes: Record<string, string | null>; byCourt: boolean }
  | { ok: false; error: string; message: string };

export interface CorrectionOptions {
  /** The number of the court decision that orders this change (see normaliseCourtDecisionNo). */
  courtDecisionNo?: string | null;
}

const court = (message: string): CorrectionAssessment => ({ ok: false, error: ErrorCode.COURT_ORDER_REQUIRED, message });
const invalid = (message: string): CorrectionAssessment => ({ ok: false, error: ErrorCode.VALIDATION_FAILED, message });

/**
 * Decide whether a requested correction is an administrative (commune-level) one.
 * Pure; the service then re-runs the full validation on the corrected record.
 */
export function assessCorrection(
  type: string,
  current: CurrentForCorrection,
  rawChanges: Record<string, unknown>,
  opts: CorrectionOptions = {},
): CorrectionAssessment {
  const decision = normaliseCourtDecisionNo(opts.courtDecisionNo);
  let byCourt = false;
  /** Beyond a commune's limits: refused, unless a court decision number was entered (then the court's change applies). */
  const beyond = (message: string): CorrectionAssessment | null => {
    if (!decision) return court(`${message}. Enter the court decision number to apply a change the court ordered`);
    byCourt = true;
    return null;
  };
  const isCourtOnly = (COURT_ONLY_CORRECTION_TYPES as string[]).includes(type);
  if (!(ALL_CORRECTION_TYPES as string[]).includes(type) && !isCourtOnly) {
    return decision
      ? invalid(`Unknown correction type "${type}": use ${CorrectionType.NAME_CHANGE} or one of the 9 types for the fields the court changed`)
      : court(`"${type}" is not one of the 9 administrative correction types — this change requires a court order`);
  }
  if (isCourtOnly && !decision) {
    return court(`${type} is ordered by a court — enter the court decision number`);
  }
  if (isCourtOnly) byCourt = true;
  const t = type as CorrectionType;
  const allowed = CORRECTION_INPUT[t];
  const extra = Object.keys(rawChanges).filter((k) => !allowed.includes(k));
  if (extra.length) return invalid(`Unexpected fields for ${t}: ${extra.join(', ')}`);
  const changes: Record<string, string | null> = {};
  for (const [k, v] of Object.entries(rawChanges)) {
    if (v !== null && typeof v !== 'string') return invalid(`${k} must be a string`);
    changes[k] = v as string | null;
  }
  const need = (k: string) => (typeof changes[k] === 'string' && changes[k] !== '' ? (changes[k] as string) : null);

  switch (t) {
    case CorrectionType.NAME_LATIN_SPELLING: {
      if (!need('lastNameEn') && !need('firstNameEn')) return invalid('changes.lastNameEn or changes.firstNameEn is required');
      const next = { last: normaliseLatinName(need('lastNameEn') ?? current.lastNameEn), first: normaliseLatinName(need('firstNameEn') ?? current.firstNameEn) };
      const a = normaliseLatinName(`${current.lastNameEn} ${current.firstNameEn}`);
      const b = `${next.last} ${next.first}`;
      if (a === b) return invalid('New Latin name is identical to the current one');
      const sameParts = a.split(' ').length === b.split(' ').length;
      const dist = levenshtein(a, b);
      if (!sameParts || dist > MAX_LATIN_NAME_EDITS(a.length)) {
        const r = beyond(`Changing "${a}" to "${b}" (${dist} edits) is a change of name, not a spelling correction — requires a court order`);
        if (r) return r;
      }
      if ('lastNameEn' in changes) changes.lastNameEn = next.last;
      if ('firstNameEn' in changes) changes.firstNameEn = next.first;
      break;
    }
    case CorrectionType.NAME_KH_SPELLING: {
      if (!need('lastNameKh') && !need('firstNameKh')) return invalid('changes.lastNameKh or changes.firstNameKh is required');
      const next = { last: normaliseKhmerName(need('lastNameKh') ?? current.lastNameKh), first: normaliseKhmerName(need('firstNameKh') ?? current.firstNameKh) };
      const a = normaliseKhmerName(`${current.lastNameKh} ${current.firstNameKh}`);
      const b = `${next.last} ${next.first}`;
      if (a === b) return invalid('New Khmer name is identical to the current one');
      if (levenshtein(a, b) > MAX_KHMER_NAME_EDITS) {
        const r = beyond(`Changing "${a}" to "${b}" is a change of name, not a spelling correction — requires a court order`);
        if (r) return r;
      }
      if ('lastNameKh' in changes) changes.lastNameKh = next.last;
      if ('firstNameKh' in changes) changes.firstNameKh = next.first;
      break;
    }
    case CorrectionType.GENDER:
      if (need('gender') !== 'M' && need('gender') !== 'F') return invalid('changes.gender must be M or F');
      break;
    case CorrectionType.DATE_OF_BIRTH: {
      const next = need('dob');
      if (!next || !isIsoDate(next)) return invalid('changes.dob must be YYYY-MM-DD');
      if (Math.abs(daysBetween(current.dob, next)) > MAX_DOB_SHIFT_DAYS) {
        const r = beyond(`Moving the date of birth by more than ${MAX_DOB_SHIFT_DAYS} days requires a court order`);
        if (r) return r;
      }
      break;
    }
    case CorrectionType.LUNAR_DATE_OF_BIRTH:
      break; // recomputed from the Gregorian date
    case CorrectionType.PLACE_OF_BIRTH:
      if (!need('placeOfBirthCode')) return invalid('changes.placeOfBirthCode (village code) is required');
      break;
    case CorrectionType.REGISTRATION_ADDRESS:
      if (!need('provinceCode') || !need('districtCode') || !need('communeCode') || !need('residenceVillageCode')) {
        return invalid('provinceCode, districtCode, communeCode and residenceVillageCode are all required');
      }
      break;
    case CorrectionType.PARENT_DETAILS: {
      if (!('motherIdNumber' in changes) && !('fatherIdNumber' in changes)) return invalid('changes.motherIdNumber or changes.fatherIdNumber is required');
      for (const [key, old] of [
        ['motherIdNumber', current.motherIdNumber],
        ['fatherIdNumber', current.fatherIdNumber],
      ] as const) {
        if (!(key in changes)) continue;
        const next = changes[key];
        if (!next) return invalid(`${key} cannot be removed administratively`);
        // Adding a missing father is an acknowledgement; replacing a parent is not clerical.
        if (old && levenshtein(old, next) > MAX_NID_DIGIT_EDITS) {
          const r = beyond(`Replacing the ${key === 'motherIdNumber' ? 'mother' : 'father'} (not a typo in the ID number) requires a court order`);
          if (r) return r;
        }
      }
      break;
    }
    case CorrectionType.DUPLICATE_REGISTRATION:
      if (!need('duplicateOf')) return invalid('changes.duplicateOf (surviving KIDC) is required');
      break;
    case CorrectionType.NAME_CHANGE: {
      // Ordered by a court: Khmer and Latin names together (the record is validated again afterwards, incl. romanisation).
      const next = {
        lastNameKh: normaliseKhmerName(need('lastNameKh') ?? current.lastNameKh),
        firstNameKh: normaliseKhmerName(need('firstNameKh') ?? current.firstNameKh),
        lastNameEn: normaliseLatinName(need('lastNameEn') ?? current.lastNameEn),
        firstNameEn: normaliseLatinName(need('firstNameEn') ?? current.firstNameEn),
      };
      const now = [current.lastNameKh, current.firstNameKh, current.lastNameEn, current.firstNameEn].map((s, i) => (i < 2 ? normaliseKhmerName(s) : normaliseLatinName(s)));
      if (JSON.stringify(Object.values(next)) === JSON.stringify(now)) return invalid('The new name is identical to the current one');
      for (const k of Object.keys(next) as (keyof typeof next)[]) if (k in changes) changes[k] = next[k];
      break;
    }
  }
  return { ok: true, type: t, changes, byCourt };
}
