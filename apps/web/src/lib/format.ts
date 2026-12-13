const KH_DIGITS = ['០', '១', '២', '៣', '៤', '៥', '៦', '៧', '៨', '៩'];
const KH_MONTHS = ['មករា', 'កុម្ភៈ', 'មីនា', 'មេសា', 'ឧសភា', 'មិថុនា', 'កក្កដា', 'សីហា', 'កញ្ញា', 'តុលា', 'វិច្ឆិកា', 'ធ្នូ'];
const EN_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function khmerDigits(s: string | number): string {
  return String(s).replace(/[0-9]/g, (d) => KH_DIGITS[Number(d)]!);
}

export interface FormatPrefs {
  lang: 'km' | 'en';
  khmerNumerals: boolean;
}

export function num(n: string | number, p: FormatPrefs): string {
  return p.khmerNumerals ? khmerDigits(n) : String(n);
}

/** YYYY-MM-DD (or ISO datetime) → "25 វិច្ឆិកា 2026" / "25 Nov 2026". */
export function formatDate(value: string | null | undefined, p: FormatPrefs): string {
  if (!value) return '—';
  const [y, m, d] = value.slice(0, 10).split('-').map(Number) as [number, number, number];
  if (!y || !m || !d) return value;
  const s = p.lang === 'km' ? `${d} ${KH_MONTHS[m - 1]} ${y}` : `${d} ${EN_MONTHS[m - 1]} ${y}`;
  return p.khmerNumerals ? khmerDigits(s) : s;
}

export function formatTime(value: string | null | undefined, p: FormatPrefs): string {
  if (!value) return '—';
  const t = new Date(value).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  return p.khmerNumerals ? khmerDigits(t) : t;
}

export function ageFrom(dob: string): number {
  const [by, bm, bd] = dob.split('-').map(Number) as [number, number, number];
  const now = new Date(Date.now() + 7 * 3600_000); // Cambodia date
  let age = now.getUTCFullYear() - by;
  if (now.getUTCMonth() + 1 < bm || (now.getUTCMonth() + 1 === bm && now.getUTCDate() < bd)) age -= 1;
  return age;
}

/** Local datetime-input value for "now minus N minutes". */
export function localDateTimeInput(minutesAgo = 5, from: Date = new Date()): string {
  const d = new Date(from.getTime() - minutesAgo * 60_000);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/**
 * KIDC (prototype, NSPI 2017–2026): reserved digit (1 citizen, 9 foreigner) + 8 random digits +
 * Mod 11 check digit (weights 10..2). Mirrors isValidKidc() in packages/shared, which the web app
 * does not import (it is Node-only).
 */
export const ROOT_ID_RE = /^[19]\d{9}$/;

export function isValidKidc(value: string): boolean {
  if (!ROOT_ID_RE.test(value)) return false;
  let sum = 0;
  for (let i = 0; i < 9; i++) sum += Number(value[i]) * (10 - i);
  const check = (11 - (sum % 11)) % 11;
  return check !== 10 && check === Number(value[9]);
}

/** QR payload on the child's record card ("Root record" on the parent's phone). */
export const kidcQrPayload = (kidc: string) => `KIDC:${kidc}`;

/**
 * Accepts a raw KIDC, the record-card QR payload ("KIDC:1760895687"), a grouped number
 * ("1 7608 9568 7") or a text that contains one. Only codes with a valid check digit are returned.
 */
export function extractRootRecordId(text: string): string | null {
  const t = text.trim().toUpperCase();
  const compact = t.replace(/^KIDC:/, '').replace(/[\s-]/g, '');
  if (isValidKidc(compact)) return compact;
  for (const m of t.matchAll(/(?<!\d)[19]\d{9}(?!\d)/g)) if (isValidKidc(m[0])) return m[0];
  return null;
}

/** Accepts a verify token or a URL with ?code= / /verify/<token>. */
export function extractVerifyCode(text: string): string {
  const t = text.trim();
  try {
    const u = new URL(t);
    return u.searchParams.get('code') ?? u.pathname.split('/').filter(Boolean).pop() ?? t;
  } catch {
    return t;
  }
}
