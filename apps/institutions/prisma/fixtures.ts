/**
 * Demo fixtures (Khmer + Latin), computed relative to "today" in Cambodia time.
 * Shared by the seed, scripts/demo.ts and the e2e tests so they agree on ids.
 * Places are village codes from the admin-area list (prisma/admin-areas.ts); people, registrar names and
 * ID-card dates are fictional.
 */
import { PARENT_NAME_PATHS, RecordField, addYears, nationalIdExpiry, todayIct, type AdminCodes, type Place } from '@rr/shared';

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
  /** Residence: village code (and its commune). */
  communeCode: string;
  residenceVillageCode: string;
  /** National ID card dates (CamDigiKey KYC checks them). */
  issuedDate: string;
  expiredDate: string;
  /** Also printed on the card: height (cm) and visible marks (ភិនភាគ), if any. */
  heightCm: number;
  distinguishingMarks: string | null;
  /** KIDC of the holder's birth record, when the card was issued from one (links the card and the CamDigiKey account). */
  rootRecordId?: string | null;
}

/**
 * Demo commune/sangkat chiefs who sign certificates (name printed on the certificate; the title — មេឃុំ or
 * ចៅសង្កាត់ — follows the commune type). `acting` adds "ស្តីទី". Other communes have no name on file.
 */
export const REGISTRARS: Record<string, { name: string; acting?: boolean }> = {
  '120101': { name: 'ជា សុខា' },
  '120102': { name: 'ហុង វិចិត្រ' },
  '120201': { name: 'លី ម៉េង' },
  '120202': { name: 'ស៊ុន សុភាព', acting: true },
  '171001': { name: 'ម៉ៅ សារ៉ាន់' },
  '171002': { name: 'ឈឹម ចាន់ធី' },
  '081101': { name: 'អ៊ុក ពិសី' },
};

/** Hospitals (name and location) live only in MoH: they appear on the birth notification, never on the certificate. */
export const HOSPITALS = [
  { id: 'H-PP-001', name: 'Calmette Hospital', nameKh: 'មន្ទីរពេទ្យកាល់ម៉ែត', placeCode: '12020203' },
  { id: 'H-SR-001', name: 'Siem Reap Provincial Referral Hospital', nameKh: 'មន្ទីរពេទ្យបង្អែកខេត្តសៀមរាប', placeCode: '17100101' },
];

export const SCHOOLS = [
  { id: 'S-PP-001', name: 'Wat Koh Primary School', nameKh: 'សាលាបឋមសិក្សាវត្តកោះ', communeCode: '120101', level: 'PRIMARY' },
  { id: 'S-PP-002', name: 'Preah Sisowath High School', nameKh: 'វិទ្យាល័យព្រះស៊ីសុវត្ថិ', communeCode: '120202', level: 'SECONDARY' },
  { id: 'S-SR-001', name: 'Angkor High School', nameKh: 'វិទ្យាល័យអង្គរ', communeCode: '171001', level: 'SECONDARY' },
  // Flow 2 (enrolling from the school's QR form): family C lives in Tonle Basak.
  { id: 'S-PP-003', name: 'Tonle Basak Primary School', nameKh: 'សាលាបឋមសិក្សាទន្លេបាសាក់', communeCode: '120101', level: 'PRIMARY' },
];

/** The school year a date falls in: it starts in November in Cambodia (a date in Oct belongs to the year ending). */
export function schoolYearOf(today: string = todayIct()): string {
  const [y, m] = today.split('-').map(Number) as [number, number];
  const start = m >= 11 ? y : y - 1;
  return `${start}-${start + 1}`;
}

/**
 * Flow 2: each school's enrolment form, shown as a QR at the school. It asks for the child's identity and the parents'
 * names (the school's CamDX ACL allows no more), and the parent types a contact phone.
 */
export function enrollmentForms(today: string = todayIct()) {
  const fields = [RecordField.lastNameKh, RecordField.firstNameKh, RecordField.lastNameEn, RecordField.firstNameEn, RecordField.dob, RecordField.gender, ...PARENT_NAME_PATHS] as string[];
  return SCHOOLS.map((sch) => ({
    id: `EF-${sch.id}`,
    schoolId: sch.id,
    schoolYear: schoolYearOf(today),
    grades: sch.level === 'PRIMARY' ? [1, 2, 3, 4, 5, 6] : [7, 8, 9, 10, 11, 12],
    fields,
    extraFields: ['contactPhone'],
  }));
}

