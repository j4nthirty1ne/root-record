/**
 * Demo fixtures (Khmer + Latin), computed relative to "today" in Cambodia time.
 * Shared by the seed, scripts/demo.ts and the e2e tests so they agree on ids.
 * Admin-area codes follow the real NCDD style (2/4/6 digits) but are illustrative; people, places of
 * birth, registrar names and ID-card dates are fictional.
 */
import { addYears, todayIct, type Place } from '@rr/shared';

export interface CitizenFixture {
  nid: string;
  lastNameKh: string;
  firstNameKh: string;
  lastNameEn: string;
  firstNameEn: string;
  gender: 'M' | 'F';
  dob: string;
  nationality: string;
  placeOfBirth: Place;
  /** Residence (commune code + village). */
  communeCode: string;
  residenceVillage: string;
  /** National ID card dates (CamDigiKey KYC checks them). */
  issuedDate: string;
  expiredDate: string;
}

export const ADMIN_AREAS = [
  { code: '12', level: 'PROVINCE', nameKh: 'រាជធានីភ្នំពេញ', nameEn: 'Phnom Penh', parentCode: null, registrarName: null },
  { code: '1201', level: 'DISTRICT', nameKh: 'ខណ្ឌចំការមន', nameEn: 'Chamkar Mon', parentCode: '12', registrarName: null },
  { code: '120101', level: 'COMMUNE', nameKh: 'សង្កាត់ទន្លេបាសាក់', nameEn: 'Tonle Basak', parentCode: '1201', registrarName: 'ជា សុខា' },
  { code: '120102', level: 'COMMUNE', nameKh: 'សង្កាត់ទួលទំពូងទី១', nameEn: 'Tuol Tumpung Ti Muoy', parentCode: '1201', registrarName: 'ហុង វិចិត្រ' },
  { code: '1202', level: 'DISTRICT', nameKh: 'ខណ្ឌដូនពេញ', nameEn: 'Doun Penh', parentCode: '12', registrarName: null },
  { code: '120201', level: 'COMMUNE', nameKh: 'សង្កាត់ផ្សារថ្មីទី១', nameEn: 'Phsar Thmei Ti Muoy', parentCode: '1202', registrarName: 'លី ម៉េង' },
  { code: '120202', level: 'COMMUNE', nameKh: 'សង្កាត់វត្តភ្នំ', nameEn: 'Voat Phnum', parentCode: '1202', registrarName: 'ស៊ុន សុភាព' },
  { code: '17', level: 'PROVINCE', nameKh: 'ខេត្តសៀមរាប', nameEn: 'Siem Reap', parentCode: null, registrarName: null },
  { code: '1710', level: 'DISTRICT', nameKh: 'ក្រុងសៀមរាប', nameEn: 'Krong Siem Reap', parentCode: '17', registrarName: null },
  { code: '171001', level: 'COMMUNE', nameKh: 'សង្កាត់ស្វាយដង្គំ', nameEn: 'Svay Dankum', parentCode: '1710', registrarName: 'ម៉ៅ សារ៉ាន់' },
  { code: '171002', level: 'COMMUNE', nameKh: 'សង្កាត់ស្លក្រាម', nameEn: 'Sla Kram', parentCode: '1710', registrarName: 'ឈឹម ចាន់ធី' },
  { code: '08', level: 'PROVINCE', nameKh: 'ខេត្តកណ្ដាល', nameEn: 'Kandal', parentCode: null, registrarName: null },
  { code: '0811', level: 'DISTRICT', nameKh: 'ក្រុងតាខ្មៅ', nameEn: 'Krong Ta Khmau', parentCode: '08', registrarName: null },
  { code: '081101', level: 'COMMUNE', nameKh: 'សង្កាត់តាខ្មៅ', nameEn: 'Ta Khmau', parentCode: '0811', registrarName: 'អ៊ុក ពិសី' },
] as const;

/** Hospital names live only in MoH; MOI keeps id → commune for the place-of-birth check. */
export const HOSPITALS = [
  { id: 'H-PP-001', name: 'Calmette Hospital', nameKh: 'មន្ទីរពេទ្យកាល់ម៉ែត', placeCode: '120202', village: 'ភូមិ៣' },
  { id: 'H-SR-001', name: 'Siem Reap Provincial Referral Hospital', nameKh: 'មន្ទីរពេទ្យបង្អែកខេត្តសៀមរាប', placeCode: '171001', village: 'ភូមិស្វាយដង្គំ' },
];

