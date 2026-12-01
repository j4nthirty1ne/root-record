/**
 * Demo fixtures (Khmer + Latin), computed relative to "today" in Cambodia time.
 * Shared by the seed, scripts/demo.ts and the e2e tests so they agree on ids.
 * Admin-area codes follow the real NCDD style (2/4/6 digits) but are illustrative.
 */
import { addYears, todayIct } from '@rr/shared';

export interface CitizenFixture {
  nid: string;
  nameKh: string;
  nameLatin: string;
  dateOfBirth: string;
  sex: 'M' | 'F';
  communeCode: string;
}

export const ADMIN_AREAS = [
  { code: '12', level: 'PROVINCE', nameKh: 'រាជធានីភ្នំពេញ', nameEn: 'Phnom Penh', parentCode: null },
  { code: '1201', level: 'DISTRICT', nameKh: 'ខណ្ឌចំការមន', nameEn: 'Chamkar Mon', parentCode: '12' },
  { code: '120101', level: 'COMMUNE', nameKh: 'សង្កាត់ទន្លេបាសាក់', nameEn: 'Tonle Basak', parentCode: '1201' },
  { code: '120102', level: 'COMMUNE', nameKh: 'សង្កាត់ទួលទំពូងទី១', nameEn: 'Tuol Tumpung Ti Muoy', parentCode: '1201' },
  { code: '1202', level: 'DISTRICT', nameKh: 'ខណ្ឌដូនពេញ', nameEn: 'Doun Penh', parentCode: '12' },
  { code: '120201', level: 'COMMUNE', nameKh: 'សង្កាត់ផ្សារថ្មីទី១', nameEn: 'Phsar Thmei Ti Muoy', parentCode: '1202' },
  { code: '120202', level: 'COMMUNE', nameKh: 'សង្កាត់វត្តភ្នំ', nameEn: 'Voat Phnum', parentCode: '1202' },
  { code: '17', level: 'PROVINCE', nameKh: 'ខេត្តសៀមរាប', nameEn: 'Siem Reap', parentCode: null },
  { code: '1710', level: 'DISTRICT', nameKh: 'ក្រុងសៀមរាប', nameEn: 'Krong Siem Reap', parentCode: '17' },
  { code: '171001', level: 'COMMUNE', nameKh: 'សង្កាត់ស្វាយដង្គំ', nameEn: 'Svay Dankum', parentCode: '1710' },
  { code: '171002', level: 'COMMUNE', nameKh: 'សង្កាត់ស្លក្រាម', nameEn: 'Sla Kram', parentCode: '1710' },
  { code: '08', level: 'PROVINCE', nameKh: 'ខេត្តកណ្ដាល', nameEn: 'Kandal', parentCode: null },
  { code: '0811', level: 'DISTRICT', nameKh: 'ក្រុងតាខ្មៅ', nameEn: 'Krong Ta Khmau', parentCode: '08' },
  { code: '081101', level: 'COMMUNE', nameKh: 'សង្កាត់តាខ្មៅ', nameEn: 'Ta Khmau', parentCode: '0811' },
] as const;

export const HOSPITALS = [
  { id: 'H-PP-001', name: 'Calmette Hospital', nameKh: 'មន្ទីរពេទ្យកាល់ម៉ែត', placeCode: '120202' },
  { id: 'H-SR-001', name: 'Siem Reap Provincial Referral Hospital', nameKh: 'មន្ទីរពេទ្យបង្អែកខេត្តសៀមរាប', placeCode: '171001' },
];

export const SCHOOLS = [
  { id: 'S-PP-001', name: 'Wat Koh Primary School', nameKh: 'សាលាបឋមសិក្សាវត្តកោះ', communeCode: '120101', level: 'PRIMARY' },
  { id: 'S-PP-002', name: 'Preah Sisowath High School', nameKh: 'វិទ្យាល័យព្រះស៊ីសុវត្ថិ', communeCode: '120202', level: 'SECONDARY' },
  { id: 'S-SR-001', name: 'Angkor High School', nameKh: 'វិទ្យាល័យអង្គរ', communeCode: '171001', level: 'SECONDARY' },
];

