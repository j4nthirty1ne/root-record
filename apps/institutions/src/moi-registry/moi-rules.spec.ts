import { AreaRef, CorrectionType, ParentRecord, villageChain } from '@rr/shared';
import { assessCorrection } from './corrections';
import { computeLunarDate } from './lunar';
import { placesFromNotification } from './places';
import { certificateStatus, QrPayload } from './qr';
import { checkRomanisation } from './romanisation';
import { DeclarationEvidence, DraftFields, ValidationContext, confirmersFor, declarationTier, registerBookStatus, validateDraft } from './validation';

/** Synthetic codes (the real list is loaded from data/admin by the seed). */
const areas = new Map<string, AreaRef>(
  (
    [
      ['12', 'PROVINCE', null],
      ['1201', 'KHAN', '12'],
      ['120101', 'SANGKAT', '1201'],
      ['12010101', 'VILLAGE', '120101'],
      ['1202', 'KHAN', '12'],
      ['120202', 'SANGKAT', '1202'],
      ['12020203', 'VILLAGE', '120202'],
      ['08', 'PROVINCE', null],
      ['0811', 'DISTRICT', '08'],
      ['081101', 'COMMUNE', '0811'],
      ['08110101', 'VILLAGE', '081101'],
      ['99999999', 'VILLAGE', '999999'],
    ] as const
  ).map(([code, type, parentCode]) => [code, { code, type, parentCode }]),
);

const pob = { code: '08110101', village: 'ភូមិ១', commune: 'ឃុំ១', district: 'ស្រុក១', province: 'ខេត្តកណ្ដាល', country: 'កម្ពុជា' };
const mother: ParentRecord = {
  lastNameKh: 'សុខ',
  firstNameKh: 'ចន្ទនារី',
  lastNameEn: 'SOK',
  firstNameEn: 'CHANNARY',
  nationality: 'KHM',
  dob: '1995-03-12',
  placeOfBirth: pob,
  idNumber: '100000001',
};
const father: ParentRecord = {
  lastNameKh: 'កែវ',
  firstNameKh: 'ដារា',
  lastNameEn: 'KEO',
  firstNameEn: 'DARA',
  nationality: 'KHM',
  dob: '1993-07-08',
  placeOfBirth: pob,
  idNumber: '100000002',
};
const ref = (p: ParentRecord, gender: string) => ({
  nid: p.idNumber!,
  lastNameKh: p.lastNameKh,
  firstNameKh: p.firstNameKh,
  lastNameEn: p.lastNameEn,
  firstNameEn: p.firstNameEn,
  dob: p.dob,
  gender,
});

const base: DraftFields = {
  lastNameKh: 'កែវ',
  firstNameKh: 'សុវណ្ណ',
  lastNameEn: 'KEO',
  firstNameEn: 'SOVANN',
  gender: 'M',
  dob: '2026-11-25',
  lunarDob: computeLunarDate('2026-11-25'),
  nationality: 'KHM',
  // Place of birth = residence at birth (MoI handbook); the hospital (village 12020203) is not on the record.
  placeOfBirthCode: '12010101',
  provinceCode: '12',
  districtCode: '1201',
  communeCode: '120101',
  residenceVillageCode: '12010101',
  mother,
  father,
};

const ctx: ValidationContext = {
  today: '2026-11-25',
  notification: { gender: 'M', birthDate: '2026-11-25' },
  areas,
  mother: ref(mother, 'F'),
  father: ref(father, 'M'),
  sameMotherSameDob: [],
  expectedLunar: computeLunarDate('2026-11-25'),
};

const run = (d: Partial<DraftFields>, c: Partial<ValidationContext> = {}) => validateDraft({ ...base, ...d }, { ...ctx, ...c });
const codes = (d: Partial<DraftFields>, c: Partial<ValidationContext> = {}) => run(d, c).map((i) => i.code);

