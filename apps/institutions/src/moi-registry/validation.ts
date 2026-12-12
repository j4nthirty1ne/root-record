import {
  AreaRef,
  CAMBODIA_KH,
  CorrectionType,
  NAME_FIELDS,
  ParentRecord,
  Place,
  ageInYears,
  daysBetween,
  isIsoDate,
  isKhmerText,
  isLatinName,
  levenshtein,
  normaliseKhmerName,
  normaliseLatinName,
  villageChain,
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
  /** Village code of the place of birth (admin-area list). */
  placeOfBirthCode: string;
  /** Residence at birth = registration commune: province → district → commune → village codes. */
  provinceCode: string;
  districtCode: string;
  communeCode: string;
  residenceVillageCode: string;
  mother: ParentRecord;
  father: ParentRecord | null;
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
  notification: { gender: string; birthDate: string } | null;
  areas: Map<string, AreaRef>;
  /** Register entries for the parents' idNumbers (null when not given or not found). */
  mother: CitizenRef | null;
  father: CitizenRef | null;
  /** Other registrations/records with the same mother ID number and date of birth. */
  sameMotherSameDob: Array<{ ref: string; nameKh: string; nameEn: string }>;
  expectedLunar: string | null;
  /** Registration date on the paper certificate being digitised (YYYY-MM-DD); absent for every other draft. */
  paperRegisteredAt?: string | null;
  /** Document type of that paper certificate. */
  paperLegacyType?: LegacyType | null;
  /** Evidence of a birth declared at the commune (no hospital notice, no paper certificate); absent otherwise. */
  declaration?: DeclarationEvidence | null;
  /**
   * The person's own ID card, for a clerk-started draft: entered number + register entry (null when not found).
   * With it a person aged 15+ confirms their own registration, so the parents need no ID number.
   */
  subject?: { nid: string; ref: CitizenRef | null } | null;
}

// ── Rules for registrations started at the commune ───────────────────────────
// Based on the MoI civil registration handbook and 2024 GDI guidance — verify with GDI (TODO(policy)).

/** A birth declared within this many days is on time; later it is a late registration. */
export const DECLARATION_ON_TIME_DAYS = 30;
export const MIN_WITNESS_AGE = 18;
export const WITNESSES_REQUIRED = 2;
/** From this age the person confirms their own registration in the citizen portal (when they hold an ID card). */
export const SELF_CONFIRM_AGE = 15;
/** Paper documents: a birth certificate, or (records before 2025) a birth confirmation certificate. */
export type LegacyType = 'BIRTH_CERTIFICATE' | 'BIRTH_CONFIRMATION';
export const BIRTH_CONFIRMATION_UNTIL = '2025-01-01';
export type DeclarationTier = 'ON_TIME' | 'LATE';
export type WitnessMethod = 'THUMBPRINT' | 'CAMDIGIKEY';

export function declarationTier(dob: string, declaredAt: string): DeclarationTier {
  return daysBetween(dob, declaredAt) <= DECLARATION_ON_TIME_DAYS ? 'ON_TIME' : 'LATE';
}

export interface DeclarationEvidence {
  /** YYYY-MM-DD, the day the clerk took the declaration. */
  declaredAt: string;
  /** Each witness: ID number as entered, its register entry (null when not found), how they confirmed. */
  witnesses: Array<{ nid: string; ref: CitizenRef | null; confirmedBy: WitnessMethod }>;
  villageChief: { name: string; statementDate: string } | null;
  /** Required for a late registration (more than 30 days after the birth). */
  lateReason: string | null;
}

/**
 * Evidence for a declared birth (pure). Within 30 days: a village chief statement or 2 witnesses. Later, at any age:
 * 2 witnesses, a village chief statement and the reason for the late registration. A court is never needed to
 * register late; it is only needed to change an existing record.
 */