export const SCHOOLS = [
  { id: 'S-PP-001', name: 'Wat Koh Primary School', nameKh: 'សាលាបឋមសិក្សាវត្តកោះ', communeCode: '120101', level: 'PRIMARY' },
  { id: 'S-PP-002', name: 'Preah Sisowath High School', nameKh: 'វិទ្យាល័យព្រះស៊ីសុវត្ថិ', communeCode: '120202', level: 'SECONDARY' },
  { id: 'S-SR-001', name: 'Angkor High School', nameKh: 'វិទ្យាល័យអង្គរ', communeCode: '171001', level: 'SECONDARY' },
];

const KH = 'កម្ពុជា';
const PLACES = {
  kandal: { village: 'ភូមិព្រែកតាកែវ', commune: 'ឃុំព្រែកតាកែវ', district: 'ស្រុកកៀនស្វាយ', province: 'ខេត្តកណ្ដាល', country: KH },
  takeo: { village: 'ភូមិត្រពាំងស្លា', commune: 'សង្កាត់រការក្នុង', district: 'ក្រុងដូនកែវ', province: 'ខេត្តតាកែវ', country: KH },
  kampongCham: { village: 'ភូមិវាលវង់', commune: 'សង្កាត់វាលវង់', district: 'ក្រុងកំពង់ចាម', province: 'ខេត្តកំពង់ចាម', country: KH },
  preyVeng: { village: 'ភូមិកំពង់លាវ', commune: 'សង្កាត់កំពង់លាវ', district: 'ក្រុងព្រៃវែង', province: 'ខេត្តព្រៃវែង', country: KH },
  battambang: { village: 'ភូមិរំចេក', commune: 'សង្កាត់រតនៈ', district: 'ក្រុងបាត់ដំបង', province: 'ខេត្តបាត់ដំបង', country: KH },
  siemReap: { village: 'ភូមិវត្តបូព៌', commune: 'សង្កាត់ស្លក្រាម', district: 'ក្រុងសៀមរាប', province: 'ខេត្តសៀមរាប', country: KH },
  phnomPenh: { village: 'ភូមិ១', commune: 'សង្កាត់ទន្លេបាសាក់', district: 'ខណ្ឌចំការមន', province: 'រាជធានីភ្នំពេញ', country: KH },
} satisfies Record<string, Place>;

/** Village of residence per commune (fictional). */
export const VILLAGES: Record<string, string> = {
  '120101': 'ភូមិ៣',
  '120102': 'ភូមិ៤',
  '120201': 'ភូមិ២',
  '120202': 'ភូមិ៥',
  '171001': 'ភូមិស្វាយដង្គំ',
  '171002': 'ភូមិវត្តបូព៌',
  '081101': 'ភូមិតាខ្មៅ',
};

const citizen = (
  nid: string,
  [lastNameKh, firstNameKh]: [string, string],
  [lastNameEn, firstNameEn]: [string, string],
  gender: 'M' | 'F',
  dob: string,
  placeOfBirth: Place,
  communeCode: string,
  issuedDate: string,
): CitizenFixture => ({
  nid,
  lastNameKh,
  firstNameKh,
  lastNameEn,
  firstNameEn,
  gender,
  dob,
  nationality: 'KHM',
  placeOfBirth,
  communeCode,
  residenceVillage: VILLAGES[communeCode] ?? '',
  issuedDate,
  expiredDate: addYears(issuedDate, 10),
});

