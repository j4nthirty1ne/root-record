/**
 * CamDX Hackathon sandbox → Root Record: pure mapping rules (no I/O), unit-tested in sandbox-mapping.spec.ts.
 *
 * The sandbox (https://sbh-wiki.tsc.gov.kh, read-only, fictional data) has its own ids: PERSON-0007, AREA-0003,
 * FACILITY-0001. Our mock MoI works with 9-digit national ID numbers and Ministry of Planning style area codes, so an
 * import maps them, and says so (`notes`) wherever it had to assume something.
 */

// ── sandbox shapes (only the fields we read) ─────────────────────────────────
export interface SbxBirthNotice {
  id: string;
  child_id: string;
  parent_id: string;
  guardian_id?: string | null;
  facility_id: string;
  birth_date: string;
  notice_date?: string;
  area_id: string;
  status: string;
}
export interface SbxPerson {
  id: string;
  full_name?: string;
  dob: string;
  gender: string;
  identity_status?: string;
  civil_registration_status?: string;
  last_name_kh?: string;
  first_name_kh?: string;
  last_name_en?: string;
  first_name_en?: string;
}
export interface SbxIdentityDocument {
  id: string;
  person_id: string;
  document_type: string;
  document_ref: string;
  issued_date?: string;
  status: string;
}
export interface SbxResidence {
  id: string;
  person_id: string;
  household_id: string;
  area_id: string;
  status: string;
}
export interface SbxHousehold {
  household_id: string;
  member_ids: string[];
  area_id: string;
  relationships?: { person_id: string; related_person_id: string; relationship: string; authority_status?: string }[];
}
export interface SbxGeoArea {
  id: string;
  code: string;
  level: string;
  name_kh: string;
  name_en: string;
  parent_code?: string | null;
}
export interface SbxFacility {
  id: string;
  facility_name: string;
  facility_type: string;
  area_id: string;
}
export interface SbxServiceDefinition {
  id: string;
  service_name: string;
  service_type: string;
  required_evidence?: string[];
}
/** A request to a ministry service, e.g. a parent's birth registration request (applicant → child, notice). */
export interface SbxServiceApplication {
  id: string;
  service_id: string;
  applicant_id: string;
  related_person_id?: string | null;
  related_record_id?: string | null;
  related_record_type?: string | null;
  submitted_at?: string;
  status: string;
}
export interface SbxList<T> {
  items: T[];
  total: number;
  limit: number;
  offset: number;
}

/** One of our admin areas (moi.admin_area). */
export interface OurArea {
  code: string;
  type: string;
  nameKh: string;
  nameEn: string;
  parentCode: string | null;
}

/** Something the import had to assume or could not do: shown to the clerk next to the new draft. */
export interface ImportNote {
  code: string;
  message: string;
}

/** Request channel on our registration for a request made in the sandbox (the portal's is PORTAL). */
export const SANDBOX_REQUEST_CHANNEL = 'CAMDX_SANDBOX';

/** The birth notice a sandbox request is about, if it names one. */
export const noticeOf = (a: SbxServiceApplication) => (a.related_record_type === 'BirthNotice' && a.related_record_id ? a.related_record_id : null);

/** Which parent made the request (null: the applicant is neither parent on the draft). */
export function requesterRole(applicantId: string, parents: { mother: SbxPerson | null; father: SbxPerson | null }): 'mother' | 'father' | null {
  if (parents.mother?.id === applicantId) return 'mother';
  if (parents.father?.id === applicantId) return 'father';
  return null;
}

/** Prefix of the notification reference of a draft imported from the sandbox (`SBX-BIRTH-NOTICE-0007`). */
export const SANDBOX_REF_PREFIX = 'SBX-';
export const sandboxRef = (noticeId: string) => `${SANDBOX_REF_PREFIX}${noticeId}`;
export const isSandboxRef = (ref: string | null | undefined) => !!ref?.startsWith(SANDBOX_REF_PREFIX);