export function checkDeclaration(d: DraftFields, ev: DeclarationEvidence): ValidationIssue[] {
  const T = CorrectionType.DATE_OF_BIRTH;
  const issues: ValidationIssue[] = [];
  if (!isIsoDate(d.dob) || !isIsoDate(ev.declaredAt)) return issues; // the date of birth rule reports it
  const tier = declarationTier(d.dob, ev.declaredAt);
  const days = daysBetween(d.dob, ev.declaredAt);
  if (tier === 'LATE') issues.push(E('DECLARATION_LATE', 'declaration', T, `Late registration: declared ${days} days after the birth`, { tier, days }, 'WARNING'));

  const parents = new Set([d.mother?.idNumber, d.father?.idNumber].filter(Boolean));
  const seen = new Set<string>();
  ev.witnesses.forEach((w, i) => {
    const field = `declaration.witnesses.${i}`;
    if (seen.has(w.nid)) issues.push(E('WITNESS_DUPLICATED', field, T, `Witness ${w.nid} is entered twice`));
    seen.add(w.nid);
    if (parents.has(w.nid)) issues.push(E('WITNESS_IS_PARENT', field, T, 'A parent cannot be a witness of their own child’s birth'));
    else if (!w.ref) issues.push(E('WITNESS_NOT_IN_REGISTER', field, T, `Witness ${w.nid} is not in the national ID register`));
    else if (ageInYears(w.ref.dob, ev.declaredAt) < MIN_WITNESS_AGE) issues.push(E('WITNESS_UNDER_18', field, T, `Witness ${w.nid} is under ${MIN_WITNESS_AGE}`));
  });

  const chief = !!ev.villageChief?.name.trim() && isIsoDate(ev.villageChief?.statementDate ?? '');
  if (ev.villageChief && !chief) {
    issues.push(E('VILLAGE_CHIEF_STATEMENT_INVALID', 'declaration.villageChief', T, 'The village chief statement needs the chief’s name and the date of the statement'));
  }
  const enoughWitnesses = ev.witnesses.length >= WITNESSES_REQUIRED;
  if (tier === 'ON_TIME' ? !(chief || enoughWitnesses) : !(chief && enoughWitnesses)) {
    const needs = tier === 'ON_TIME' ? `a village chief statement or ${WITNESSES_REQUIRED} witnesses` : `${WITNESSES_REQUIRED} witnesses and a village chief statement`;
    issues.push(
      E('DECLARATION_EVIDENCE_MISSING', 'declaration', T, `A birth declared ${days} days after it needs ${needs}`, {
        tier,
        witnesses: ev.witnesses.length,
        witnessesRequired: WITNESSES_REQUIRED,
        villageChief: chief,
      }),
    );
  }
  if (tier === 'LATE' && !ev.lateReason?.trim()) {
    issues.push(E('LATE_REASON_MISSING', 'declaration.lateReason', T, 'A late registration needs the reason it was not declared within 30 days'));
  }
  return issues;
}

/** The person's own ID card (clerk-started drafts): in the register, and the same date of birth. */
function checkSubject(d: DraftFields, subject: { nid: string; ref: CitizenRef | null }): ValidationIssue[] {
  const T = CorrectionType.DATE_OF_BIRTH;
  if (!subject.ref) return [E('SUBJECT_ID_NOT_FOUND', 'subjectIdNumber', T, `ID number ${subject.nid} is not in the national ID register`)];
  if (isIsoDate(d.dob) && subject.ref.dob !== d.dob) {
    return [E('SUBJECT_DOB_MISMATCH', 'subjectIdNumber', T, `The ID card of ${subject.nid} gives ${subject.ref.dob} as date of birth, not ${d.dob}`)];
  }
  return [];
}

/**
 * Who confirms a registration in the citizen portal (pure). Under 15: a parent on the record. From 15 the person
 * themself, when they hold an ID card (signing in with CamDigiKey needs one); without a card a parent still confirms.
 */
export function confirmersFor(r: {
  dob: string;
  today: string;
  subjectIdNumber: string | null;
  motherIdNumber: string | null;
  fatherIdNumber: string | null;
}): { role: 'PARENT' | 'SUBJECT'; nids: string[] } {
  if (r.subjectIdNumber && isIsoDate(r.dob) && ageInYears(r.dob, r.today) >= SELF_CONFIRM_AGE) return { role: 'SUBJECT', nids: [r.subjectIdNumber] };
  return { role: 'PARENT', nids: [r.motherIdNumber, r.fatherIdNumber].filter((x): x is string => !!x) };
}

export interface RegisterBookCheck {
  checked: boolean;
  entryNo: string | null;
  note: string | null;
  /** Commune whose clerk did the check. */
  byCommuneCode: string;
}

