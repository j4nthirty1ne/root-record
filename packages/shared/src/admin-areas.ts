/**
 * Administrative areas (Ministry of Planning list, 2023): province → district → commune → village.
 * A district can be a ស្រុក (DISTRICT), ខណ្ឌ (KHAN) or ក្រុង (KRONG); a commune a ឃុំ (COMMUNE) or
 * សង្កាត់ (SANGKAT). The specific type is kept; `areaLevel` groups them into the four levels.
 */
export const AREA_LEVELS = ['PROVINCE', 'DISTRICT', 'COMMUNE', 'VILLAGE'] as const;
export type AreaLevel = (typeof AREA_LEVELS)[number];

export const AREA_TYPES_BY_LEVEL: Record<AreaLevel, readonly string[]> = {
  PROVINCE: ['PROVINCE'],
  DISTRICT: ['DISTRICT', 'KHAN', 'KRONG'],
  COMMUNE: ['COMMUNE', 'SANGKAT'],
  VILLAGE: ['VILLAGE'],
};

export const AREA_TYPES = Object.values(AREA_TYPES_BY_LEVEL).flat();

/** The level (province/district/commune/village) of a specific area type, or null if unknown. */
export function areaLevel(type: string): AreaLevel | null {
  return AREA_LEVELS.find((l) => AREA_TYPES_BY_LEVEL[l].includes(type)) ?? null;
}

/** The parent level of a level (null for a province). */
export function parentLevel(level: AreaLevel): AreaLevel | null {
  const i = AREA_LEVELS.indexOf(level);
  return i > 0 ? AREA_LEVELS[i - 1] : null;
}

/**
 * Title of the official who signs a birth certificate copy, from the type of the issuing commune:
 * a ឃុំ (COMMUNE) is headed by the មេឃុំ, a សង្កាត់ (SANGKAT) by the ចៅសង្កាត់; "ស្តីទី" is appended for an acting chief.
 */
export function registrarTitle(communeType: string, acting = false): { kh: string; en: string } {
  if (communeType !== 'COMMUNE' && communeType !== 'SANGKAT') {
    throw new Error(`registrarTitle: "${communeType}" is not a commune or sangkat`);
  }
  const kh = communeType === 'SANGKAT' ? 'ចៅសង្កាត់' : 'មេឃុំ';
  return { kh: acting ? `${kh}ស្តីទី` : kh, en: acting ? 'Commune/Sangkat chief (acting)' : 'Commune/Sangkat chief' };
}

/** Country written on a place in Cambodia. A place abroad has another country and no village code. */
export const CAMBODIA_KH = 'កម្ពុជា';

export interface AreaRef {
  code: string;
  type: string;
  parentCode: string | null;
}

/** A village with its commune, district and province, as admin codes (Ministry of Planning list). */
export interface AdminCodes {
  provinceCode: string;
  districtCode: string;
  communeCode: string;
  villageCode: string;
}

/** The admin codes of a village chain. */
export function adminCodesOf(c: AreaChain): AdminCodes {
  return { provinceCode: c.province.code, districtCode: c.district.code, communeCode: c.commune.code, villageCode: c.village.code };
}

export interface AreaChain<A extends AreaRef = AreaRef> {
  province: A;
  district: A;
  commune: A;
  village: A;
}

/**
 * Walk a village code up to its province. Returns null unless the code is a village whose parents are,
 * in order, a commune, a district and a province.
 */
export function villageChain<A extends AreaRef>(areas: ReadonlyMap<string, A>, villageCode: string | null | undefined): AreaChain<A> | null {
  const village = villageCode ? areas.get(villageCode) : undefined;
  if (!village || areaLevel(village.type) !== 'VILLAGE') return null;
  const commune = village.parentCode ? areas.get(village.parentCode) : undefined;
  if (!commune || areaLevel(commune.type) !== 'COMMUNE') return null;
  const district = commune.parentCode ? areas.get(commune.parentCode) : undefined;
  if (!district || areaLevel(district.type) !== 'DISTRICT') return null;
  const province = district.parentCode ? areas.get(district.parentCode) : undefined;
  if (!province || areaLevel(province.type) !== 'PROVINCE' || province.parentCode) return null;
  return { province, district, commune, village };
}

/** The area and its parents, from the province down. Empty when the code is unknown. */
export function areaPath<A extends AreaRef>(areas: ReadonlyMap<string, A>, code: string): A[] {
  const path: A[] = [];
  const seen = new Set<string>();
  for (let a = areas.get(code); a && !seen.has(a.code); a = a.parentCode ? areas.get(a.parentCode) : undefined) {
    seen.add(a.code);
    path.unshift(a);
  }
  return path;
}
