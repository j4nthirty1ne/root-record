import {
  type OurArea,
  type SbxBirthNotice,
  type SbxGeoArea,
  type SbxHousehold,
  type SbxPerson,
  ageOn,
  draftInput,
  mergeSandboxAreas,
  noticeOf,
  requesterRole,
  isSandboxRef,
  matchArea,
  registerRow,
  resolveParents,
  sandboxNid,
  validNationalId,
} from './sandbox-mapping';

// Our Phnom Penh admin areas, as in the seed's sample list (prisma/admin-areas.ts).
const SAMPLE_ADMIN_AREAS: OurArea[] = (
  [
    ['12', 'PROVINCE', 'រាជធានីភ្នំពេញ', 'Phnom Penh'],
    ['1201', 'KHAN', 'ខណ្ឌចំការមន', 'Chamkar Mon'],
    ['120101', 'SANGKAT', 'សង្កាត់ទន្លេបាសាក់', 'Tonle Basak'],
    ['12010101', 'VILLAGE', 'ភូមិ១', 'Phum 1'],
    ['12010103', 'VILLAGE', 'ភូមិ៣', 'Phum 3'],
    ['120102', 'SANGKAT', 'សង្កាត់ទួលទំពូងទី១', 'Tuol Tumpung Ti Muoy'],
    ['12010204', 'VILLAGE', 'ភូមិ៤', 'Phum 4'],
    ['1202', 'KHAN', 'ខណ្ឌដូនពេញ', 'Doun Penh'],
    ['120201', 'SANGKAT', 'សង្កាត់ផ្សារថ្មីទី១', 'Phsar Thmei Ti Muoy'],
    ['12020102', 'VILLAGE', 'ភូមិ២', 'Phum 2'],
    ['120202', 'SANGKAT', 'សង្កាត់វត្តភ្នំ', 'Voat Phnum'],
    ['12020203', 'VILLAGE', 'ភូមិ៣', 'Phum 3'],
    ['12020205', 'VILLAGE', 'ភូមិ៥', 'Phum 5'],
  ] as const
).map(([code, type, nameKh, nameEn]) => ({ code, type, nameKh, nameEn, parentCode: code.length > 2 ? code.slice(0, -2) : null }));

// Shaped on the sandbox's BIRTH-NOTICE-0007 chain (fictional data, CamDX Hackathon sandbox v1.0).
const notice: SbxBirthNotice = {
  id: 'BIRTH-NOTICE-0007',
  child_id: 'PERSON-0060',
  parent_id: 'PERSON-0007',
  facility_id: 'FACILITY-0001',
  birth_date: '2026-11-20',
  area_id: 'GEO-AREA-0003',
  status: 'REPORTED',
};
const person = (id: string, gender: string, dob: string, last: [string, string], first: [string, string]): SbxPerson => ({
  id,
  gender,
  dob,
  full_name: `${last[1]} ${first[1]}`,
  last_name_kh: last[0],
  first_name_kh: first[0],
  last_name_en: last[1],
  first_name_en: first[1],
});
const child = person('PERSON-0060', 'F', '2026-11-20', ['អ៊ុក', 'OUK'], ['បុប្ផា', 'Bopha']);
const father = person('PERSON-0007', 'M', '1986-01-01', ['អ៊ុក', 'OUK'], ['កុសល', 'Kosal']);
const mother = person('PERSON-0031', 'F', '1988-01-01', ['សុខ', 'SOK'], ['ដាលីន', 'Dalin']);
const brother = person('PERSON-0044', 'M', '2015-06-01', ['អ៊ុក', 'OUK'], ['វណ្ណា', 'Vanna']);
const household: SbxHousehold = {
  household_id: 'HOUSEHOLD-0007',
  member_ids: ['PERSON-0007', 'PERSON-0031', 'PERSON-0060', 'PERSON-0044'],
  area_id: 'GEO-AREA-0003',
  relationships: [
    { person_id: 'PERSON-0060', related_person_id: 'PERSON-0007', relationship: 'PARENT' },
    { person_id: 'PERSON-0044', related_person_id: 'PERSON-0007', relationship: 'PARENT' },
  ],
};
const geo = (id: string, level: string, kh: string, enName: string, parent: string | null): SbxGeoArea => ({
  id: `GEO-${id}`,
  code: id,
  level,
  name_kh: kh,
  name_en: enName,
  parent_code: parent,
});
const PP = geo('AREA-0001', 'PROVINCE', 'រាជធានីភ្នំពេញ', 'Phnom Penh', null);
const CHAMKAR_MON = geo('AREA-0002', 'DISTRICT', 'ខណ្ឌចំការមន', 'Chamkar Mon', 'AREA-0001');
const TONLE_BASAK = geo('AREA-0003', 'COMMUNE', 'សង្កាត់ទន្លេបាសាក់', 'Tonle Basak', 'AREA-0002');
const DAUN_PENH = geo('AREA-0007', 'DISTRICT', 'ខណ្ឌដូនពេញ', 'Daun Penh', 'AREA-0001');
const WAT_PHNOM = geo('AREA-0008', 'COMMUNE', 'សង្កាត់វត្តភ្នំ', 'Wat Phnom', 'AREA-0007');
const WAT_PHNOM_PHUM_1 = geo('AREA-0009', 'VILLAGE', 'ភូមិ១', 'Phum 1', 'AREA-0008');


