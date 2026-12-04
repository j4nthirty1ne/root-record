import {
  CorrectionType,
  NAME_FIELDS,
  ParentRecord,
  ageInYears,
  isIsoDate,
  isKhmerText,
  isLatinName,
  levenshtein,
  normaliseKhmerName,
  normaliseLatinName,
} from '@rr/shared';
import { checkRomanisation } from './romanisation';

export type Severity = 'ERROR' | 'WARNING';

export interface ValidationIssue {
  code: string;
  severity: Severity;
  /** Field path, e.g. `firstNameEn` or `mother.dob`. */
  field: string;
  /** Which of the 9 correctable error types this check guards. */
  errorType: CorrectionType;
  message: string;
  details?: unknown;
}

/** The birth record as MOI stores and edits it (place codes are resolved to names for release). */
export interface DraftFields {
  lastNameKh: string;
  firstNameKh: string;
  lastNameEn: string;
  firstNameEn: string;
  gender: string;
  dob: string;
  lunarDob: string | null;
  nationality: string;
  /** Commune code of the place of birth (admin-area list) + village text. */
  placeOfBirthCode: string;
  pobVillage: string;
  /** Residence at birth = registration commune. */
  provinceCode: string;
  districtCode: string;
  communeCode: string;
  residenceVillage: string;
  mother: ParentRecord;
  father: ParentRecord | null;
}

export interface AreaRef {
  code: string;
  level: string;
  parentCode: string | null;
}

/** National ID register entry for a parent (to cross-check what is on the record). */
export interface CitizenRef {
  nid: string;
  lastNameKh: string;
  firstNameKh: string;
  lastNameEn: string;
  firstNameEn: string;
  dob: string;
  gender: string;
}

export interface ValidationContext {
  today: string;
  /** Hospital notification snapshot (null for corrections / non-hospital births). */
  notification: { gender: string; birthDate: string; placeCode: string } | null;
  hospitalCommuneCode: string | null;
  areas: Map<string, AreaRef>;
  /** Register entries for the parents' idNumbers (null when not given or not found). */
  mother: CitizenRef | null;
  father: CitizenRef | null;
  /** Other registrations/records with the same mother ID number and date of birth. */
  sameMotherSameDob: Array<{ ref: string; nameKh: string; nameEn: string }>;
  expectedLunar: string | null;
}

/** Plausible parent age at the birth: outside → WARNING; below the hard minimum → ERROR. */
export const PARENT_MIN_AGE = 15;
export const PARENT_MAX_AGE = 60;
export const PARENT_HARD_MIN_AGE = 10;

const E = (
  code: string,
  field: string,
  errorType: CorrectionType,
  message: string,
  details?: unknown,
  severity: Severity = 'ERROR',
): ValidationIssue => ({ code, severity, field, errorType, message, ...(details === undefined ? {} : { details }) });

const ID_NUMBER = /^\d{9}$/;

/**
 * Names of one person: all four parts present, right script, Latin a plausible romanisation of the
 * Khmer (family name and given name checked separately). `prefix` is '' for the child or 'mother.'.
 */
function checkNames(
  p: Pick<DraftFields, (typeof NAME_FIELDS)[number]>,
  prefix: string,
  errorTypes: { kh: CorrectionType; en: CorrectionType },
  who: string,
  romanisationSeverity: Severity,
): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const codePrefix = prefix ? 'PARENT_' : '';
  for (const part of ['lastName', 'firstName'] as const) {
    const label = part === 'lastName' ? 'family name' : 'given name';
    const kh = normaliseKhmerName(p[`${part}Kh`] ?? '');
    const en = normaliseLatinName(p[`${part}En`] ?? '');
    if (!kh) issues.push(E(`${codePrefix}NAME_KH_MISSING`, `${prefix}${part}Kh`, errorTypes.kh, `${who}: Khmer ${label} is required`));
    else if (!isKhmerText(kh)) issues.push(E(`${codePrefix}NAME_KH_INVALID_SCRIPT`, `${prefix}${part}Kh`, errorTypes.kh, `${who}: Khmer ${label} must be in Khmer script`));
    if (!en) issues.push(E(`${codePrefix}NAME_LATIN_MISSING`, `${prefix}${part}En`, errorTypes.en, `${who}: Latin ${label} is required`));
    else if (!isLatinName(en)) {
      issues.push(E(`${codePrefix}NAME_LATIN_INVALID_SCRIPT`, `${prefix}${part}En`, errorTypes.en, `${who}: Latin ${label} may only contain A–Z, spaces, hyphen, apostrophe`));
    }
    if (kh && en && isKhmerText(kh) && isLatinName(en)) {
      const r = checkRomanisation(kh, en);
      if (!r.ok) {
        issues.push(
          E(
            `${codePrefix}NAME_ROMANISATION_MISMATCH`,
            `${prefix}${part}En`,
            errorTypes.en,
            `${who}: Latin ${label} "${en}" is not a plausible romanisation of "${kh}"`,
            r.mismatches,
            romanisationSeverity,
          ),
        );
      }
    }
  }
  return issues;
}

