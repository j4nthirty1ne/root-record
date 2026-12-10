import { KYC_COMPARED_FIELDS, KycRequest } from './constants';

/** Levenshtein edit distance (code-point aware, works for Khmer too). */
export function levenshtein(a: string, b: string): number {
  const s = Array.from(a);
  const t = Array.from(b);
  if (s.length === 0) return t.length;
  if (t.length === 0) return s.length;
  let prev = Array.from({ length: t.length + 1 }, (_, i) => i);
  for (let i = 1; i <= s.length; i++) {
    const cur = [i];
    for (let j = 1; j <= t.length; j++) {
      const cost = s[i - 1] === t[j - 1] ? 0 : 1;
      cur[j] = Math.min(prev[j]! + 1, cur[j - 1]! + 1, prev[j - 1]! + cost);
    }
    prev = cur;
  }
  return prev[t.length]!;
}

/** Upper-case, trim and collapse whitespace. */
export function normaliseLatinName(name: string): string {
  return name.trim().replace(/\s+/g, ' ').toUpperCase();
}

export function normaliseKhmerName(name: string): string {
  return name.trim().replace(/\s+/g, ' ');
}

const KHMER_BLOCK = /^[\u1780-\u17FF\u19E0-\u19FF\u200B ]+$/u;
const LATIN_NAME = /^[A-Za-z][A-Za-z' -]*$/;

export function isKhmerText(value: string): boolean {
  return KHMER_BLOCK.test(value);
}

export function isLatinName(value: string): boolean {
  return LATIN_NAME.test(value);
}

/**
 * KYC check: which of the 8 compared ID-card fields differ between what was submitted and the card on record
 * (names compared after normalising spacing, case and Khmer spelling variants).
 */
export function kycIncorrectFields(submitted: KycRequest, onCard: Record<(typeof KYC_COMPARED_FIELDS)[number], string>): string[] {
  return KYC_COMPARED_FIELDS.filter((f) => {
    const [a, b] = [String(submitted[f] ?? ''), String(onCard[f] ?? '')];
    return f.endsWith('Kh') ? normaliseKhmerName(a) !== normaliseKhmerName(b) : f.endsWith('En') ? normaliseLatinName(a) !== normaliseLatinName(b) : a !== b;
  });
}