// The sandbox's MoP geo-areas as the API returns them (v1.0, 30 rows, Phnom Penh only).
const SANDBOX_GEO: SbxGeoArea[] = (
  [
  ['AREA-0001', 'PROVINCE', 'រាជធានីភ្នំពេញ', 'Phnom Penh', null],
  ['AREA-0002', 'DISTRICT', 'ខណ្ឌចំការមន', 'Chamkar Mon', 'AREA-0001'],
  ['AREA-0003', 'COMMUNE', 'សង្កាត់ទន្លេបាសាក់', 'Tonle Basak', 'AREA-0002'],
  ['AREA-0004', 'VILLAGE', 'ភូមិ១', 'Phum 1', 'AREA-0003'],
  ['AREA-0005', 'COMMUNE', 'សង្កាត់ទួលទំពូងទី១', 'Tuol Tumpung Ti Muoy', 'AREA-0002'],
  ['AREA-0006', 'VILLAGE', 'ភូមិ៣', 'Phum 3', 'AREA-0005'],
  ['AREA-0007', 'DISTRICT', 'ខណ្ឌដូនពេញ', 'Daun Penh', 'AREA-0001'],
  ['AREA-0008', 'COMMUNE', 'សង្កាត់វត្តភ្នំ', 'Wat Phnom', 'AREA-0007'],
  ['AREA-0009', 'VILLAGE', 'ភូមិ១', 'Phum 1', 'AREA-0008'],
  ['AREA-0010', 'COMMUNE', 'សង្កាត់ជ័យជំនះ', 'Chey Chumneah', 'AREA-0007'],
  ['AREA-0011', 'DISTRICT', 'ខណ្ឌ៧មករា', '7 Makara', 'AREA-0001'],
  ['AREA-0012', 'COMMUNE', 'សង្កាត់វាលវង់', 'Veal Vong', 'AREA-0011'],
  ['AREA-0013', 'VILLAGE', 'ភូមិ១', 'Phum 1', 'AREA-0012'],
  ['AREA-0014', 'COMMUNE', 'សង្កាត់មិត្តភាព', 'Mittapheap', 'AREA-0011'],
  ['AREA-0015', 'DISTRICT', 'ខណ្ឌទួលគោក', 'Tuol Kouk', 'AREA-0001'],
  ['AREA-0016', 'COMMUNE', 'សង្កាត់បឹងកក់ទី១', 'Boeng Kak I', 'AREA-0015'],
  ['AREA-0017', 'VILLAGE', 'ភូមិ១', 'Phum 1', 'AREA-0016'],
  ['AREA-0018', 'COMMUNE', 'សង្កាត់ទឹកល្អក់ទី១', 'Tuk Laak I', 'AREA-0015'],
  ['AREA-0019', 'DISTRICT', 'ខណ្ឌបឹងកេងកង', 'Boeng Keng Kang', 'AREA-0001'],
  ['AREA-0020', 'COMMUNE', 'សង្កាត់បឹងកេងកងទី១', 'Boeng Keng Kang I', 'AREA-0019'],
  ['AREA-0021', 'VILLAGE', 'ភូមិ១', 'Phum 1', 'AREA-0020'],
  ['AREA-0022', 'COMMUNE', 'សង្កាត់បឹងកេងកងទី២', 'Boeng Keng Kang II', 'AREA-0019'],
  ['AREA-0023', 'DISTRICT', 'ខណ្ឌមានជ័យ', 'Mean Chey', 'AREA-0001'],
  ['AREA-0024', 'COMMUNE', 'សង្កាត់ស្ទឹងមានជ័យ', 'Stueng Mean Chey', 'AREA-0023'],
  ['AREA-0025', 'VILLAGE', 'ភូមិ១', 'Phum 1', 'AREA-0024'],
  ['AREA-0026', 'COMMUNE', 'សង្កាត់បឹងទំពុន', 'Boeng Tumpun', 'AREA-0023'],
  ['AREA-0027', 'DISTRICT', 'ខណ្ឌសែនសុខ', 'Sen Sok', 'AREA-0001'],
  ['AREA-0028', 'COMMUNE', 'សង្កាត់ទឹកថ្លា', 'Tuk Thla', 'AREA-0027'],
  ['AREA-0029', 'VILLAGE', 'ភូមិ១', 'Phum 1', 'AREA-0028'],
  ['AREA-0030', 'COMMUNE', 'សង្កាត់ភ្នំពេញថ្មី', 'Phnom Penh Thmei', 'AREA-0027'],
  ] as [string, string, string, string, string | null][]
).map(([code, level, kh, enName, parent]) => geo(code, level, kh, enName, parent));