/** Parent checks: names per parent, nationality, date of birth and age at the birth, ID number vs register. */
function checkParent(
  role: 'mother' | 'father',
  p: ParentRecord,
  reg: CitizenRef | null,
  childDob: string,
): ValidationIssue[] {
  const T = CorrectionType.PARENT_DETAILS;
  const who = role === 'mother' ? 'Mother' : 'Father';
  const issues = checkNames(p, `${role}.`, { kh: T, en: T }, who, 'WARNING');
  if (!p.nationality?.trim()) issues.push(E('PARENT_NATIONALITY_MISSING', `${role}.nationality`, T, `${who}: nationality is required`));
  if (!isIsoDate(p.dob)) {
    issues.push(E('PARENT_DOB_INVALID', `${role}.dob`, T, `${who}: date of birth must be YYYY-MM-DD`));
  } else if (isIsoDate(childDob)) {
    const age = ageInYears(p.dob, childDob);
    if (age < PARENT_HARD_MIN_AGE) {
      issues.push(E('PARENT_AGE_IMPOSSIBLE', `${role}.dob`, T, `${who} would be ${age} at the birth — check the date of birth`, { age }));
    } else if (age < PARENT_MIN_AGE || age > PARENT_MAX_AGE) {
      issues.push(
        E('PARENT_AGE_IMPLAUSIBLE', `${role}.dob`, T, `${who} would be ${age} at the birth (expected ${PARENT_MIN_AGE}–${PARENT_MAX_AGE}) — please double-check`, { age }, 'WARNING'),
      );
    }
  }
  const pob = p.placeOfBirth;
  if (!pob || !pob.province?.trim() || !pob.country?.trim()) {
    issues.push(E('PARENT_PLACE_OF_BIRTH_MISSING', `${role}.placeOfBirth`, T, `${who}: place of birth (at least province and country) is required`, undefined, 'WARNING'));
  }
  if (p.idNumber) {
    if (!ID_NUMBER.test(p.idNumber)) {
      issues.push(E('PARENT_ID_INVALID', `${role}.idNumber`, T, `${who}: ID number must be 9 digits`));
    } else if (!reg) {
      issues.push(E(`${role.toUpperCase()}_ID_NOT_FOUND`, `${role}.idNumber`, T, `${who}: ID number ${p.idNumber} not found in the national ID register`));
    } else {
      const differs = [...NAME_FIELDS, 'dob' as const].filter((f) =>
        f === 'dob' ? reg.dob !== p.dob : (f.endsWith('Kh') ? normaliseKhmerName(reg[f]) !== normaliseKhmerName(p[f]) : normaliseLatinName(reg[f]) !== normaliseLatinName(p[f])),
      );
      if (differs.length) {
        issues.push(
          E('PARENT_DETAILS_MISMATCH_REGISTER', `${role}.${differs[0]}`, T, `${who}: ${differs.join(', ')} differ from the national ID register`, { fields: differs }, 'WARNING'),
        );
      }
      const expectedGender = role === 'mother' ? 'F' : 'M';
      if (reg.gender !== expectedGender) {
        issues.push(E('PARENT_GENDER_MISMATCH', `${role}.idNumber`, T, `${who}: the ID number belongs to a person of gender ${reg.gender}`, undefined, 'WARNING'));
      }
    }
  }
  return issues;
}