/** Certificate and entry numbers compare as numbers when they are numbers ("0157" = "157"). */
const sameEntryNo = (a: string, b: string) => {
  const n = (v: string) => (/^\d+$/.test(v.trim()) ? String(Number(v.trim())) : v.trim().toUpperCase());
  return n(a) === n(b);
};

/**
 * Whether a paper certificate is verified (pure): only the issuing commune can check its own register book, and the
 * entry it finds must have the certificate's number. Anything else leaves the draft NEEDS_VERIFICATION.
 */
export function registerBookStatus(
  check: RegisterBookCheck | null,
  certificate: { communeCode: string; certificateNo: string },
): { status: 'VERIFIED' | 'NEEDS_VERIFICATION'; reason: 'NOT_CHECKED' | 'OTHER_COMMUNE' | 'NO_MATCH' | null } {
  if (!check?.checked) return { status: 'NEEDS_VERIFICATION', reason: 'NOT_CHECKED' };
  if (check.byCommuneCode !== certificate.communeCode) return { status: 'NEEDS_VERIFICATION', reason: 'OTHER_COMMUNE' };
  if (!check.entryNo || !sameEntryNo(check.entryNo, certificate.certificateNo)) return { status: 'NEEDS_VERIFICATION', reason: 'NO_MATCH' };
  return { status: 'VERIFIED', reason: null };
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
  areas: ReadonlyMap<string, AreaRef>,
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
  issues.push(...checkParentPlace(role, who, p.placeOfBirth, areas));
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

/**
 * A parent's place of birth. In Cambodia it must be a village → commune → district → province chain from
 * the admin-area list; abroad it has another country, no village code and free-text names.
 */
function checkParentPlace(role: 'mother' | 'father', who: string, pob: Place | null | undefined, areas: ReadonlyMap<string, AreaRef>): ValidationIssue[] {
  const T = CorrectionType.PARENT_DETAILS;
  const field = `${role}.placeOfBirth`;
  const country = pob?.country?.trim() ?? '';
  if (!pob || (!country && !pob.code)) {
    return [E('PARENT_PLACE_OF_BIRTH_MISSING', field, T, `${who}: place of birth is required`, undefined, 'WARNING')];
  }
  if (!country || country === CAMBODIA_KH) {
    if (!villageChain(areas, pob.code)) {
      return [
        E(
          'PARENT_PLACE_OF_BIRTH_INVALID',
          field,
          T,
          `${who}: place of birth in Cambodia must be a village from the admin-area list, with its commune, district and province`,
          { code: pob.code },
        ),
      ];
    }
    return [];
  }
  if (pob.code) {
    return [E('PARENT_PLACE_OF_BIRTH_INVALID', field, T, `${who}: a place of birth abroad (${country}) cannot have a Cambodian village code`, { code: pob.code })];
  }
  if (!pob.province?.trim() && !pob.district?.trim()) {
    return [E('PARENT_PLACE_OF_BIRTH_MISSING', field, T, `${who}: place of birth abroad needs at least a city or region`, undefined, 'WARNING')];
  }
  return [];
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
  // Digitised paper certificate: the birth was registered on paper, so that date can be neither before the birth
  // nor in the future.
  const paperAt = ctx.paperRegisteredAt;
  if (paperAt) {
    if (!isIsoDate(paperAt)) {
      issues.push(E('PAPER_REGISTERED_AT_INVALID', 'paper.registeredAt', T.DATE_OF_BIRTH, 'Registration date on the paper certificate must be YYYY-MM-DD'));
    } else if (paperAt > ctx.today) {
      issues.push(E('PAPER_REGISTERED_IN_FUTURE', 'paper.registeredAt', T.DATE_OF_BIRTH, `Registration date on the paper certificate (${paperAt}) is in the future`));
    } else if (isIsoDate(d.dob) && paperAt < d.dob) {
      issues.push(
        E('PAPER_REGISTERED_BEFORE_BIRTH', 'dob', T.DATE_OF_BIRTH, `The paper certificate was registered on ${paperAt}, before the date of birth ${d.dob}`, { paperRegisteredAt: paperAt }),
      );
    }
    if (ctx.paperLegacyType === 'BIRTH_CONFIRMATION' && isIsoDate(paperAt) && paperAt >= BIRTH_CONFIRMATION_UNTIL) {
      issues.push(
        E(
          'LEGACY_TYPE_UNEXPECTED',
          'paper.legacyType',
          T.DATE_OF_BIRTH,
          `A birth confirmation certificate dated ${paperAt}: these were issued for records before ${BIRTH_CONFIRMATION_UNTIL.slice(0, 4)}, check the document type`,
          undefined,
          'WARNING',
        ),
      );
    }
  }

  // 5. Lunar date (optional; auto-computed — flags stale values)
  if (d.lunarDob !== null && ctx.expectedLunar !== null && d.lunarDob !== ctx.expectedLunar) {
    issues.push(E('LUNAR_DATE_MISMATCH', 'lunarDob', T.LUNAR_DATE_OF_BIRTH, 'Lunar date does not match the Gregorian date of birth', { expected: ctx.expectedLunar }));
  }

  // 6. Place of birth: a village (with its commune, district, province) from the list. MoI handbook: it is the
  //    parents' permanent residence at the time of birth (not the hospital), so a different village is flagged.
  if (!villageChain(ctx.areas, d.placeOfBirthCode)) {
    issues.push(
      E(
        'PLACE_OF_BIRTH_UNKNOWN_CODE',
        'placeOfBirth',
        T.PLACE_OF_BIRTH,
        `Place of birth "${d.placeOfBirthCode}" is not a village from the admin-area list (with its commune, district and province)`,
      ),
    );
  } else if (d.placeOfBirthCode !== d.residenceVillageCode) {
    issues.push(
      E(
        'PLACE_OF_BIRTH_NOT_RESIDENCE',
        'placeOfBirth',
        T.PLACE_OF_BIRTH,
        `Place of birth ${d.placeOfBirthCode} differs from the residence at birth (${d.residenceVillageCode}); the place of birth is the parents' permanent residence`,
        { residenceVillageCode: d.residenceVillageCode },
        'WARNING',
      ),
    );
  }

  // 7. Residence at birth (registration address): a village → commune → district → province chain from the list
  const home = villageChain(ctx.areas, d.residenceVillageCode);
  if (!home) {
    issues.push(
      E('ADMIN_AREA_UNKNOWN_CODE', 'residenceAtBirth', T.REGISTRATION_ADDRESS, 'Residence must be a village from the admin-area list, with its commune, district and province'),
    );
  } else if (home.commune.code !== d.communeCode || home.district.code !== d.districtCode || home.province.code !== d.provinceCode) {
    issues.push(
      E('ADMIN_AREA_HIERARCHY', 'residenceAtBirth', T.REGISTRATION_ADDRESS, 'Village is not in that commune, commune not in that district, or district not in that province', {
        expected: { provinceCode: home.province.code, districtCode: home.district.code, communeCode: home.commune.code },
      }),
    );
  }

  // 8. Parents (and the child's nationality, which follows them)
  if (!d.nationality?.trim()) issues.push(E('NATIONALITY_MISSING', 'nationality', T.PARENT_DETAILS, 'Nationality is required'));
  if (!d.mother) issues.push(E('MOTHER_MISSING', 'mother', T.PARENT_DETAILS, 'The mother is required on a birth record'));
  else issues.push(...checkParent('mother', d.mother, ctx.mother, d.dob, ctx.areas));
  if (d.father) issues.push(...checkParent('father', d.father, ctx.father, d.dob, ctx.areas));
  if (d.mother?.idNumber && d.father?.idNumber && d.mother.idNumber === d.father.idNumber) {
    issues.push(E('PARENT_ID_DUPLICATED', 'father.idNumber', T.PARENT_DETAILS, 'Mother and father cannot have the same ID number'));
  }
  // A person who confirms their own registration (15+, with an ID card) does not need a parent's ID number.
  const selfConfirms = !!ctx.subject?.ref && isIsoDate(d.dob) && ageInYears(d.dob, ctx.today) >= SELF_CONFIRM_AGE;
  if (ctx.subject) issues.push(...checkSubject(d, ctx.subject));
  if (!d.mother?.idNumber && !d.father?.idNumber && !selfConfirms) {
    issues.push(E('PARENT_ID_MISSING', 'mother.idNumber', T.PARENT_DETAILS, 'At least one parent needs a national ID number to confirm the registration in the citizen portal (or, from 15, the person’s own ID card)'));
  }

  // Birth declared at the commune: the evidence its lateness requires.
  if (ctx.declaration) issues.push(...checkDeclaration(d, ctx.declaration));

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