export const CITIZENS: CitizenFixture[] = [
  citizen('100000001', ['សុខ', 'ចន្ទនារី'], ['SOK', 'CHANNARY'], 'F', '1995-03-12', PLACES.kandal, '120101', '2022-04-18'),
  citizen('100000002', ['កែវ', 'រិទ្ធី'], ['KEO', 'RITHY'], 'M', '1993-07-08', PLACES.takeo, '120101', '2021-09-02'),
  citizen('100000003', ['ចាន់', 'ស្រីមុំ'], ['CHAN', 'SREYMOM'], 'F', '1998-01-20', PLACES.preyVeng, '120202', '2023-01-11'),
  citizen('100000004', ['លឹម', 'សុផល'], ['LIM', 'SOPHAL'], 'F', '1990-05-05', PLACES.phnomPenh, '120101', '2020-06-30'),
  citizen('100000005', ['ហេង', 'វុទ្ធី'], ['HENG', 'VUTHY'], 'M', '1988-09-14', PLACES.kampongCham, '120101', '2020-06-30'),
  citizen('100000006', ['មាស', 'បុប្ផា'], ['MEAS', 'BOPHA'], 'F', '1982-02-02', PLACES.siemReap, '171001', '2019-03-15'),
  citizen('100000007', ['ពេជ្រ', 'សម្បត្តិ'], ['PICH', 'SAMBATH'], 'M', '1980-10-10', PLACES.battambang, '171001', '2019-03-15'),
  citizen('100000008', ['នូ', 'ស្រីលក្ខណ៍'], ['NOU', 'SREYLEAK'], 'F', '1985-04-04', PLACES.kandal, '120202', '2024-02-20'),
  citizen('100000009', ['ទេព', 'សុភ័ក្រ'], ['TEP', 'SOPHEAK'], 'M', '1983-06-06', PLACES.takeo, '120202', '2024-02-20'),
  citizen('100000010', ['សំ', 'វាសនា'], ['SAM', 'VEASNA'], 'M', '1979-12-12', PLACES.phnomPenh, '120102', '2018-11-05'),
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
  kidc: string;
  lastNameKh: string;
  firstNameKh: string;
  lastNameEn: string;
  firstNameEn: string;
  gender: 'M' | 'F';
  dob: string;
  /** Registration commune (residence at birth). */
  communeCode: string;
  placeOfBirthCode: string;
  hospitalId: string;
  motherNid: string;
  fatherNid: string;
  /** CamDigiKey account linked to the young person's KIDC (15+, no NID yet). */
  ownAccount: boolean;
}

/**
 * KIDCs of the seeded people (prototype, NSPI 2017–2026). They were issued at birth, so they are
 * fixed: random 10-digit codes with a valid Mod 11 check digit, nothing derived from commune or year.
 */
export const SEED_KIDC = { C: '1760895687', D: '1155679172', E: '1479837113' } as const;

export function scenarios(today: string = todayIct()) {
  const dobC = shiftDays(addYears(today, -6), -45); // ~6 years old
  const dobD = addYears(today, -15); // turns 15 today
  const dobE = shiftDays(addYears(today, -16), -100); // 16
  const records: SeededRecord[] = [
    {
      key: 'C',
      kidc: SEED_KIDC.C,
      lastNameKh: 'ហេង',
      firstNameKh: 'ដាលីន',
      lastNameEn: 'HENG',
      firstNameEn: 'DALIN',
      gender: 'F',
      dob: dobC,
      communeCode: '120101',
      placeOfBirthCode: '120202',
      hospitalId: 'H-PP-001',
      motherNid: NID.C_MOTHER,
      fatherNid: NID.C_FATHER,
      ownAccount: false,
    },
    {
      key: 'D',
      kidc: SEED_KIDC.D,
      lastNameKh: 'ពេជ្រ',
      firstNameKh: 'មករា',
      lastNameEn: 'PICH',
      firstNameEn: 'MAKARA',
      gender: 'M',
      dob: dobD,
      communeCode: '171001',
      placeOfBirthCode: '171001',
      hospitalId: 'H-SR-001',
      motherNid: NID.D_MOTHER,
      fatherNid: NID.D_FATHER,
      ownAccount: true,
    },
    {
      key: 'E',
      kidc: SEED_KIDC.E,
      lastNameKh: 'ទេព',
      firstNameKh: 'ច័ន្ទមុនី',
      lastNameEn: 'TEP',
      // Misspelled on the original certificate — correct spelling is CHANMONY
      firstNameEn: 'CHANMONEY',
      gender: 'F',
      dob: dobE,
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
        childGender: 'M' as const,
        placeCode: '120202',
        birthWeightGrams: 3250,
        proposedLastNameKh: 'កែវ',
        proposedFirstNameKh: 'សុវណ្ណ',
        proposedLastNameEn: 'KEO',
        proposedFirstNameEn: 'SOVANN',
      },
      B: {
        hospitalId: 'H-PP-001',
        motherNid: NID.B_MOTHER,
        childGender: 'F' as const,
        placeCode: '120202',
        birthWeightGrams: 2900,
        proposedLastNameKh: 'ចាន់',
        proposedFirstNameKh: 'សុភា',
        proposedLastNameEn: 'CHAN',
        proposedFirstNameEn: 'SOPHEA',
      },
    },
  };
}