const KH = 'កម្ពុជា';
const PLACES = {
  kandal: { code: '08051001', village: 'ភូមិព្រែកតាកែវ', commune: 'ឃុំព្រែកតាកែវ', district: 'ស្រុកកៀនស្វាយ', province: 'ខេត្តកណ្ដាល', country: KH },
  takeo: { code: '21080101', village: 'ភូមិត្រពាំងស្លា', commune: 'សង្កាត់រការក្នុង', district: 'ក្រុងដូនកែវ', province: 'ខេត្តតាកែវ', country: KH },
  kampongCham: { code: '03020101', village: 'ភូមិវាលវង់', commune: 'សង្កាត់វាលវង់', district: 'ក្រុងកំពង់ចាម', province: 'ខេត្តកំពង់ចាម', country: KH },
  preyVeng: { code: '14080101', village: 'ភូមិកំពង់លាវ', commune: 'សង្កាត់កំពង់លាវ', district: 'ក្រុងព្រៃវែង', province: 'ខេត្តព្រៃវែង', country: KH },
  battambang: { code: '02030101', village: 'ភូមិរំចេក', commune: 'សង្កាត់រតនៈ', district: 'ក្រុងបាត់ដំបង', province: 'ខេត្តបាត់ដំបង', country: KH },
  siemReap: { code: '17100201', village: 'ភូមិវត្តបូព៌', commune: 'សង្កាត់ស្លក្រាម', district: 'ក្រុងសៀមរាប', province: 'ខេត្តសៀមរាប', country: KH },
  phnomPenh: { code: '12010101', village: 'ភូមិ១', commune: 'សង្កាត់ទន្លេបាសាក់', district: 'ខណ្ឌចំការមន', province: 'រាជធានីភ្នំពេញ', country: KH },
  watPhnom: { code: '12020205', village: 'ភូមិ៥', commune: 'សង្កាត់វត្តភ្នំ', district: 'ខណ្ឌដូនពេញ', province: 'រាជធានីភ្នំពេញ', country: KH },
} satisfies Record<string, Place>;

/** Village code of residence per commune. */
export const VILLAGES: Record<string, string> = {
  '120101': '12010103',
  '120102': '12010204',
  '120201': '12020102',
  '120202': '12020205',
  '171001': '17100101',
  '171002': '17100201',
  '081101': '08110101',
};

/** Admin codes of a village (MoP shape: each parent code is the code without its last two digits). */
export function adminCodesOfVillage(villageCode: string): AdminCodes {
  return { provinceCode: villageCode.slice(0, 2), districtCode: villageCode.slice(0, 4), communeCode: villageCode.slice(0, 6), villageCode };
}

const citizen = (
  nid: string,
  [lastNameKh, firstNameKh]: [string, string],
  [lastNameEn, firstNameEn]: [string, string],
  gender: 'M' | 'F',
  dob: string,
  placeOfBirth: Place,
  communeCode: string,
  issuedDate: string,
  heightCm: number,
  distinguishingMarks: string | null = null,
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
  residenceVillageCode: VILLAGES[communeCode] ?? '',
  issuedDate,
  expiredDate: nationalIdExpiry(issuedDate),
  heightCm,
  distinguishingMarks,
});

/** Flow 4 (passport): family E's eldest son, an adult whose card was issued from his birth record. */
const ADULT_E2_KIDC = '1938472616';

