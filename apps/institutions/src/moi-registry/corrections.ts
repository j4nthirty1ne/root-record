import { ALL_CORRECTION_TYPES, CorrectionType, ErrorCode, daysBetween, isIsoDate, levenshtein, normaliseKhmerName, normaliseLatinName } from '@rr/shared';

/** Keys a clerk must/may send in `changes` for each correction type. */
export const CORRECTION_INPUT: Record<CorrectionType, string[]> = {
  [CorrectionType.NAME_KH_SPELLING]: ['nameKh'],
  [CorrectionType.NAME_LATIN_SPELLING]: ['nameLatin'],
  [CorrectionType.SEX]: ['sex'],
  [CorrectionType.DATE_OF_BIRTH]: ['dateOfBirth'],
  [CorrectionType.LUNAR_DATE_OF_BIRTH]: [],
  [CorrectionType.PLACE_OF_BIRTH]: ['placeOfBirthCode'],
  [CorrectionType.REGISTRATION_ADDRESS]: ['provinceCode', 'districtCode', 'communeCode'],
  [CorrectionType.PARENT_DETAILS]: ['motherNid', 'fatherNid'],
  [CorrectionType.DUPLICATE_REGISTRATION]: ['duplicateOf'],
};

/** Limits that keep a correction "clerical". Larger changes are substantive → court. */
export const MAX_LATIN_NAME_EDITS = (len: number): number => Math.max(2, Math.ceil(len * 0.2));
export const MAX_KHMER_NAME_EDITS = 2;
export const MAX_DOB_SHIFT_DAYS = 31;
/** A one-digit typo in a parent NID. TODO(policy): real process should verify the parent identity documents. */
export const MAX_NID_DIGIT_EDITS = 1;

export interface CurrentForCorrection {
  nameKh: string;
  nameLatin: string;
  dateOfBirth: string;
  motherNid: string;
  fatherNid: string | null;
}

export type CorrectionAssessment =
  | { ok: true; type: CorrectionType; changes: Record<string, string | null> }
  | { ok: false; error: string; message: string };

const court = (message: string): CorrectionAssessment => ({ ok: false, error: ErrorCode.COURT_ORDER_REQUIRED, message });
const invalid = (message: string): CorrectionAssessment => ({ ok: false, error: ErrorCode.VALIDATION_FAILED, message });

/**
 * Decide whether a requested correction is an administrative (commune-level) one.
 * Pure; the service then re-runs the full validation on the corrected record.
 */
export function assessCorrection(type: string, current: CurrentForCorrection, rawChanges: Record<string, unknown>): CorrectionAssessment {
  if (!(ALL_CORRECTION_TYPES as string[]).includes(type)) {
    return court(`"${type}" is not one of the 9 administrative correction types — this change requires a court order`);
  }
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
      const next = need('nameLatin');
      if (!next) return invalid('changes.nameLatin is required');
      const a = normaliseLatinName(current.nameLatin);
      const b = normaliseLatinName(next);
      if (a === b) return invalid('New Latin name is identical to the current one');
      const sameParts = a.split(' ').length === b.split(' ').length;
      const dist = levenshtein(a, b);
      if (!sameParts || dist > MAX_LATIN_NAME_EDITS(a.length)) {
        return court(`Changing "${a}" to "${b}" (${dist} edits) is a change of name, not a spelling correction — requires a court order`);
      }
      changes.nameLatin = b;
      break;
    }
    case CorrectionType.NAME_KH_SPELLING: {
      const next = need('nameKh');
      if (!next) return invalid('changes.nameKh is required');
      const a = normaliseKhmerName(current.nameKh);
      const b = normaliseKhmerName(next);
      if (a === b) return invalid('New Khmer name is identical to the current one');
      if (levenshtein(a, b) > MAX_KHMER_NAME_EDITS) {
        return court(`Changing "${a}" to "${b}" is a change of name, not a spelling correction — requires a court order`);
      }
      changes.nameKh = b;
      break;
    }
    case CorrectionType.SEX:
      if (need('sex') !== 'M' && need('sex') !== 'F') return invalid('changes.sex must be M or F');
      break;
    case CorrectionType.DATE_OF_BIRTH: {
      const next = need('dateOfBirth');
      if (!next || !isIsoDate(next)) return invalid('changes.dateOfBirth must be YYYY-MM-DD');
      if (Math.abs(daysBetween(current.dateOfBirth, next)) > MAX_DOB_SHIFT_DAYS) {
        return court(`Moving the date of birth by more than ${MAX_DOB_SHIFT_DAYS} days requires a court order`);
      }
      break;
    }
    case CorrectionType.LUNAR_DATE_OF_BIRTH:
      break; // recomputed from the Gregorian date
    case CorrectionType.PLACE_OF_BIRTH:
      if (!need('placeOfBirthCode')) return invalid('changes.placeOfBirthCode is required');
      break;
    case CorrectionType.REGISTRATION_ADDRESS:
      if (!need('provinceCode') || !need('districtCode') || !need('communeCode')) {
        return invalid('provinceCode, districtCode and communeCode are all required');
      }
      break;
    case CorrectionType.PARENT_DETAILS: {
      if (!('motherNid' in changes) && !('fatherNid' in changes)) return invalid('changes.motherNid or changes.fatherNid is required');
      for (const [key, old] of [
        ['motherNid', current.motherNid],
        ['fatherNid', current.fatherNid],
      ] as const) {
        if (!(key in changes)) continue;
        const next = changes[key];
        if (!next) return invalid(`${key} cannot be removed administratively`);
        // Adding a missing father is an acknowledgement; replacing a parent is not clerical.
        if (old && levenshtein(old, next) > MAX_NID_DIGIT_EDITS) {
          return court(`Replacing the ${key === 'motherNid' ? 'mother' : 'father'} (not a typo in the NID) requires a court order`);
        }
      }
      break;
    }
    case CorrectionType.DUPLICATE_REGISTRATION:
      if (!need('duplicateOf')) return invalid('changes.duplicateOf (surviving rootRecordId) is required');
      break;
  }
  return { ok: true, type: t, changes };
}