describe('MOI validation (9 error types)', () => {
  it('scenario A: clean draft has no issues', () => {
    expect(codes({})).toEqual([]);
  });

  it('scenario B: romanisation + gender mismatch', () => {
    const issues = run({ lastNameKh: 'ចាន់', firstNameKh: 'សុភា', lastNameEn: 'KHAN', firstNameEn: 'SOPHEA' });
    expect(issues).toEqual([expect.objectContaining({ code: 'NAME_ROMANISATION_MISMATCH', field: 'lastNameEn', severity: 'ERROR' })]);
    expect(codes({ gender: 'F' })).toContain('GENDER_MISMATCH_HOSPITAL');
    expect(codes({ gender: 'X' })).toContain('GENDER_INVALID');
  });

  it('child names: each part is required and in the right script', () => {
    expect(codes({ firstNameKh: '' })).toContain('NAME_KH_MISSING');
    expect(codes({ lastNameKh: 'KEO' })).toContain('NAME_KH_INVALID_SCRIPT');
    expect(codes({ firstNameEn: 'សុវណ្ណ' })).toContain('NAME_LATIN_INVALID_SCRIPT');
  });

  it('dates: future and hospital mismatch', () => {
    const c = codes({ dob: '2026-12-01', lunarDob: computeLunarDate('2026-12-01') }, { expectedLunar: computeLunarDate('2026-12-01') });
    expect(c).toEqual(expect.arrayContaining(['DOB_IN_FUTURE', 'DOB_MISMATCH_HOSPITAL']));
  });

  it('digitised paper certificate: registered on or after the birth, and not in the future', () => {
    const older = { dob: '2019-05-12', lunarDob: computeLunarDate('2019-05-12') };
    const paper = (paperRegisteredAt: string) => codes(older, { notification: null, expectedLunar: computeLunarDate('2019-05-12'), paperRegisteredAt });
    expect(paper('2019-05-20')).toEqual([]);
    expect(paper('2019-05-12')).toEqual([]);
    expect(paper('2019-05-11')).toEqual(['PAPER_REGISTERED_BEFORE_BIRTH']);
    expect(paper('2026-11-26')).toEqual(['PAPER_REGISTERED_IN_FUTURE']);
    expect(paper('20/05/2019')).toEqual(['PAPER_REGISTERED_AT_INVALID']);
    // A hospital draft has no paper date: no paper rule applies.
    expect(codes({})).toEqual([]);
  });

  it('declared birth: on time up to 30 days, late after (at any age)', () => {
    expect(declarationTier('2026-01-01', '2026-01-31')).toBe('ON_TIME'); // day 30
    expect(declarationTier('2026-01-01', '2026-02-01')).toBe('LATE'); // day 31
    expect(declarationTier('2020-01-01', '2026-01-01')).toBe('LATE'); // years later: still LATE, no third tier
  });

  it('declared birth: evidence by lateness; over a year needs no court decision', () => {
    const witness = (nid: string, dob = '1980-01-01', confirmedBy: 'THUMBPRINT' | 'CAMDIGIKEY' = 'THUMBPRINT') => ({
      nid,
      confirmedBy,
      ref: { nid, lastNameKh: 'ចាន់', firstNameKh: 'ដារា', lastNameEn: 'CHAN', firstNameEn: 'DARA', dob, gender: 'M' },
    });
    const W = [witness('100000005'), witness('100000006', '1985-02-02', 'CAMDIGIKEY')];
    const chief = { name: 'សុខ ពិសិដ្ឋ', statementDate: '2026-11-20' };
    const reason = 'Born at home; the family lived far from the commune office';
    const declared = (dob: string, ev: Partial<DeclarationEvidence>) =>
      codes(
        { dob, lunarDob: computeLunarDate(dob) },
        {
          notification: null,
          expectedLunar: computeLunarDate(dob),
          declaration: { declaredAt: '2026-11-25', witnesses: [], villageChief: null, lateReason: null, ...ev },
        },
      ).filter((c) => !c.startsWith('PARENT_AGE')); // the older dates move the parents' ages, not under test here
    // Within 30 days: the village chief statement, or 2 witnesses.
    expect(declared('2026-11-20', { villageChief: chief })).toEqual([]);
    expect(declared('2026-11-20', { witnesses: W })).toEqual([]);
    expect(declared('2026-11-20', { witnesses: [W[0]!] })).toEqual(['DECLARATION_EVIDENCE_MISSING']);
    // 31 days to a year: 2 witnesses AND the chief AND a reason.
    expect(declared('2026-06-01', { witnesses: W, villageChief: chief, lateReason: reason })).toEqual(['DECLARATION_LATE']);
    expect(declared('2026-06-01', { witnesses: W, lateReason: reason })).toEqual(['DECLARATION_LATE', 'DECLARATION_EVIDENCE_MISSING']);
    expect(declared('2026-06-01', { witnesses: W, villageChief: chief })).toEqual(['DECLARATION_LATE', 'LATE_REASON_MISSING']);
    expect(declared('2026-06-01', { witnesses: W, villageChief: chief, lateReason: '  ' })).toEqual(['DECLARATION_LATE', 'LATE_REASON_MISSING']);
    // Over a year: the same three things, and NO court decision (a court only changes an existing record).
    expect(declared('2019-04-10', { witnesses: W, villageChief: chief, lateReason: reason })).toEqual(['DECLARATION_LATE']);
    expect(declared('2019-04-10', { villageChief: chief, lateReason: reason })).toEqual(['DECLARATION_LATE', 'DECLARATION_EVIDENCE_MISSING']);
    // Witnesses: in the register, adult, not a parent, not twice.
    const one = (w: DeclarationEvidence['witnesses'][number]) => declared('2026-11-20', { witnesses: [w, W[1]!] });
    expect(one({ nid: '100000009', confirmedBy: 'THUMBPRINT', ref: null })).toContain('WITNESS_NOT_IN_REGISTER');
    expect(one(witness('100000005', '2010-01-01'))).toContain('WITNESS_UNDER_18');
    expect(one(witness(mother.idNumber!))).toContain('WITNESS_IS_PARENT');
    expect(one(W[1]!)).toContain('WITNESS_DUPLICATED');
    expect(declared('2026-11-20', { villageChief: { name: ' ', statementDate: '2026-11-20' } })).toEqual(
      expect.arrayContaining(['VILLAGE_CHIEF_STATEMENT_INVALID', 'DECLARATION_EVIDENCE_MISSING']),
    );
  });

  it('paper certificate: a birth confirmation certificate is expected before 2025 (legacyType)', () => {
    const older = { dob: '2019-05-12', lunarDob: computeLunarDate('2019-05-12') };
    const paper = (paperLegacyType: 'BIRTH_CERTIFICATE' | 'BIRTH_CONFIRMATION', paperRegisteredAt: string) =>
      codes(older, { notification: null, expectedLunar: computeLunarDate('2019-05-12'), paperRegisteredAt, paperLegacyType });
    expect(paper('BIRTH_CONFIRMATION', '2019-05-20')).toEqual([]);
    expect(paper('BIRTH_CERTIFICATE', '2019-05-20')).toEqual([]);
    expect(paper('BIRTH_CONFIRMATION', '2025-03-01')).toEqual(['LEGACY_TYPE_UNEXPECTED']); // a warning only
    expect(run(older, { notification: null, expectedLunar: computeLunarDate('2019-05-12'), paperRegisteredAt: '2025-03-01', paperLegacyType: 'BIRTH_CONFIRMATION' })[0]).toMatchObject({
      severity: 'WARNING',
    });
  });

  it('paper certificate: only a matching check by the issuing commune verifies it', () => {
    const cert = { communeCode: '120101', certificateNo: '0157' };
    const check = (c: Partial<Parameters<typeof registerBookStatus>[0] & object>) =>
      registerBookStatus({ checked: true, entryNo: '0157', note: null, byCommuneCode: '120101', ...c }, cert);
    expect(registerBookStatus(null, cert)).toEqual({ status: 'NEEDS_VERIFICATION', reason: 'NOT_CHECKED' });
    expect(check({ checked: false })).toEqual({ status: 'NEEDS_VERIFICATION', reason: 'NOT_CHECKED' });
    expect(check({ byCommuneCode: '120202' })).toEqual({ status: 'NEEDS_VERIFICATION', reason: 'OTHER_COMMUNE' });
    expect(check({ entryNo: '0158' })).toEqual({ status: 'NEEDS_VERIFICATION', reason: 'NO_MATCH' });
    expect(check({ entryNo: null })).toEqual({ status: 'NEEDS_VERIFICATION', reason: 'NO_MATCH' });
    expect(check({})).toEqual({ status: 'VERIFIED', reason: null });
    expect(check({ entryNo: '157' })).toEqual({ status: 'VERIFIED', reason: null }); // "0157" = "157"
  });

  it('who confirms: a parent under 15; from 15 the person with an ID card; without a card still a parent', () => {
    const r = { today: '2026-11-25', motherIdNumber: '100000001', fatherIdNumber: '100000002' };
    expect(confirmersFor({ ...r, dob: '2019-05-12', subjectIdNumber: null })).toEqual({ role: 'PARENT', nids: ['100000001', '100000002'] });
    expect(confirmersFor({ ...r, dob: '2019-05-12', subjectIdNumber: '100000010' })).toEqual({ role: 'PARENT', nids: ['100000001', '100000002'] });
    expect(confirmersFor({ ...r, dob: '2011-11-25', subjectIdNumber: '100000010' })).toEqual({ role: 'SUBJECT', nids: ['100000010'] }); // 15 today
    expect(confirmersFor({ ...r, dob: '2011-11-26', subjectIdNumber: '100000010' })).toEqual({ role: 'PARENT', nids: ['100000001', '100000002'] }); // 15 tomorrow
    expect(confirmersFor({ ...r, dob: '1990-01-01', subjectIdNumber: null })).toEqual({ role: 'PARENT', nids: ['100000001', '100000002'] });
  });

  it('the person’s own ID card: in the register with the same date of birth; then no parent ID is needed', () => {
    const adult = { dob: '1996-04-02', lunarDob: computeLunarDate('1996-04-02') };
    const ownCard = { nid: '100000010', lastNameKh: 'ស៊ុន', firstNameKh: 'ដារ៉ា', lastNameEn: 'SUN', firstNameEn: 'DARA', dob: '1996-04-02', gender: 'M' };
    const noParentIds = { mother: { ...mother, idNumber: null }, father: null };
    const c = (subject: ValidationContext['subject']) =>
      codes({ ...adult, ...noParentIds }, { notification: null, expectedLunar: computeLunarDate('1996-04-02'), mother: null, father: null, subject }).filter(
        (x) => !x.startsWith('PARENT_AGE'),
      );
    expect(c({ nid: '100000010', ref: ownCard })).toEqual([]);
    expect(c(null)).toContain('PARENT_ID_MISSING');
    expect(c({ nid: '100000099', ref: null })).toEqual(expect.arrayContaining(['SUBJECT_ID_NOT_FOUND', 'PARENT_ID_MISSING']));
    expect(c({ nid: '100000010', ref: { ...ownCard, dob: '1996-04-03' } })).toContain('SUBJECT_DOB_MISMATCH');
  });

  it('stale lunar date is flagged', () => {
    expect(codes({ lunarDob: 'wrong' })).toContain('LUNAR_DATE_MISMATCH');
  });

  it('residence at birth: a village → commune → district → province chain from the list', () => {
    expect(codes({ residenceVillageCode: '12345678' })).toContain('ADMIN_AREA_UNKNOWN_CODE');
    expect(codes({ residenceVillageCode: '120101' })).toContain('ADMIN_AREA_UNKNOWN_CODE'); // a commune, not a village
    expect(codes({ residenceVillageCode: '99999999' })).toContain('ADMIN_AREA_UNKNOWN_CODE'); // village whose commune is missing
    expect(run({ communeCode: '120202' })).toEqual([expect.objectContaining({ code: 'ADMIN_AREA_HIERARCHY', field: 'residenceAtBirth' })]);
    expect(codes({ provinceCode: '08' })).toEqual(['ADMIN_AREA_HIERARCHY']);
  });

  it('place of birth: a village from the list, and the residence at birth (not the hospital)', () => {
    expect(codes({ placeOfBirthCode: '120202' })).toContain('PLACE_OF_BIRTH_UNKNOWN_CODE');
    // The hospital's village (12020203, on the notification) as place of birth is flagged: it is not the residence.
    expect(run({ placeOfBirthCode: '12020203' })).toEqual([
      expect.objectContaining({ code: 'PLACE_OF_BIRTH_NOT_RESIDENCE', field: 'placeOfBirth', severity: 'WARNING', errorType: CorrectionType.PLACE_OF_BIRTH }),
    ]);
    expect(codes({ placeOfBirthCode: '12010101' }, { notification: null })).toEqual([]);
  });

  it('nationality is required for the child and each parent', () => {
    expect(codes({ nationality: '' })).toContain('NATIONALITY_MISSING');
    expect(run({ father: { ...father, nationality: ' ' } })).toEqual([expect.objectContaining({ code: 'PARENT_NATIONALITY_MISSING', field: 'father.nationality' })]);
  });

  it('duplicate detection: same mother + DOB + similar name', () => {
    expect(codes({}, { sameMotherSameDob: [{ ref: '1760895687', nameKh: 'x', nameEn: 'KEO SOVAN' }] })).toContain('DUPLICATE_SUSPECTED');
    expect(codes({}, { sameMotherSameDob: [{ ref: 'twin', nameKh: 'កែវ សុភា', nameEn: 'KEO SOPHEA' }] })).toEqual([]);
  });
});