export const CITIZENS: CitizenFixture[] = [
  citizen('100000001', ['សុខ', 'ចន្ទនារី'], ['SOK', 'CHANNARY'], 'F', '1995-03-12', PLACES.kandal, '120101', '2022-04-18', 158, 'ប្រជ្រុយ ០,៣ស.ម លើចិញ្ចើមស្តាំ'),
  citizen('100000002', ['កែវ', 'រិទ្ធី'], ['KEO', 'RITHY'], 'M', '1993-07-08', PLACES.takeo, '120101', '2021-09-02', 171, 'ស្លាកស្នាម ១ស.ម ត្រង់ថ្ងាសឆ្វេង'),
  citizen('100000003', ['ចាន់', 'ស្រីមុំ'], ['CHAN', 'SREYMOM'], 'F', '1998-01-20', PLACES.preyVeng, '120202', '2023-01-11', 155, 'ប្រជ្រុយ ០,២ស.ម ក្រោមភ្នែកឆ្វេង'),
  citizen('100000004', ['លឹម', 'សុផល'], ['LIM', 'SOPHAL'], 'F', '1990-05-05', PLACES.phnomPenh, '120101', '2020-06-30', 162),
  citizen('100000005', ['ហេង', 'វុទ្ធី'], ['HENG', 'VUTHY'], 'M', '1988-09-14', PLACES.kampongCham, '120101', '2020-06-30', 168, 'ស្លាកស្នាម ២ស.ម លើចង្កា'),
  // Family D lives in Sla Kram; their son was delivered at the provincial hospital in Svay Dankum (H-SR-001).
  citizen('100000006', ['មាស', 'បុប្ផា'], ['MEAS', 'BOPHA'], 'F', '1982-02-02', PLACES.siemReap, '171002', '2019-03-15', 153, 'ប្រជ្រុយ ០,៤ស.ម ខាងស្តាំច្រមុះ'),
  citizen('100000007', ['ពេជ្រ', 'សម្បត្តិ'], ['PICH', 'SAMBATH'], 'M', '1980-10-10', PLACES.battambang, '171002', '2019-03-15', 174),
  citizen('100000008', ['នូ', 'ស្រីលក្ខណ៍'], ['NOU', 'SREYLEAK'], 'F', '1985-04-04', PLACES.kandal, '120202', '2024-02-20', 160, 'ប្រជ្រុយ ០,៣ស.ម លើបបូរមាត់ខាងលើ'),
  citizen('100000009', ['ទេព', 'សុភ័ក្រ'], ['TEP', 'SOPHEAK'], 'M', '1983-06-06', PLACES.takeo, '120202', '2024-02-20', 166, 'ស្លាកស្នាម ១,៥ស.ម លើចិញ្ចើមឆ្វេង'),
  citizen('100000010', ['សំ', 'វាសនា'], ['SAM', 'VEASNA'], 'M', '1979-12-12', PLACES.phnomPenh, '120102', '2018-11-05', 177),
  // Flow 4: an adult (20) with a birth record, a national ID card and a CamDigiKey account: he applies for a passport.
  { ...citizen('100000011', ['ទេព', 'ចន្ថា'], ['TEP', 'CHANTHA'], 'M', '2006-03-14', PLACES.watPhnom, '120202', '2024-04-01', 170), rootRecordId: ADULT_E2_KIDC },
];

/** What the ID office records at the counter when PICH MAKARA (scenario D) collects his first card. */
export const FIRST_CARD_D = { heightCm: 168, distinguishingMarks: 'ប្រជ្រុយ ០,២ស.ម ក្រោមត្រចៀកស្តាំ' };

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
  /** TEP CHANTHA, family E's eldest son (20): Flow 4, passport. */
  E_SON: '100000011',
};

function shiftDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}

/**
 * Hospital notices waiting at MOH (confirmed Flow 1), each with the birth signal MoI received: one ready to be claimed,
 * one unclaimed 25 days after the birth (highlighted at the commune, with “រំលឹក”), and one with a wrong birth time
 * (03:15 instead of 13:15) for the hospital-correction path.
 */
