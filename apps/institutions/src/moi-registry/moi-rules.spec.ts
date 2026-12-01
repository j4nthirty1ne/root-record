import { CorrectionType } from '@rr/shared';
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

const base: DraftFields = {
  nameKh: 'កែវ សុវណ្ណ',
  nameLatin: 'KEO SOVANN',
  sex: 'M',
  dateOfBirth: '2026-11-25',
  lunarDateOfBirth: computeLunarDate('2026-11-25'),
  provinceCode: '12',
  districtCode: '1201',
  communeCode: '120101',
  placeOfBirthCode: '120202',
  motherNid: '100000001',
  fatherNid: '100000002',
};

const ctx: ValidationContext = {
  today: '2026-11-25',
  notification: { sex: 'M', birthDate: '2026-11-25', placeCode: '120202' },
  hospitalCommuneCode: '120202',
  areas,
  mother: { nid: '100000001', dateOfBirth: '1995-03-12', sex: 'F' },
  father: { nid: '100000002', dateOfBirth: '1993-07-08', sex: 'M' },
  sameMotherSameDob: [],
  expectedLunar: computeLunarDate('2026-11-25'),
};

const codes = (d: Partial<DraftFields>, c: Partial<ValidationContext> = {}) => validateDraft({ ...base, ...d }, { ...ctx, ...c }).map((i) => i.code);

describe('MOI validation (9 error types)', () => {
  it('scenario A: clean draft has no issues', () => {
    expect(codes({})).toEqual([]);
  });

  it('scenario B: romanisation + sex mismatch', () => {
    expect(codes({ nameKh: 'ចាន់ សុភា', nameLatin: 'KHAN SOPHEA' })).toContain('NAME_ROMANISATION_MISMATCH');
    expect(codes({ sex: 'F' })).toContain('SEX_MISMATCH_HOSPITAL');
  });

  it('dates: future and hospital mismatch', () => {
    const c = codes({ dateOfBirth: '2026-12-01', lunarDateOfBirth: computeLunarDate('2026-12-01') }, { expectedLunar: computeLunarDate('2026-12-01') });
    expect(c).toEqual(expect.arrayContaining(['DOB_IN_FUTURE', 'DOB_MISMATCH_HOSPITAL']));
  });

  it('stale lunar date is flagged', () => {
    expect(codes({ lunarDateOfBirth: 'wrong' })).toContain('LUNAR_DATE_MISMATCH');
  });

  it('admin areas: unknown code and broken hierarchy', () => {
    expect(codes({ communeCode: '999999' })).toContain('ADMIN_AREA_UNKNOWN_CODE');
    expect(codes({ communeCode: '120202' })).toContain('ADMIN_AREA_HIERARCHY');
  });

  it('place of birth must match hospital location', () => {
    expect(codes({ placeOfBirthCode: '120101' })).toContain('PLACE_OF_BIRTH_MISMATCH_HOSPITAL');
  });

  it('parent age warnings are warnings, not errors', () => {
    const issues = validateDraft(base, { ...ctx, mother: { nid: '100000001', dateOfBirth: '2013-01-01', sex: 'F' } });
    expect(issues).toEqual([expect.objectContaining({ code: 'PARENT_AGE_IMPLAUSIBLE', severity: 'WARNING' })]);
  });

  it('duplicate detection: same mother + DOB + similar name', () => {
    expect(codes({}, { sameMotherSameDob: [{ ref: 'KH-120101-2026-000001', nameKh: 'x', nameLatin: 'KEO SOVAN' }] })).toContain('DUPLICATE_SUSPECTED');
    expect(codes({}, { sameMotherSameDob: [{ ref: 'twin', nameKh: 'កែវ សុភា', nameLatin: 'KEO SOPHEA' }] })).toEqual([]);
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
  const current = { nameKh: 'ទេព ច័ន្ទមុនី', nameLatin: 'TEP CHANMONEY', dateOfBirth: '2010-08-17', motherNid: '100000008', fatherNid: '100000009' };

  it('scenario E: small Latin spelling fix is administrative', () => {
    expect(assessCorrection('NAME_LATIN_SPELLING', current, { nameLatin: 'TEP CHANMONY' })).toEqual({
      ok: true,
      type: CorrectionType.NAME_LATIN_SPELLING,
      changes: { nameLatin: 'TEP CHANMONY' },
    });
  });

  it('scenario F: a different name needs a court order', () => {
    expect(assessCorrection('NAME_LATIN_SPELLING', current, { nameLatin: 'SAO VICHEKA' })).toMatchObject({ ok: false, error: 'COURT_ORDER_REQUIRED' });
    expect(assessCorrection('NAME_CHANGE', current, {})).toMatchObject({ ok: false, error: 'COURT_ORDER_REQUIRED' });
  });

  it('large DOB shifts and parent replacement need a court order', () => {
    expect(assessCorrection('DATE_OF_BIRTH', current, { dateOfBirth: '2011-08-17' })).toMatchObject({ error: 'COURT_ORDER_REQUIRED' });
    expect(assessCorrection('DATE_OF_BIRTH', current, { dateOfBirth: '2010-08-07' })).toMatchObject({ ok: true });
    expect(assessCorrection('PARENT_DETAILS', current, { fatherNid: '100000010' })).toMatchObject({ error: 'COURT_ORDER_REQUIRED' });
    expect(assessCorrection('PARENT_DETAILS', current, { fatherNid: '100000019' })).toMatchObject({ ok: true });
  });

  it('rejects fields that do not belong to the type', () => {
    expect(assessCorrection('SEX', current, { sex: 'M', nameLatin: 'X' })).toMatchObject({ error: 'VALIDATION_FAILED' });
  });
});