describe('MOI validation: parents', () => {
  it('parent age at the birth: 15–60 is fine, outside is a warning, under 10 is an error', () => {
    const young = { ...mother, dob: '2013-01-01' }; // 13 at the birth
    expect(run({ mother: young }, { mother: ref(young, 'F') })).toEqual([
      expect.objectContaining({ code: 'PARENT_AGE_IMPLAUSIBLE', field: 'mother.dob', severity: 'WARNING', details: { age: 13 } }),
    ]);
    const old = { ...father, dob: '1960-01-01' }; // 66 at the birth
    expect(run({ father: old }, { father: ref(old, 'M') })).toEqual([expect.objectContaining({ code: 'PARENT_AGE_IMPLAUSIBLE', field: 'father.dob', severity: 'WARNING' })]);
    const child = { ...mother, dob: '2020-01-01' };
    expect(run({ mother: child }, { mother: ref(child, 'F') })).toEqual([expect.objectContaining({ code: 'PARENT_AGE_IMPOSSIBLE', severity: 'ERROR' })]);
    expect(codes({ mother: { ...mother, dob: '12/03/1995' } })).toContain('PARENT_DOB_INVALID');
  });

  it('parent names are checked per parent, in Khmer and Latin', () => {
    expect(run({ mother: { ...mother, firstNameKh: '' } })).toEqual(
      expect.arrayContaining([expect.objectContaining({ code: 'PARENT_NAME_KH_MISSING', field: 'mother.firstNameKh', severity: 'ERROR' })]),
    );
    expect(run({ father: { ...father, lastNameEn: 'K3O' } })).toEqual(
      expect.arrayContaining([expect.objectContaining({ code: 'PARENT_NAME_LATIN_INVALID_SCRIPT', field: 'father.lastNameEn' })]),
    );
    // A romanisation that does not fit is only a warning for parents (the register spelling wins)
    const odd = { ...father, firstNameEn: 'SOPHEAP' };
    expect(run({ father: odd }, { father: ref(odd, 'M') })).toEqual([
      expect.objectContaining({ code: 'PARENT_NAME_ROMANISATION_MISMATCH', field: 'father.firstNameEn', severity: 'WARNING' }),
    ]);
  });

  it('parent details are cross-checked with the national ID register', () => {
    expect(run({ mother: { ...mother, firstNameEn: 'CHANNARI' } })).toEqual([
      expect.objectContaining({ code: 'PARENT_DETAILS_MISMATCH_REGISTER', field: 'mother.firstNameEn', severity: 'WARNING' }),
    ]);
    expect(codes({}, { mother: null })).toContain('MOTHER_ID_NOT_FOUND');
    expect(codes({ father: { ...father, idNumber: '12' } })).toContain('PARENT_ID_INVALID');
    expect(codes({}, { father: ref(father, 'F') })).toContain('PARENT_GENDER_MISMATCH');
    expect(codes({ father: { ...father, idNumber: mother.idNumber } }, { father: ref(mother, 'F') })).toContain('PARENT_ID_DUPLICATED');
  });

  it('father is optional, but one parent needs an ID number', () => {
    expect(codes({ father: null })).toEqual([]);
    expect(codes({ father: null, mother: { ...mother, idNumber: null } }, { mother: null })).toContain('PARENT_ID_MISSING');
  });

  it('parent place of birth: a village chain in Cambodia, free text abroad', () => {
    const at = (placeOfBirth: ParentRecord['placeOfBirth']) => run({ mother: { ...mother, placeOfBirth } });
    expect(at({ ...pob, code: '081101' })).toEqual([expect.objectContaining({ code: 'PARENT_PLACE_OF_BIRTH_INVALID', field: 'mother.placeOfBirth', severity: 'ERROR' })]);
    expect(at({ ...pob, code: null })).toEqual([expect.objectContaining({ code: 'PARENT_PLACE_OF_BIRTH_INVALID' })]);
    expect(at({ code: null, village: '', commune: '', district: '', province: '', country: '' })).toEqual([
      expect.objectContaining({ code: 'PARENT_PLACE_OF_BIRTH_MISSING', severity: 'WARNING' }),
    ]);
    const abroad = { code: null, village: '', commune: '', district: '', province: 'Bangkok', country: 'ថៃ' };
    expect(at(abroad)).toEqual([]);
    expect(at({ ...abroad, code: '08110101' })).toEqual([expect.objectContaining({ code: 'PARENT_PLACE_OF_BIRTH_INVALID' })]);
    expect(at({ ...abroad, province: '' })).toEqual([expect.objectContaining({ code: 'PARENT_PLACE_OF_BIRTH_MISSING' })]);
  });

  it('villageChain walks village → commune → district → province', () => {
    expect(villageChain(areas, '12010101')).toMatchObject({ province: { code: '12' }, district: { code: '1201' }, commune: { code: '120101' } });
    expect(villageChain(areas, '120101')).toBeNull();
    expect(villageChain(areas, '99999999')).toBeNull();
    expect(villageChain(areas, null)).toBeNull();
  });
});