/** All validation rules, grouped by the 9 correctable error types. Pure function. */
export function validateDraft(d: DraftFields, ctx: ValidationContext): ValidationIssue[] {
  const T = CorrectionType;
  // 1 + 2. Child names: four parts, right script, consistent romanisation
  const issues = checkNames(d, '', { kh: T.NAME_KH_SPELLING, en: T.NAME_LATIN_SPELLING }, 'Child', 'ERROR');

  // 3. Gender
  if (d.gender !== 'M' && d.gender !== 'F') issues.push(E('GENDER_INVALID', 'gender', T.GENDER, 'Gender must be M or F'));
  else if (ctx.notification && d.gender !== ctx.notification.gender) {
    issues.push(E('GENDER_MISMATCH_HOSPITAL', 'gender', T.GENDER, `Gender ${d.gender} does not match the hospital birth notification (${ctx.notification.gender})`));
  }

  // 4. Date of birth
  if (!isIsoDate(d.dob)) issues.push(E('DOB_INVALID', 'dob', T.DATE_OF_BIRTH, 'Date of birth must be YYYY-MM-DD'));
  else {
    if (d.dob > ctx.today) issues.push(E('DOB_IN_FUTURE', 'dob', T.DATE_OF_BIRTH, 'Date of birth is in the future'));
    if (ctx.notification && d.dob !== ctx.notification.birthDate) {
      issues.push(E('DOB_MISMATCH_HOSPITAL', 'dob', T.DATE_OF_BIRTH, `Date of birth ${d.dob} does not match the hospital notification (${ctx.notification.birthDate})`));
    }
  }

  // 5. Lunar date (optional; auto-computed — flags stale values)
  if (d.lunarDob !== null && ctx.expectedLunar !== null && d.lunarDob !== ctx.expectedLunar) {
    issues.push(E('LUNAR_DATE_MISMATCH', 'lunarDob', T.LUNAR_DATE_OF_BIRTH, 'Lunar date does not match the Gregorian date of birth', { expected: ctx.expectedLunar }));
  }

  // 6. Place of birth
  const pob = ctx.areas.get(d.placeOfBirthCode);
  if (!pob || pob.level !== 'COMMUNE') {
    issues.push(E('PLACE_OF_BIRTH_UNKNOWN_CODE', 'placeOfBirth', T.PLACE_OF_BIRTH, `Place of birth "${d.placeOfBirthCode}" is not a commune code from the admin-area list`));
  } else if (ctx.hospitalCommuneCode && d.placeOfBirthCode !== ctx.hospitalCommuneCode) {
    issues.push(
      E('PLACE_OF_BIRTH_MISMATCH_HOSPITAL', 'placeOfBirth', T.PLACE_OF_BIRTH, `Place of birth ${d.placeOfBirthCode} does not match the hospital location (${ctx.hospitalCommuneCode})`),
    );
  }

  // 7. Residence at birth (registration address): codes from the list, consistent hierarchy
  const prov = ctx.areas.get(d.provinceCode);
  const dist = ctx.areas.get(d.districtCode);
  const comm = ctx.areas.get(d.communeCode);
  if (!prov || prov.level !== 'PROVINCE' || !dist || dist.level !== 'DISTRICT' || !comm || comm.level !== 'COMMUNE') {
    issues.push(E('ADMIN_AREA_UNKNOWN_CODE', 'residenceAtBirth', T.REGISTRATION_ADDRESS, 'Province/district/commune must be chosen from the admin-area code list'));
  } else if (dist.parentCode !== prov.code || comm.parentCode !== dist.code) {
    issues.push(E('ADMIN_AREA_HIERARCHY', 'residenceAtBirth', T.REGISTRATION_ADDRESS, 'Commune is not in that district, or district is not in that province'));
  }

  // 8. Parents (and the child's nationality, which follows them)
  if (!d.nationality?.trim()) issues.push(E('NATIONALITY_MISSING', 'nationality', T.PARENT_DETAILS, 'Nationality is required'));
  if (!d.mother) issues.push(E('MOTHER_MISSING', 'mother', T.PARENT_DETAILS, 'The mother is required on a birth record'));
  else issues.push(...checkParent('mother', d.mother, ctx.mother, d.dob));
  if (d.father) issues.push(...checkParent('father', d.father, ctx.father, d.dob));
  if (d.mother?.idNumber && d.father?.idNumber && d.mother.idNumber === d.father.idNumber) {
    issues.push(E('PARENT_ID_DUPLICATED', 'father.idNumber', T.PARENT_DETAILS, 'Mother and father cannot have the same ID number'));
  }
  if (!d.mother?.idNumber && !d.father?.idNumber) {
    issues.push(E('PARENT_ID_MISSING', 'mother.idNumber', T.PARENT_DETAILS, 'At least one parent needs a national ID number to confirm the registration in CamDigiKey'));
  }

  // 9. Duplicate registration
  const kh = normaliseKhmerName(`${d.lastNameKh} ${d.firstNameKh}`);
  const en = normaliseLatinName(`${d.lastNameEn} ${d.firstNameEn}`);
  for (const other of ctx.sameMotherSameDob) {
    const sameKh = normaliseKhmerName(other.nameKh) === kh;
    const closeLatin = levenshtein(normaliseLatinName(other.nameEn), en) <= 2;
    if (sameKh || closeLatin) {
      issues.push(
        E('DUPLICATE_SUSPECTED', 'firstNameEn', T.DUPLICATE_REGISTRATION, `Possible duplicate of ${other.ref}: same mother, same date of birth, similar name`, { duplicateOf: other.ref }),
      );
    }
  }

  return issues;
}

export const hasErrors = (issues: ValidationIssue[]): boolean => issues.some((i) => i.severity === 'ERROR');
