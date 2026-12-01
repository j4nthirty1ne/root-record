import { CorrectionType, ageInYears, isIsoDate, isKhmerText, isLatinName, levenshtein, normaliseKhmerName, normaliseLatinName } from '@rr/shared';
import { checkRomanisation } from './romanisation';

export type Severity = 'ERROR' | 'WARNING';

export interface ValidationIssue {
  code: string;
  severity: Severity;
  field: string;
  /** Which of the 9 correctable error types this check guards. */
  errorType: CorrectionType;
  message: string;
  details?: unknown;
}

export interface DraftFields {
  nameKh: string;
  nameLatin: string;
  sex: string;
  dateOfBirth: string;
  lunarDateOfBirth: string;
  provinceCode: string;
  districtCode: string;
  communeCode: string;
  placeOfBirthCode: string;
  motherNid: string;
  fatherNid: string | null;
}

export interface AreaRef {
  code: string;
  level: string;
  parentCode: string | null;
}

export interface CitizenRef {
  nid: string;
  dateOfBirth: string;
  sex: string;
}

export interface ValidationContext {
  today: string;
  /** Hospital notification snapshot (null for corrections / non-hospital births). */
  notification: { sex: string; birthDate: string; placeCode: string } | null;
  hospitalCommuneCode: string | null;
  areas: Map<string, AreaRef>;
  mother: CitizenRef | null;
  father: CitizenRef | null;
  /** Other registrations/records with the same mother NID and date of birth. */
  sameMotherSameDob: Array<{ ref: string; nameKh: string; nameLatin: string }>;
  expectedLunar: string;
}

export const PARENT_MIN_AGE = 15;
export const PARENT_MAX_AGE = 60;

const E = (
  code: string,
  field: string,
  errorType: CorrectionType,
  message: string,
  details?: unknown,
  severity: Severity = 'ERROR',
): ValidationIssue => ({ code, severity, field, errorType, message, ...(details === undefined ? {} : { details }) });