export function seedNotices(today: string = todayIct()) {
  const at = (daysAgo: number, hhmm: string) => new Date(`${shiftDays(today, -daysAgo)}T${hhmm}:00+07:00`);
  return [
    {
      key: 'READY' as const,
      reference: 'BN-RDY00001',
      hospitalId: 'H-PP-001',
      motherNid: NID.C_MOTHER,
      fatherNid: NID.C_FATHER,
      childGender: 'F' as const,
      birthAt: at(2, '09:40'),
      birthWeightGrams: 3100,
      residenceVillageCode: VILLAGES['120101']!,
    },
    {
      key: 'UNCLAIMED' as const,
      reference: 'BN-OLD00025',
      hospitalId: 'H-PP-001',
      motherNid: NID.E_MOTHER,
      fatherNid: NID.E_FATHER,
      childGender: 'M' as const,
      birthAt: at(25, '22:10'),
      birthWeightGrams: 2950,
      residenceVillageCode: VILLAGES['120202']!,
    },
    {
      key: 'WRONG_TIME' as const,
      reference: 'BN-FIX00303',
      hospitalId: 'H-SR-001',
      motherNid: NID.D_MOTHER,
      fatherNid: NID.D_FATHER,
      childGender: 'F' as const,
      // The hospital wrote 03:15; the baby was born at 13:15 (the parent reports it, the hospital corrects it).
      birthAt: at(4, '03:15'),
      correctBirthAt: at(4, '13:15'),
      birthWeightGrams: 3300,
      residenceVillageCode: VILLAGES['171002']!,
    },
  ];
}
export type SeedNotice = ReturnType<typeof seedNotices>[number];

export interface SeededRecord {
  key: 'C' | 'D' | 'E' | 'C2' | 'A2' | 'E2';
  kidc: string;
  lastNameKh: string;
  firstNameKh: string;
  lastNameEn: string;
  firstNameEn: string;
  gender: 'M' | 'F';
  dob: string;
  /**
   * Registration commune. Residence at birth = the family's village in it (VILLAGES), and the place of birth is
   * that same village (MoI handbook: place of birth = the parents' permanent residence at the time of birth).
   */
  communeCode: string;
  /** Notifying hospital (MoH only). */
  hospitalId: string;
  motherNid: string;
  fatherNid: string;
}

/**
 * KIDCs of the seeded people (prototype, NSPI 2017–2026). They were issued at birth, so they are
 * fixed: random 10-digit codes with a valid Mod 11 check digit, nothing derived from commune or year.
 */
export const SEED_KIDC = { C: '1760895687', D: '1155679172', E: '1479837113', C2: '1324687908', A2: '1582736499', E2: ADULT_E2_KIDC } as const;

export function scenarios(today: string = todayIct()) {
  const dobC = shiftDays(addYears(today, -6), -45); // ~6 years old
  const dobD = addYears(today, -15); // turns 15 today
  const dobE = shiftDays(addYears(today, -16), -100); // 16
  const dobC2 = shiftDays(addYears(today, -8), -120); // ~8: DALIN's older brother (Flow 2: two children, one form)
  const dobA2 = shiftDays(addYears(today, -15), -30); // 15: family A's eldest (Flow 3: a first national ID card applied for in the portal)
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
      hospitalId: 'H-PP-001',
      motherNid: NID.C_MOTHER,
      fatherNid: NID.C_FATHER,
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
      communeCode: '171002',
      hospitalId: 'H-SR-001',
      motherNid: NID.D_MOTHER,
      fatherNid: NID.D_FATHER,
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
      hospitalId: 'H-PP-001',
      motherNid: NID.E_MOTHER,
      fatherNid: NID.E_FATHER,
    },
  ];
  records.push({
    key: 'C2',
    kidc: SEED_KIDC.C2,
    lastNameKh: 'ហេង',
    firstNameKh: 'តារា',
    lastNameEn: 'HENG',
    firstNameEn: 'DARA',
    gender: 'M',
    dob: dobC2,
    communeCode: '120101',
    hospitalId: 'H-PP-001',
    motherNid: NID.C_MOTHER,
    fatherNid: NID.C_FATHER,
  });
  records.push({
    key: 'A2',
    kidc: SEED_KIDC.A2,
    lastNameKh: 'កែវ',
    firstNameKh: 'សុភាព',
    lastNameEn: 'KEO',
    firstNameEn: 'SOPHEAP',
    gender: 'F',
    dob: dobA2,
    communeCode: '120101',
    hospitalId: 'H-PP-001',
    motherNid: NID.A_MOTHER,
    fatherNid: NID.A_FATHER,
  });
  records.push({
    key: 'E2',
    kidc: SEED_KIDC.E2,
    lastNameKh: 'ទេព',
    firstNameKh: 'ចន្ថា',
    lastNameEn: 'TEP',
    firstNameEn: 'CHANTHA',
    gender: 'M',
    dob: '2006-03-14',
    communeCode: '120202',
    hospitalId: 'H-PP-001',
    motherNid: NID.E_MOTHER,
    fatherNid: NID.E_FATHER,
  });
  return {
    today,
    records,
    C: records[0]!,
    D: records[1]!,
    E: records[2]!,
    C2: records[3]!,
    A2: records[4]!,
    E2: records[5]!,
    /**
     * New births used by the demo (scenarios A and B), as the hospital records them (no names). Both babies are delivered at
     * Calmette (village 12020203, សង្កាត់វត្តភ្នំ); the notice goes to the commune of the parents' residence.
     */
    births: {
      A: {
        hospitalId: 'H-PP-001',
        motherNid: NID.A_MOTHER,
        fatherNid: NID.A_FATHER,
        childGender: 'M' as const,
        // The family lives in សង្កាត់ទន្លេបាសាក់ (Tonle Basak), not in the hospital's sangkat.
        parentsResidence: adminCodesOfVillage(VILLAGES['120101']!),
        birthWeightGrams: 3250,
      },
      B: {
        hospitalId: 'H-PP-001',
        motherNid: NID.B_MOTHER,
        childGender: 'F' as const,
        parentsResidence: adminCodesOfVillage(VILLAGES['120202']!),
        birthWeightGrams: 2900,
      },
    },
    /** The child's names the parent types in the portal (the hospital notice carries no names). */
    childNames: {
      A: { lastNameKh: 'កែវ', firstNameKh: 'សុវណ្ណ', lastNameEn: 'KEO', firstNameEn: 'SOVANN' },
      B: { lastNameKh: 'ចាន់', firstNameKh: 'សុភា', lastNameEn: 'CHAN', firstNameEn: 'SOPHEA' },
    },
  };
}

