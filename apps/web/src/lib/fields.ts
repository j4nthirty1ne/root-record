import { useTranslation } from 'react-i18next';

/** A key with no label yet, never shown raw: `subjectNid` → "Subject nid". */
const humanise = (k: string) => {
  const words = k.replace(/[_-]+/g, ' ').replace(/([a-z0-9])([A-Z])/g, '$1 $2').trim().toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
};

/**
 * Label for a record field or a dotted path into a parent: `mother.lastNameKh` → "Mother · Family name (Khmer)".
 * (i18next treats dots as nesting, so paths cannot be looked up as keys directly.)
 */
export function useFieldLabel(): (path: string) => string {
  const { t, i18n } = useTranslation();
  const one = (k: string) => (i18n.exists(`fields.${k}`) ? t(`fields.${k}`) : humanise(k));
  return (path) => path.split('.').map(one).join(' · ');
}

export const fullNameKh = (p: { lastNameKh?: string | null; firstNameKh?: string | null } | null | undefined) =>
  p ? `${p.lastNameKh ?? ''} ${p.firstNameKh ?? ''}`.trim() : '';
export const fullNameEn = (p: { lastNameEn?: string | null; firstNameEn?: string | null } | null | undefined) =>
  p ? `${p.lastNameEn ?? ''} ${p.firstNameEn ?? ''}`.trim() : '';

export interface PlaceLike {
  village?: string | null;
  commune?: string | null;
  district?: string | null;
  province?: string | null;
  country?: string | null;
}

/** "ភូមិ៣, សង្កាត់វត្តភ្នំ, ខណ្ឌដូនពេញ, រាជធានីភ្នំពេញ" (empty parts skipped). */
export const placeText = (p: PlaceLike | null | undefined, withCountry = false) =>
  p ? [p.village, p.commune, p.district, p.province, withCountry ? p.country : null].filter((x) => x && x.trim()).join(', ') : '';