describe('romanisation', () => {
  it('accepts common spellings', () => {
    expect(checkRomanisation('ពេជ្រ មករា', 'PICH MAKARA').ok).toBe(true);
    expect(checkRomanisation('ទេព ច័ន្ទមុនី', 'TEP CHANMONY').ok).toBe(true);
    expect(checkRomanisation('អ៊ុំ សុខា', 'UM SOKHA').ok).toBe(true);
  });
  it('rejects missing or unrelated parts', () => {
    expect(checkRomanisation('ចាន់ សុភា', 'SOPHEA').ok).toBe(false);
    expect(checkRomanisation('ចាន់ សុភា', 'DARA SOPHEA').ok).toBe(false);
  });
});

describe('corrections', () => {
  const current = {
    lastNameKh: 'ទេព',
    firstNameKh: 'ច័ន្ទមុនី',
    lastNameEn: 'TEP',
    firstNameEn: 'CHANMONEY',
    dob: '2010-08-17',
    motherIdNumber: '100000008',
    fatherIdNumber: '100000009',
  };

  it('scenario E: small Latin spelling fix is administrative', () => {
    expect(assessCorrection('NAME_LATIN_SPELLING', current, { firstNameEn: 'chanmony' })).toEqual({
      ok: true,
      type: CorrectionType.NAME_LATIN_SPELLING,
      changes: { firstNameEn: 'CHANMONY' },
      byCourt: false,
    });
  });

  it('scenario F: a different name needs a court order', () => {
    expect(assessCorrection('NAME_LATIN_SPELLING', current, { lastNameEn: 'SAO', firstNameEn: 'VICHEKA' })).toMatchObject({ ok: false, error: 'COURT_ORDER_REQUIRED' });
    expect(assessCorrection('NAME_CHANGE', current, {})).toMatchObject({ ok: false, error: 'COURT_ORDER_REQUIRED' });
  });

  it('a court decision number unlocks a change only a court may order, and is required for it', () => {
    const name = { lastNameKh: 'សៅ', firstNameKh: 'វិច្ឆិកា', lastNameEn: 'sao', firstNameEn: 'vicheka' };
    // Not a number: still refused.
    for (const courtDecisionNo of [undefined, null, '', '   ', 'abc', 'no number here']) {
      expect(assessCorrection('NAME_CHANGE', current, name, { courtDecisionNo })).toMatchObject({ ok: false, error: 'COURT_ORDER_REQUIRED' });
      expect(assessCorrection('NAME_LATIN_SPELLING', current, { lastNameEn: 'SAO', firstNameEn: 'VICHEKA' }, { courtDecisionNo })).toMatchObject({ error: 'COURT_ORDER_REQUIRED' });
    }
    // With the number (Khmer or Latin digits): applied as ordered by the court.
    expect(assessCorrection('NAME_CHANGE', current, name, { courtDecisionNo: '១២៣/២០២៦' })).toEqual({
      ok: true,
      type: CorrectionType.NAME_CHANGE,
      changes: { lastNameKh: 'សៅ', firstNameKh: 'វិច្ឆិកា', lastNameEn: 'SAO', firstNameEn: 'VICHEKA' },
      byCourt: true,
    });
    expect(assessCorrection('DATE_OF_BIRTH', current, { dob: '2011-08-17' }, { courtDecisionNo: '45/2026' })).toMatchObject({ ok: true, byCourt: true });
    expect(assessCorrection('PARENT_DETAILS', current, { fatherIdNumber: '100000010' }, { courtDecisionNo: '45/2026' })).toMatchObject({ ok: true, byCourt: true });
    // A clerical fix stays administrative even when a number is entered.
    expect(assessCorrection('NAME_LATIN_SPELLING', current, { firstNameEn: 'chanmony' }, { courtDecisionNo: '45/2026' })).toMatchObject({ ok: true, byCourt: false });
    // A court decision does not make an unknown type valid, nor an identical name a change.
    expect(assessCorrection('NEW_NAME', current, name, { courtDecisionNo: '45/2026' })).toMatchObject({ error: 'VALIDATION_FAILED' });
    expect(assessCorrection('NAME_CHANGE', current, { lastNameEn: 'tep' }, { courtDecisionNo: '45/2026' })).toMatchObject({ error: 'VALIDATION_FAILED' });
  });

  it('Khmer spelling: one-character fix is administrative', () => {
    expect(assessCorrection('NAME_KH_SPELLING', current, { firstNameKh: 'ចន្ទមុនី' })).toMatchObject({ ok: true });
  });

  it('large DOB shifts and parent replacement need a court order', () => {
    expect(assessCorrection('DATE_OF_BIRTH', current, { dob: '2011-08-17' })).toMatchObject({ error: 'COURT_ORDER_REQUIRED' });
    expect(assessCorrection('DATE_OF_BIRTH', current, { dob: '2010-08-07' })).toMatchObject({ ok: true });
    expect(assessCorrection('PARENT_DETAILS', current, { fatherIdNumber: '100000010' })).toMatchObject({ error: 'COURT_ORDER_REQUIRED' });
    expect(assessCorrection('PARENT_DETAILS', current, { fatherIdNumber: '100000019' })).toMatchObject({ ok: true });
  });

  it('rejects fields that do not belong to the type', () => {
    expect(assessCorrection('GENDER', current, { gender: 'M', firstNameEn: 'X' })).toMatchObject({ error: 'VALIDATION_FAILED' });
    expect(assessCorrection('GENDER', current, { gender: 'X' })).toMatchObject({ error: 'VALIDATION_FAILED' });
  });
});

