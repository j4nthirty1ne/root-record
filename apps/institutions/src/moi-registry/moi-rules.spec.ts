import { CorrectionType, ParentRecord } from '@rr/shared';
import { assessCorrection } from './corrections';
import { computeLunarDate } from './lunar';
import { checkRomanisation } from './romanisation';
import { AreaRef, DraftFields, ValidationContext, validateDraft } from './validation';

const areas = new Map<string, AreaRef>([
  ['12', { code: '12', level: 'PROVINCE', parentCode: null }],
  ['1201', { code: '1201', level: 'DISTRICT', parentCode: '12' }],
  ['120101', { code: '120101', level: 'COMMUNE', parentCode: '1201' }],
  ['1202', { code: '1202', level: 'DISTRICT', parentCode: '12' }],
  ['120202', { code: '120202', level: 'COMMUNE', parentCode: '1202' }],
]);

const pob = { village: 'ភូមិ១', commune: 'សង្កាត់ទន្លេបាសាក់', district: 'ខណ្ឌចំការមន', province: 'រាជធានីភ្នំពេញ', country: 'កម្ពុជា' };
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
  placeOfBirthCode: '120202',
  pobVillage: 'ភូមិ៣',
  provinceCode: '12',
  districtCode: '1201',
  communeCode: '120101',
  residenceVillage: 'ភូមិ១',
  mother,
  father,
};

const ctx: ValidationContext = {
  today: '2026-11-25',
  notification: { gender: 'M', birthDate: '2026-11-25', placeCode: '120202' },
  hospitalCommuneCode: '120202',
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

  it('stale lunar date is flagged', () => {
    expect(codes({ lunarDob: 'wrong' })).toContain('LUNAR_DATE_MISMATCH');
  });

  it('residence at birth: unknown code and broken hierarchy', () => {
    expect(codes({ communeCode: '999999' })).toContain('ADMIN_AREA_UNKNOWN_CODE');
    expect(run({ communeCode: '120202' })).toEqual([expect.objectContaining({ code: 'ADMIN_AREA_HIERARCHY', field: 'residenceAtBirth' })]);
  });

  it('place of birth must match hospital location', () => {
    expect(codes({ placeOfBirthCode: '120101' })).toContain('PLACE_OF_BIRTH_MISMATCH_HOSPITAL');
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

  it('parent place of birth needs at least province and country', () => {
    expect(run({ mother: { ...mother, placeOfBirth: { ...pob, province: '' } } })).toEqual([
      expect.objectContaining({ code: 'PARENT_PLACE_OF_BIRTH_MISSING', severity: 'WARNING' }),
    ]);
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
    });
  });

  it('scenario F: a different name needs a court order', () => {
    expect(assessCorrection('NAME_LATIN_SPELLING', current, { lastNameEn: 'SAO', firstNameEn: 'VICHEKA' })).toMatchObject({ ok: false, error: 'COURT_ORDER_REQUIRED' });
    expect(assessCorrection('NAME_CHANGE', current, {})).toMatchObject({ ok: false, error: 'COURT_ORDER_REQUIRED' });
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
