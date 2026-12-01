import { format, fromGregorian } from '@thyrith/momentkh';

/**
 * Khmer lunar (chhankitek) birth date, auto-computed from the Gregorian date of birth
 * with @thyrith/momentkh (npm "momentkh" does not exist under that name).
 * Computed at local noon so the lunar day is unambiguous.
 */
export function computeLunarDate(dateOfBirth: string): string {
  const [y, m, d] = dateOfBirth.split('-').map(Number) as [number, number, number];
  try {
    return format(fromGregorian(y, m, d, 12, 0, 0));
  } catch {
    // Defensive fallback; should not happen for valid dates.
    return `UNAVAILABLE(${dateOfBirth})`;
  }
}