describe('CamDX sandbox import: mapping rules', () => {
  it('gives each sandbox person a stable 9-digit ID number apart from the seeded ones', () => {
    expect(sandboxNid('PERSON-0007')).toBe('800000007');
    expect(sandboxNid('DEMO-PERSON-0172')).toBe('800000172');
    expect(sandboxNid('PERSON-0007')).toMatch(/^\d{9}$/);
    expect(() => sandboxNid('GEO-AREA-0003')).toThrow();
    expect(isSandboxRef('SBX-BIRTH-NOTICE-0007')).toBe(true);
    expect(isSandboxRef('N-123')).toBe(false);
  });

  it('matches the residence commune to ours, by Khmer name when the Latin spelling differs', () => {
    const tb = matchArea([TONLE_BASAK, CHAMKAR_MON, PP], SAMPLE_ADMIN_AREAS);
    expect(tb).toEqual({ provinceCode: '12', districtCode: '1201', communeCode: '120101', villageCode: '12010101', villageAssumed: true });
    // Sandbox "Wat Phnom" / "Daun Penh" = our "Voat Phnum" / "Doun Penh": same Khmer names.
    const wp = matchArea([WAT_PHNOM, DAUN_PENH, PP], SAMPLE_ADMIN_AREAS);
    expect(wp?.communeCode).toBe('120202');
  });

  it('uses the sandbox village when ours has one of that name, else assumes the first and says so', () => {
    const named = matchArea([WAT_PHNOM_PHUM_1, WAT_PHNOM, DAUN_PENH, PP], SAMPLE_ADMIN_AREAS);
    // Our Voat Phnum has Phum 3 and Phum 5 but no Phum 1 → assumed.
    expect(named).toMatchObject({ communeCode: '120202', villageCode: '12020203', villageAssumed: true });
    const village = geo('AREA-0004', 'VILLAGE', 'ភូមិ៣', 'Phum 3', 'AREA-0003');
    expect(matchArea([village, TONLE_BASAK, CHAMKAR_MON, PP], SAMPLE_ADMIN_AREAS)).toMatchObject({ villageCode: '12010103', villageAssumed: false });
  });

  it('returns null when no commune of ours matches (the import then refuses with SANDBOX_AREA_UNMAPPED)', () => {
    const unknown = geo('AREA-0099', 'COMMUNE', 'សង្កាត់ក្រៅបញ្ជី', 'Not Listed', 'AREA-0027');
    expect(matchArea([unknown], SAMPLE_ADMIN_AREAS)).toBeNull();

    expect(matchArea([CHAMKAR_MON, PP], SAMPLE_ADMIN_AREAS)).toBeNull();
  });

  it('puts the named parent in the slot of their sex and takes the other parent from the household, with a note', () => {
    const p = resolveParents(notice, father, household, [mother, brother]);
    expect(p.father?.id).toBe('PERSON-0007');
    expect(p.mother?.id).toBe('PERSON-0031');
    expect(p.notes.map((n) => n.code)).toEqual(['OTHER_PARENT_FROM_HOUSEHOLD']);
  });

  it('leaves the other parent empty when the household does not show exactly one adult of the other sex', () => {
    const aunt = person('PERSON-0099', 'F', '1990-01-01', ['សុខ', 'SOK'], ['ស្រី', 'Srey']);
    const two = resolveParents(notice, father, household, [mother, aunt, brother]);
    expect(two.mother).toBeNull();
    expect(two.notes[0].code).toBe('OTHER_PARENT_UNKNOWN');
    // A child of the named parent is never taken as the other parent, nor a minor.
    const none = resolveParents(notice, father, household, [brother]);
    expect(none.mother).toBeNull();
    const motherNamed = resolveParents({ ...notice, parent_id: mother.id }, mother, null, []);
    expect(motherNamed).toMatchObject({ mother: { id: 'PERSON-0031' }, father: null });
  });

  it('counts age in whole years', () => {
    expect(ageOn('2008-11-21', '2026-11-20')).toBe(17);
    expect(ageOn('2008-11-20', '2026-11-20')).toBe(18);
  });

  it('turns a sandbox adult with a valid card into a register row, and builds the draft input', () => {
    const docs = [
      { id: 'IDENTITY-DOCUMENT-0007', person_id: 'PERSON-0007', document_type: 'NATIONAL_ID', document_ref: 'DOC-0007', issued_date: '2025-01-01', status: 'VALID' },
      { id: 'IDENTITY-DOCUMENT-0001', person_id: 'PERSON-0001', document_type: 'NATIONAL_ID', document_ref: 'DOC-0001', status: 'LOST' },
    ];
    expect(validNationalId(docs, 'PERSON-0001')).toBeNull();
    const card = validNationalId(docs, 'PERSON-0007')!;
    const home = matchArea([TONLE_BASAK, CHAMKAR_MON, PP], SAMPLE_ADMIN_AREAS)!;
    const row = registerRow(father, card, home);
    expect(row).toMatchObject({ nid: '800000007', lastNameEn: 'OUK', firstNameEn: 'KOSAL', lastNameKh: 'អ៊ុក', gender: 'M', communeCode: '120101', pobVillageCode: null });
    expect(row.expiredDate.toISOString().slice(0, 10)).toBe('2035-01-01');

    const input = draftInput({ notice, child, motherNid: '800000031', fatherNid: '800000007', home, delivery: home });
    expect(input).toMatchObject({
      notificationId: 'SBX-BIRTH-NOTICE-0007',
      motherIdNumber: '800000031',
      fatherIdNumber: '800000007',
      gender: 'F',
      firstNameEn: 'BOPHA',
      parentsResidence: { communeCode: '120101', villageCode: '12010101' },
      placeOfDelivery: { hospitalId: 'SANDBOX:FACILITY-0001' },
    });
    // Born on 20 November in Cambodia (midnight UTC+7 is the evening before in UTC).
    expect(input.birthAt).toBe('2026-11-19T17:00:00.000Z');
  });

  it('merges the sandbox areas into ours: namesakes keep our codes, new ones get the next free code under their parent', () => {
    const m = mergeSandboxAreas(SAMPLE_ADMIN_AREAS, SANDBOX_GEO);
    // Same areas, our codes (Daun Penh = our Doun Penh, Wat Phnom = our Voat Phnum: same Khmer names).
    expect(m.mapped.get('AREA-0001')).toBe('12');
    expect(m.mapped.get('AREA-0003')).toBe('120101');
    expect(m.mapped.get('AREA-0007')).toBe('1202');
    expect(m.mapped.get('AREA-0008')).toBe('120202');
    expect(m.mapped.get('AREA-0004')).toBe('12010101'); // Phum 1 of Tonle Basak exists
    // New: 5 khans and 11 sangkats (the sandbox has 14; Tonle Basak, Tuol Tumpung Ti Muoy and Wat Phnom we had).
    const byType = (t: string) => m.added.filter((a) => a.type === t).length;
    expect([byType('KHAN'), byType('SANGKAT')]).toEqual([5, 11]);
    expect(m.mapped.get('AREA-0011')).toBe('1203'); // 7 Makara: next free khan code in Phnom Penh
    expect(m.mapped.get('AREA-0010')).toBe('120203'); // Chey Chumneah under our Doun Penh
    expect(m.mapped.get('AREA-0006')).toBe('12010201'); // Phum 3 of Tuol Tumpung: next free village code
    expect(m.skipped).toEqual([]);
    // Every sandbox area is placed, and every commune we know of now has a village.
    expect(m.mapped.size).toBe(30);
    const all = [...SAMPLE_ADMIN_AREAS, ...m.added];
    const communes = all.filter((a) => a.type === 'SANGKAT' || a.type === 'COMMUNE');
    expect(communes.every((c) => all.some((v) => v.type === 'VILLAGE' && v.parentCode === c.code))).toBe(true);
    expect(m.illustrativeVillages).toHaveLength(6); // Chey Chumneah, Mittapheap, Tuk Laak I, BKK II, Boeng Tumpun, Phnom Penh Thmei
    // Codes are unique, in the MoP shape, and each parent exists.
    const codes = all.map((a) => a.code);
    expect(new Set(codes).size).toBe(codes.length);
    expect(m.added.every((a) => a.code.length === (a.parentCode?.length ?? 0) + 2 && codes.includes(a.parentCode!))).toBe(true);
    // Deterministic, and merging again adds nothing.
    expect(mergeSandboxAreas(SAMPLE_ADMIN_AREAS, SANDBOX_GEO).added).toEqual(m.added);
    expect(mergeSandboxAreas(all, SANDBOX_GEO).added).toEqual([]);
  });

  it('after the merge, every sandbox commune and village resolves for an import', () => {
    const all = [...SAMPLE_ADMIN_AREAS, ...mergeSandboxAreas(SAMPLE_ADMIN_AREAS, SANDBOX_GEO).added];
    const byCode = new Map(SANDBOX_GEO.map((a) => [a.code, a]));
    const chain = (a: SbxGeoArea) => {
      const c = [a];
      while (c[c.length - 1].parent_code) c.push(byCode.get(c[c.length - 1].parent_code!)!);
      return c;
    };
    for (const a of SANDBOX_GEO.filter((x) => x.level === 'COMMUNE' || x.level === 'VILLAGE')) expect([a.name_en, matchArea(chain(a), all)]).not.toContainEqual(null);
    // New khans are numbered in sandbox order: 7 Makara 1203, Tuol Kouk 1204, Boeng Keng Kang 1205, Mean Chey 1206, Sen Sok 1207.
    expect(matchArea(chain(byCode.get('AREA-0028')!), all)).toMatchObject({ districtCode: '1207', communeCode: '120701', villageCode: '12070101' });
  });

  it('reads which birth notice a sandbox request is about, and which parent asked', () => {
    // SERVICE-APPLICATION-0001: the father asked for OUK Bopha, notice BIRTH-NOTICE-0007 (SUBMITTED).
    const app = {
      id: 'SERVICE-APPLICATION-0001',
      service_id: 'SERVICE-DEFINITION-0001',
      applicant_id: 'PERSON-0007',
      related_person_id: 'PERSON-0060',
      related_record_id: 'BIRTH-NOTICE-0007',
      related_record_type: 'BirthNotice',
      status: 'SUBMITTED',
    };
    expect(noticeOf(app)).toBe('BIRTH-NOTICE-0007');
    expect(noticeOf({ ...app, related_record_id: null })).toBeNull(); // a DRAFT request with no notice yet
    expect(noticeOf({ ...app, related_record_type: 'Vehicle' })).toBeNull();
    const parents = resolveParents(notice, father, household, [mother, brother]);
    expect(requesterRole(app.applicant_id, parents)).toBe('father');
    expect(requesterRole('PERSON-0031', parents)).toBe('mother');
    expect(requesterRole('PERSON-0044', parents)).toBeNull(); // the brother is not a parent
  });
});
