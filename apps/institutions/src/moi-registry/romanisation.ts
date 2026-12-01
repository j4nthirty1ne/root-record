/**
 * Simple Khmer → Latin romanisation consistency check.
 * For each name part, the Latin spelling must start with a plausible romanisation of
 * the Khmer initial consonant (UNGEGN/common Cambodian spellings), e.g. ច → CH/C/J,
 * ស → S. It does not try to fully transliterate — it catches swapped, missing or
 * unrelated names (scenario B: Kh "ចាន់ សុភា" typed as Latin "KHAN SOPHEA").
 */
const VOWELS = ['A', 'E', 'I', 'O', 'U'];

const INITIALS: Record<string, string[]> = {
  ក: ['K', 'C', 'G'],
  ខ: ['KH', 'K'],
  គ: ['K', 'G', 'C'],
  ឃ: ['KH', 'K'],
  ង: ['NG', 'N'],
  ច: ['CH', 'C', 'J'],
  ឆ: ['CHH', 'CH'],
  ជ: ['CH', 'J', 'C'],
  ឈ: ['CHH', 'CH', 'J'],
  ញ: ['NH', 'NY', 'N'],
  ដ: ['D'],
  ឋ: ['TH', 'T'],
  ឌ: ['D'],
  ឍ: ['TH', 'T'],
  ណ: ['N'],
  ត: ['T', 'D'],
  ថ: ['TH', 'T'],
  ទ: ['T', 'TH'],
  ធ: ['TH', 'T'],
  ន: ['N'],
  ប: ['B', 'P'],
  ផ: ['PH', 'P'],
  ព: ['P', 'B', 'PH'],
  ភ: ['PH', 'P'],
  ម: ['M'],
  យ: ['Y', 'I'],
  រ: ['R'],
  ល: ['L'],
  វ: ['V', 'W'],
  ស: ['S'],
  ហ: ['H'],
  ឡ: ['L'],
  អ: VOWELS,
};

function expectedInitials(khmerPart: string): string[] | null {
  const first = Array.from(khmerPart)[0];
  if (!first) return null;
  if (INITIALS[first]) return INITIALS[first];
  const cp = first.codePointAt(0)!;
  // Independent vowels ឣ..ឳ
  if (cp >= 0x17a3 && cp <= 0x17b3) return VOWELS;
  return null;
}

export interface RomanisationMismatch {
  position: number;
  khmer: string;
  latin: string | null;
  expectedStart: string[];
}

export function checkRomanisation(nameKh: string, nameLatin: string): { ok: boolean; mismatches: RomanisationMismatch[] } {
  const kh = nameKh.trim().split(/\s+/).filter(Boolean);
  const la = nameLatin.trim().toUpperCase().split(/\s+/).filter(Boolean);
  const mismatches: RomanisationMismatch[] = [];
  const n = Math.max(kh.length, la.length);
  for (let i = 0; i < n; i++) {
    const k = kh[i];
    const l = la[i] ?? null;
    if (!k) {
      mismatches.push({ position: i, khmer: '', latin: l, expectedStart: [] });
      continue;
    }
    const expected = expectedInitials(k) ?? [];
    if (!l || (expected.length > 0 && !expected.some((e) => l.startsWith(e)))) {
      mismatches.push({ position: i, khmer: k, latin: l, expectedStart: expected });
    }
  }
  return { ok: mismatches.length === 0, mismatches };
}