/**
 * Households at the commune police post, each with a family book (សៀវភៅគ្រួសារ) and a residence book
 * (សៀវភៅស្នាក់នៅ). Scenario A's parents already hold a book in Tonle Basak, so their newborn is added to it from
 * MOI. Scenario B's mother has no book of her own: registering her baby opens a task "ត្រូវបង្កើតសៀវភៅគ្រួសារ".
 * House numbers, streets, book numbers and dates are fictional.
 */
export interface HouseholdFixture {
  id: string;
  communeCode: string;
  houseNo: string;
  street: string | null;
  bookNo: string;
  residenceBookNo: string;
  issuedAt: string;
  /** Head of family first, then the spouse. */
  head: string;
  spouse: string;
  /** Children already in the book (seeded birth records). */
  children: Array<'C' | 'D' | 'E'>;
}

export const HOUSEHOLDS: HouseholdFixture[] = [
  { id: 'HH-120101-0035', communeCode: '120101', houseNo: '១២', street: 'ផ្លូវ ៣០៨', bookNo: 'FB-120101-0035', residenceBookNo: 'RB-120101-0035', issuedAt: '2021-11-15', head: NID.A_FATHER, spouse: NID.A_MOTHER, children: [] },
  { id: 'HH-120101-0021', communeCode: '120101', houseNo: '៤៥', street: 'ផ្លូវ ៣១០', bookNo: 'FB-120101-0021', residenceBookNo: 'RB-120101-0021', issuedAt: '2016-03-08', head: NID.C_FATHER, spouse: NID.C_MOTHER, children: ['C'] },
  { id: 'HH-171002-0108', communeCode: '171002', houseNo: '០៧', street: null, bookNo: 'FB-171002-0108', residenceBookNo: 'RB-171002-0108', issuedAt: '2008-05-20', head: NID.D_FATHER, spouse: NID.D_MOTHER, children: ['D'] },
  { id: 'HH-120202-0064', communeCode: '120202', houseNo: '៣៣', street: 'ផ្លូវ ១៣', bookNo: 'FB-120202-0064', residenceBookNo: 'RB-120202-0064', issuedAt: '2009-01-12', head: NID.E_FATHER, spouse: NID.E_MOTHER, children: ['E'] },
];