describe('public QR verify status', () => {
  const qr = (r?: number): QrPayload => ({ q: 'tok', c: '120101', d: '2026-11-28', ...(r === undefined ? {} : { r }), v: 1 });
  const rec = (status: string, version: number, communeCode = '120101') => ({ status, version, communeCode });

  it('valid when the copy is of the current version', () => {
    expect(certificateStatus(rec('ACTIVE', 1), qr(1))).toBe('valid');
    expect(certificateStatus(rec('ACTIVE', 1), qr())).toBe('valid'); // tokens without a version are version 1
  });

  it('superseded when the record was corrected after the copy was printed', () => {
    expect(certificateStatus(rec('ACTIVE', 2), qr(1))).toBe('superseded');
    expect(certificateStatus(rec('ACTIVE', 3, '120202'), qr(1))).toBe('superseded'); // even after a residence correction
  });

  it('revoked when the record was cancelled', () => {
    expect(certificateStatus(rec('CANCELLED_DUPLICATE', 2), qr(1))).toBe('revoked');
  });

  it('no status (→ invalid) when the code does not match the record', () => {
    expect(certificateStatus(rec('ACTIVE', 1, '120202'), qr(1))).toBeNull();
    expect(certificateStatus(rec('ACTIVE', 1), qr(5))).toBeNull();
  });
});

describe('birth notice → places on the record (MoI handbook)', () => {
  // Delivered at a hospital in សង្កាត់វត្តភ្នំ (12020203); the family lives in សង្កាត់ទន្លេបាសាក់ (12010101).
  const tonleBasak = { provinceCode: '12', districtCode: '1201', communeCode: '120101', villageCode: '12010101' };

  it("place of birth AND residence at birth are the parents' residence; its commune issues the record", () => {
    const p = placesFromNotification(tonleBasak);
    expect(p).toEqual({ placeOfBirthCode: '12010101', residenceVillageCode: '12010101', communeCode: '120101', districtCode: '1201', provinceCode: '12' });
    expect(Object.values(p)).not.toContain('12020203');
    expect(codes(p)).toEqual([]); // a consistent record: no place-of-birth or residence issue
  });

  it('a residence whose codes do not form one chain is flagged, not silently fixed', () => {
    expect(codes(placesFromNotification({ ...tonleBasak, communeCode: '120202' }))).toContain('ADMIN_AREA_HIERARCHY');
  });
});