/** All validation rules, grouped by the 9 correctable error types. Pure function. */
export function validateDraft(d: DraftFields, ctx: ValidationContext): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const T = CorrectionType;

  // 1 + 2. Names: present, right script, consistent romanisation
  const kh = normaliseKhmerName(d.nameKh ?? '');
  const la = normaliseLatinName(d.nameLatin ?? '');
  if (!kh) issues.push(E('NAME_KH_MISSING', 'nameKh', T.NAME_KH_SPELLING, 'Khmer name is required'));
  else if (!isKhmerText(kh)) issues.push(E('NAME_KH_INVALID_SCRIPT', 'nameKh', T.NAME_KH_SPELLING, 'Khmer name must be written in Khmer script'));
  if (!la) issues.push(E('NAME_LATIN_MISSING', 'nameLatin', T.NAME_LATIN_SPELLING, 'Latin name is required'));
  else if (!isLatinName(la)) issues.push(E('NAME_LATIN_INVALID_SCRIPT', 'nameLatin', T.NAME_LATIN_SPELLING, 'Latin name may only contain A–Z, spaces, hyphen, apostrophe'));
  if (kh && la && isKhmerText(kh) && isLatinName(la)) {
    const r = checkRomanisation(kh, la);
    if (!r.ok) {
      issues.push(
        E('NAME_ROMANISATION_MISMATCH', 'nameLatin', T.NAME_LATIN_SPELLING, `Latin name "${la}" is not a plausible romanisation of "${kh}"`, r.mismatches),
      );
    }
  }

  // 3. Sex
  if (d.sex !== 'M' && d.sex !== 'F') issues.push(E('SEX_INVALID', 'sex', T.SEX, 'Sex must be M or F'));
  else if (ctx.notification && d.sex !== ctx.notification.sex) {
    issues.push(E('SEX_MISMATCH_HOSPITAL', 'sex', T.SEX, `Sex ${d.sex} does not match the hospital birth notification (${ctx.notification.sex})`));
  }

  // 4. Date of birth
  if (!isIsoDate(d.dateOfBirth)) issues.push(E('DOB_INVALID', 'dateOfBirth', T.DATE_OF_BIRTH, 'Date of birth must be YYYY-MM-DD'));
  else {
    if (d.dateOfBirth > ctx.today) issues.push(E('DOB_IN_FUTURE', 'dateOfBirth', T.DATE_OF_BIRTH, 'Date of birth is in the future'));
    if (ctx.notification && d.dateOfBirth !== ctx.notification.birthDate) {
      issues.push(
        E('DOB_MISMATCH_HOSPITAL', 'dateOfBirth', T.DATE_OF_BIRTH, `Date of birth ${d.dateOfBirth} does not match the hospital notification (${ctx.notification.birthDate})`),
      );
    }
  }

  // 5. Lunar date (auto-computed — flags stale values)
  if (d.lunarDateOfBirth !== ctx.expectedLunar) {
    issues.push(E('LUNAR_DATE_MISMATCH', 'lunarDateOfBirth', T.LUNAR_DATE_OF_BIRTH, 'Lunar date does not match the Gregorian date of birth', { expected: ctx.expectedLunar }));
  }

  // 6. Place of birth
  const pob = ctx.areas.get(d.placeOfBirthCode);
  if (!pob || pob.level !== 'COMMUNE') {
    issues.push(E('PLACE_OF_BIRTH_UNKNOWN_CODE', 'placeOfBirthCode', T.PLACE_OF_BIRTH, `Place of birth "${d.placeOfBirthCode}" is not a commune code from the admin-area list`));
  } else if (ctx.hospitalCommuneCode && d.placeOfBirthCode !== ctx.hospitalCommuneCode) {
    issues.push(
      E('PLACE_OF_BIRTH_MISMATCH_HOSPITAL', 'placeOfBirthCode', T.PLACE_OF_BIRTH, `Place of birth ${d.placeOfBirthCode} does not match the hospital location (${ctx.hospitalCommuneCode})`),
    );
  }

  // 7. Registration address: codes from the list, consistent hierarchy
  const prov = ctx.areas.get(d.provinceCode);
  const dist = ctx.areas.get(d.districtCode);
  const comm = ctx.areas.get(d.communeCode);
  if (!prov || prov.level !== 'PROVINCE' || !dist || dist.level !== 'DISTRICT' || !comm || comm.level !== 'COMMUNE') {
    issues.push(E('ADMIN_AREA_UNKNOWN_CODE', 'communeCode', T.REGISTRATION_ADDRESS, 'Province/district/commune must be chosen from the admin-area code list'));
  } else if (dist.parentCode !== prov.code || comm.parentCode !== dist.code) {
    issues.push(E('ADMIN_AREA_HIERARCHY', 'communeCode', T.REGISTRATION_ADDRESS, 'Commune is not in that district, or district is not in that province'));
  }

  // 8. Parents
  if (!ctx.mother) issues.push(E('MOTHER_NID_NOT_FOUND', 'motherNid', T.PARENT_DETAILS, `Mother NID ${d.motherNid} not found in the national ID register`));
  if (d.fatherNid && !ctx.father) issues.push(E('FATHER_NID_NOT_FOUND', 'fatherNid', T.PARENT_DETAILS, `Father NID ${d.fatherNid} not found in the national ID register`));
  if (d.fatherNid && d.fatherNid === d.motherNid) issues.push(E('PARENT_NID_DUPLICATED', 'fatherNid', T.PARENT_DETAILS, 'Mother and father cannot have the same NID'));
  if (isIsoDate(d.dateOfBirth)) {
    for (const [role, p] of [
      ['mother', ctx.mother],
      ['father', ctx.father],
    ] as const) {
      if (!p) continue;
      const age = ageInYears(p.dateOfBirth, d.dateOfBirth);
      if (age < PARENT_MIN_AGE || age > PARENT_MAX_AGE) {
        issues.push(
          E('PARENT_AGE_IMPLAUSIBLE', `${role}Nid`, T.PARENT_DETAILS, `The ${role} would be ${age} at the birth (expected ${PARENT_MIN_AGE}–${PARENT_MAX_AGE}) — please double-check`, { age }, 'WARNING'),
        );
      }
    }
  }

  // 9. Duplicate registration
  for (const other of ctx.sameMotherSameDob) {
    const sameKh = normaliseKhmerName(other.nameKh) === kh;
    const closeLatin = levenshtein(normaliseLatinName(other.nameLatin), la) <= 2;
    if (sameKh || closeLatin) {
      issues.push(
        E('DUPLICATE_SUSPECTED', 'nameLatin', T.DUPLICATE_REGISTRATION, `Possible duplicate of ${other.ref}: same mother, same date of birth, similar name`, { duplicateOf: other.ref }),
      );
    }
  }

  return issues;
}

export const hasErrors = (issues: ValidationIssue[]): boolean => issues.some((i) => i.severity === 'ERROR');