/**
 * The 9-digit ID number a sandbox person gets in our mock national ID register: 8 + the person number on 8 digits
 * (PERSON-0007 → 800000007). Deterministic, so importing twice gives the same number. Seeded people use 1000000xx.
 */
export function sandboxNid(personId: string): string {
  const m = /^(?:DEMO-)?PERSON-(\d{1,8})$/.exec(personId);
  if (!m) throw new Error(`Not a sandbox person id: ${personId}`);
  return `8${m[1].padStart(8, '0')}`;
}

const kh = (s: string) => s.normalize('NFC').replace(/\s+/g, '').trim();
const en = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
const COMMUNE_TYPES = new Set(['COMMUNE', 'SANGKAT']);
const DISTRICT_TYPES = new Set(['DISTRICT', 'KHAN', 'KRONG', 'SROK']);

const sameName = (a: OurArea, b: SbxGeoArea) => kh(a.nameKh) === kh(b.name_kh) || en(a.nameEn) === en(b.name_en);

export interface AreaMatch {
  provinceCode: string;
  districtCode: string;
  communeCode: string;
  villageCode: string;
  /** The sandbox gave only the commune, so the village is our first village in it. */
  villageAssumed: boolean;
}

/**
 * Find our commune for a sandbox area. `chain` is the sandbox area and its parents, narrowest first
 * (village?, commune, district, province). Names are compared in Khmer first (the sandbox spells Wat Phnom where our
 * list says Voat Phnum, but both are សង្កាត់វត្តភ្នំ), then in Latin; a same-named commune elsewhere is told apart by its
 * district. Null when no commune of ours matches.
 */
export function matchArea(chain: SbxGeoArea[], ours: OurArea[]): AreaMatch | null {
  const village = chain.find((a) => a.level === 'VILLAGE');
  const commune = chain.find((a) => a.level === 'COMMUNE');
  const district = chain.find((a) => a.level === 'DISTRICT');
  if (!commune) return null;
  const byCode = new Map(ours.map((a) => [a.code, a]));
  let candidates = ours.filter((a) => COMMUNE_TYPES.has(a.type) && sameName(a, commune));
  if (candidates.length > 1 && district) {
    const inDistrict = candidates.filter((c) => {
      const d = c.parentCode ? byCode.get(c.parentCode) : undefined;
      return d && DISTRICT_TYPES.has(d.type) && sameName(d, district);
    });
    if (inDistrict.length) candidates = inDistrict;
  }
  const c = candidates[0];
  if (!c) return null;
  const villages = ours.filter((a) => a.type === 'VILLAGE' && a.parentCode === c.code).sort((a, b) => a.code.localeCompare(b.code));
  const named = village ? villages.find((v) => sameName(v, village)) : undefined;
  const v = named ?? villages[0];
  if (!v) return null;
  return { provinceCode: c.code.slice(0, 2), districtCode: c.code.slice(0, 4), communeCode: c.code, villageCode: v.code, villageAssumed: !named };
}

/** Age in whole years on a date (both YYYY-MM-DD). */
export function ageOn(dob: string, on: string): number {
  const [y1, m1, d1] = dob.split('-').map(Number);
  const [y2, m2, d2] = on.split('-').map(Number);
  return y2 - y1 - (m2 < m1 || (m2 === m1 && d2 < d1) ? 1 : 0);
}

export interface Parents {
  mother: SbxPerson | null;
  father: SbxPerson | null;
  notes: ImportNote[];
}

/**
 * Who the parents are. The sandbox notice names one parent (`parent_id`); they take the slot of their sex. The other
 * parent is not named anywhere, so we take them from the household only when exactly one adult (18+ at the birth) of
 * the other sex lives there who is not recorded as a child of the named parent, and we say so. Otherwise it stays
 * empty for the clerk.
 */