export const CITIZENS: CitizenFixture[] = [
  { nid: '100000001', nameKh: 'សុខ ចន្ទនារី', nameLatin: 'SOK CHANNARY', dateOfBirth: '1995-03-12', sex: 'F', communeCode: '120101' },
  { nid: '100000002', nameKh: 'កែវ រិទ្ធី', nameLatin: 'KEO RITHY', dateOfBirth: '1993-07-08', sex: 'M', communeCode: '120101' },
  { nid: '100000003', nameKh: 'ចាន់ ស្រីមុំ', nameLatin: 'CHAN SREYMOM', dateOfBirth: '1998-01-20', sex: 'F', communeCode: '120202' },
  { nid: '100000004', nameKh: 'លឹម សុផល', nameLatin: 'LIM SOPHAL', dateOfBirth: '1990-05-05', sex: 'F', communeCode: '120101' },
  { nid: '100000005', nameKh: 'ហេង វុទ្ធី', nameLatin: 'HENG VUTHY', dateOfBirth: '1988-09-14', sex: 'M', communeCode: '120101' },
  { nid: '100000006', nameKh: 'មាស បុប្ផា', nameLatin: 'MEAS BOPHA', dateOfBirth: '1982-02-02', sex: 'F', communeCode: '171001' },
  { nid: '100000007', nameKh: 'ពេជ្រ សម្បត្តិ', nameLatin: 'PICH SAMBATH', dateOfBirth: '1980-10-10', sex: 'M', communeCode: '171001' },
  { nid: '100000008', nameKh: 'នូ ស្រីលក្ខណ៍', nameLatin: 'NOU SREYLEAK', dateOfBirth: '1985-04-04', sex: 'F', communeCode: '120202' },
  { nid: '100000009', nameKh: 'ទេព សុភ័ក្រ', nameLatin: 'TEP SOPHEAK', dateOfBirth: '1983-06-06', sex: 'M', communeCode: '120202' },
  { nid: '100000010', nameKh: 'សំ វាសនា', nameLatin: 'SAM VEASNA', dateOfBirth: '1979-12-12', sex: 'M', communeCode: '120102' },
];

export const NID = {
  A_MOTHER: '100000001',
  A_FATHER: '100000002',
  B_MOTHER: '100000003',
  C_MOTHER: '100000004',
  C_FATHER: '100000005',
  D_MOTHER: '100000006',
  D_FATHER: '100000007',
  E_MOTHER: '100000008',
  E_FATHER: '100000009',
  STRANGER: '100000010',
};

function shiftDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}

export interface SeededRecord {
  key: 'C' | 'D' | 'E';
  rootRecordId: string;
  nameKh: string;
  nameLatin: string;
  sex: 'M' | 'F';
  dateOfBirth: string;
  communeCode: string;
  placeOfBirthCode: string;
  hospitalId: string;
  motherNid: string;
  fatherNid: string;
  /** CamDigiKey account linked to the young person's rootRecordId (15+, no NID yet). */
  ownAccount: boolean;
}

export function scenarios(today: string = todayIct()) {
  const dobC = shiftDays(addYears(today, -6), -45); // ~6 years old
  const dobD = addYears(today, -15); // turns 15 today
  const dobE = shiftDays(addYears(today, -16), -100); // 16
  const rid = (commune: string, dob: string) => `KH-${commune}-${dob.slice(0, 4)}-000001`;
  const records: SeededRecord[] = [
    {
      key: 'C',
      rootRecordId: rid('120101', dobC),
      nameKh: 'ហេង ដាលីន',
      nameLatin: 'HENG DALIN',
      sex: 'F',
      dateOfBirth: dobC,
      communeCode: '120101',
      placeOfBirthCode: '120202',
      hospitalId: 'H-PP-001',
      motherNid: NID.C_MOTHER,
      fatherNid: NID.C_FATHER,
      ownAccount: false,
    },
    {
      key: 'D',
      rootRecordId: rid('171001', dobD),
      nameKh: 'ពេជ្រ មករា',
      nameLatin: 'PICH MAKARA',
      sex: 'M',
      dateOfBirth: dobD,
      communeCode: '171001',
      placeOfBirthCode: '171001',
      hospitalId: 'H-SR-001',
      motherNid: NID.D_MOTHER,
      fatherNid: NID.D_FATHER,
      ownAccount: true,
    },
    {
      key: 'E',
      rootRecordId: rid('120202', dobE),
      nameKh: 'ទេព ច័ន្ទមុនី',
      // Misspelled on the original certificate — correct spelling is TEP CHANMONY
      nameLatin: 'TEP CHANMONEY',
      sex: 'F',
      dateOfBirth: dobE,
      communeCode: '120202',
      placeOfBirthCode: '120202',
      hospitalId: 'H-PP-001',
      motherNid: NID.E_MOTHER,
      fatherNid: NID.E_FATHER,
      ownAccount: true,
    },
  ];
  return {
    today,
    records,
    C: records[0]!,
    D: records[1]!,
    E: records[2]!,
    /** New births used by the demo (scenarios A and B). */
    births: {
      A: {
        hospitalId: 'H-PP-001',
        motherNid: NID.A_MOTHER,
        fatherNid: NID.A_FATHER,
        childSex: 'M' as const,
        placeCode: '120202',
        birthWeightGrams: 3250,
        proposedNameKh: 'កែវ សុវណ្ណ',
        proposedNameLatin: 'KEO SOVANN',
      },
      B: {
        hospitalId: 'H-PP-001',
        motherNid: NID.B_MOTHER,
        childSex: 'F' as const,
        placeCode: '120202',
        birthWeightGrams: 2900,
        proposedNameKh: 'ចាន់ សុភា',
        proposedNameLatin: 'CHAN SOPHEA',
      },
    },
  };
}
