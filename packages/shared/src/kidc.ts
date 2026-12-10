import { randomInt } from 'node:crypto';

/**
 * KIDC (prototype): Khmer Identification Code, following the National Strategic Plan on
 * Identification (NSPI) 2017–2026.
 *
 *   R NNNNNNNN C   10 digits, no separators
 *   R  reserved digit: 1 = citizen, 9 = foreigner
 *   N  8 random digits (no commune, year or sequence inside the ID)
 *   C  Modulus 11 check digit over the first 9 digits
 *
 * Check digit: weights 10, 9, …, 2 over R and the 8 random digits, C = (11 − sum mod 11) mod 11.
 * When that gives 10 the number cannot be written as one digit, so the random part is drawn again.
 * Uniqueness ("never reused") is enforced by the issuer (MOI keeps a register of every KIDC issued).
 */

export const KIDC_LENGTH = 10;
export const KIDC_PREFIX = { citizen: '1', foreigner: '9' } as const;
export type KidcKind = keyof typeof KIDC_PREFIX;

const WEIGHTS = [10, 9, 8, 7, 6, 5, 4, 3, 2] as const;
const KIDC_RE = /^[19]\d{9}$/;

/** Mod 11 check value for the first 9 digits: 0–9, or 10 when no single check digit exists. */
export function kidcCheckValue(first9: string): number {
  if (!/^\d{9}$/.test(first9)) throw new Error('kidcCheckValue expects exactly 9 digits');
  let sum = 0;
  for (let i = 0; i < 9; i++) sum += Number(first9[i]) * WEIGHTS[i]!;
  return (11 - (sum % 11)) % 11;
}

/** Eight random digits (cryptographically random). */
export function randomKidcBody(): string {
  return String(randomInt(0, 100_000_000)).padStart(8, '0');
}

/**
 * New KIDC. `randomBody` is injectable for tests; it must return 8 digits.
 * Bodies whose Mod 11 check value is 10 are discarded and drawn again.
 */
export function generateKidc(kind: KidcKind = 'citizen', randomBody: () => string = randomKidcBody): string {
  const prefix = KIDC_PREFIX[kind];
  for (let attempt = 0; attempt < 1000; attempt++) {
    const body = randomBody();
    if (!/^\d{8}$/.test(body)) throw new Error('randomBody must return exactly 8 digits');
    const check = kidcCheckValue(prefix + body);
    if (check === 10) continue;
    return `${prefix}${body}${check}`;
  }
  throw new Error('Could not generate a KIDC (random source keeps producing check value 10)');
}

/** 10 digits, reserved digit 1 or 9, and a correct Mod 11 check digit. */
export function isValidKidc(value: unknown): value is string {
  if (typeof value !== 'string' || !KIDC_RE.test(value)) return false;
  const check = kidcCheckValue(value.slice(0, 9));
  return check !== 10 && check === Number(value[9]);
}

export function kidcKind(kidc: string): KidcKind | null {
  if (!isValidKidc(kidc)) return null;
  return kidc[0] === KIDC_PREFIX.foreigner ? 'foreigner' : 'citizen';
}