export function resolveParents(notice: SbxBirthNotice, parent: SbxPerson, household: SbxHousehold | null, members: SbxPerson[]): Parents {
  const notes: ImportNote[] = [];
  const isMother = parent.gender === 'F';
  const childrenOfParent = new Set(
    (household?.relationships ?? []).filter((r) => r.related_person_id === parent.id && r.relationship === 'PARENT').map((r) => r.person_id),
  );
  const otherSex = isMother ? 'M' : 'F';
  const candidates = members.filter(
    (m) => m.id !== parent.id && m.id !== notice.child_id && !childrenOfParent.has(m.id) && m.gender === otherSex && ageOn(m.dob, notice.birth_date) >= 18,
  );
  let other: SbxPerson | null = null;
  const role = isMother ? 'father' : 'mother';
  if (candidates.length === 1) {
    other = candidates[0];
    notes.push({
      code: 'OTHER_PARENT_FROM_HOUSEHOLD',
      message: `The notice names only the ${isMother ? 'mother' : 'father'}. The ${role} (${other.full_name ?? other.id}) is the only other adult in the household: please check`,
    });
  } else {
    notes.push({
      code: 'OTHER_PARENT_UNKNOWN',
      message: `The notice names only the ${isMother ? 'mother' : 'father'}, and the household does not show who the ${role} is: the clerk enters them`,
    });
  }
  return isMother ? { mother: parent, father: other, notes } : { mother: other, father: parent, notes };
}

/** The valid national ID card of a person, if any. */
export const validNationalId = (docs: SbxIdentityDocument[], personId: string) =>
  docs.find((d) => d.person_id === personId && d.document_type === 'NATIONAL_ID' && d.status === 'VALID') ?? null;

const addYears = (date: string, years: number) => `${Number(date.slice(0, 4)) + years}${date.slice(4)}`;

/** A sandbox adult as a row of our mock national ID register (place of birth unknown: the clerk sees a warning). */
export function registerRow(p: SbxPerson, card: SbxIdentityDocument, home: AreaMatch) {
  const issued = card.issued_date ?? '2025-01-01';
  return {
    nid: sandboxNid(p.id),
    lastNameKh: p.last_name_kh ?? '',
    firstNameKh: p.first_name_kh ?? '',
    lastNameEn: (p.last_name_en ?? '').toUpperCase(),
    firstNameEn: (p.first_name_en ?? '').toUpperCase(),
    gender: p.gender,
    dob: new Date(`${p.dob}T00:00:00Z`),
    nationality: 'KHM',
    pobVillageCode: null,
    pobVillage: '',
    pobCommune: '',
    pobDistrict: '',
    pobProvince: '',
    pobCountry: '',
    communeCode: home.communeCode,
    residenceVillageCode: home.villageCode,
    issuedDate: new Date(`${issued}T00:00:00Z`),
    expiredDate: new Date(`${addYears(issued, 10)}T00:00:00Z`),
  };
}

/** The draft input (same shape as a notice pulled from our MoH) for a sandbox birth. */
export function draftInput(args: {
  notice: SbxBirthNotice;
  child: SbxPerson;
  motherNid: string | null;
  fatherNid: string | null;
  home: AreaMatch;
  delivery: AreaMatch;
}) {
  const { notice, child, home, delivery } = args;
  return {
    notificationId: sandboxRef(notice.id),
    motherIdNumber: args.motherNid ?? '',
    ...(args.fatherNid ? { fatherIdNumber: args.fatherNid } : {}),
    gender: (child.gender === 'F' ? 'F' : 'M') as 'M' | 'F',
    // The sandbox gives the date only: midnight in Cambodia (UTC+7).
    birthAt: new Date(`${notice.birth_date}T00:00:00+07:00`).toISOString(),
    parentsResidence: { provinceCode: home.provinceCode, districtCode: home.districtCode, communeCode: home.communeCode, villageCode: home.villageCode },
    placeOfDelivery: { hospitalId: `SANDBOX:${notice.facility_id}`, villageCode: delivery.villageCode },
    lastNameKh: child.last_name_kh ?? '',
    firstNameKh: child.first_name_kh ?? '',
    lastNameEn: (child.last_name_en ?? '').toUpperCase(),
    firstNameEn: (child.first_name_en ?? '').toUpperCase(),
  };
}

