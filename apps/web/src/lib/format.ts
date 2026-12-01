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
export function localDateTimeInput(minutesAgo = 5): string {
  const d = new Date(Date.now() - minutesAgo * 60_000);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export const ROOT_ID_RE = /^KH-\d{6}-\d{4}-\d{6}$/;

/** Accepts a raw rootRecordId, or a text that contains one. */
export function extractRootRecordId(text: string): string | null {
  const m = /KH-\d{6}-\d{4}-\d{6}/.exec(text.trim().toUpperCase());
  return m ? m[0] : null;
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