// ── admin areas from the sandbox (MoP geo-areas), merged into ours at seed time ──
export interface AreaMerge {
  /** Our new rows, parents before children. */
  added: OurArea[];
  /** Sandbox area code (AREA-0003) → our code (120101), for every sandbox area placed. */
  mapped: Map<string, string>;
  /** Communes the sandbox gives no village for: an illustrative "ភូមិ១ / Phum 1" was added to each (code). */
  illustrativeVillages: string[];
  /** Sandbox areas whose parent could not be placed (left out). */
  skipped: string[];
}

const LEVEL_RANK: Record<string, number> = { PROVINCE: 0, DISTRICT: 1, COMMUNE: 2, VILLAGE: 3 };
const TYPES_OF_LEVEL: Record<string, Set<string>> = {
  PROVINCE: new Set(['PROVINCE']),
  DISTRICT: DISTRICT_TYPES,
  COMMUNE: COMMUNE_TYPES,
  VILLAGE: new Set(['VILLAGE']),
};

/**
 * Add the sandbox's areas to ours. A sandbox area that has a namesake (Khmer or Latin) of the same level under the
 * same parent is the same area and keeps our code; any other gets the next free two-digit code under its parent, in
 * the MoP shape (province 2 digits, district 4, commune 6, village 8). The sandbox ids (AREA-00xx) are not MoP codes,
 * so our codes for new areas are illustrative. A commune must have a village (a residence is a village code), so a
 * commune the sandbox gives none for gets an illustrative "Phum 1". Deterministic: same input, same codes.
 */
export function mergeSandboxAreas(ours: OurArea[], sandbox: SbxGeoArea[]): AreaMerge {
  const all = [...ours];
  const added: OurArea[] = [];
  const mapped = new Map<string, string>();
  const skipped: string[] = [];
  const nextCode = (parent: string | null) => {
    const prefix = parent ?? '';
    const used = new Set(all.filter((a) => a.parentCode === parent && a.code.length === prefix.length + 2).map((a) => a.code));
    for (let n = 1; n < 100; n++) {
      const code = `${prefix}${String(n).padStart(2, '0')}`;
      if (!used.has(code)) return code;
    }
    throw new Error(`No free area code under ${parent ?? 'the country'}`);
  };
  const add = (row: OurArea) => {
    all.push(row);
    added.push(row);
    return row;
  };
  const sorted = [...sandbox].filter((a) => a.level in LEVEL_RANK).sort((a, b) => LEVEL_RANK[a.level] - LEVEL_RANK[b.level] || a.code.localeCompare(b.code));
  for (const a of sorted) {
    const parent = a.parent_code ? mapped.get(a.parent_code) : null;
    if (a.parent_code && !parent) {
      skipped.push(a.code);
      continue;
    }
    const parentCode = parent ?? null;
    const same = all.find((x) => TYPES_OF_LEVEL[a.level].has(x.type) && x.parentCode === parentCode && sameName(x, a));
    if (same) {
      mapped.set(a.code, same.code);
      continue;
    }
    const parentRow = parentCode ? all.find((x) => x.code === parentCode) : undefined;
    const type =
      a.level === 'DISTRICT'
        ? parentCode === '12'
          ? 'KHAN'
          : 'DISTRICT'
        : a.level === 'COMMUNE'
          ? parentRow && (parentRow.type === 'KHAN' || parentRow.type === 'KRONG')
            ? 'SANGKAT'
            : 'COMMUNE'
          : a.level;
    const row = add({ code: nextCode(parentCode), type, nameKh: a.name_kh, nameEn: a.name_en, parentCode });
    mapped.set(a.code, row.code);
  }
  const illustrativeVillages: string[] = [];
  for (const communeCode of new Set([...mapped.values()].filter((c) => c.length === 6))) {
    if (all.some((x) => x.type === 'VILLAGE' && x.parentCode === communeCode)) continue;
    const v = add({ code: nextCode(communeCode), type: 'VILLAGE', nameKh: 'ភូមិ១', nameEn: 'Phum 1', parentCode: communeCode });
    illustrativeVillages.push(v.code);
  }
  return { added, mapped, illustrativeVillages, skipped };
}
