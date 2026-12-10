import { ICT_OFFSET_MINUTES } from './constants';

/** Calendar date (YYYY-MM-DD) of an instant in Cambodia local time. */
export function toIctDateString(value: Date | string): string {
  const ms = typeof value === 'string' ? Date.parse(value) : value.getTime();
  return new Date(ms + ICT_OFFSET_MINUTES * 60_000).toISOString().slice(0, 10);
}

export function todayIct(now = new Date()): string {
  return toIctDateString(now);
}

/** YYYY-MM-DD for a Date that represents a calendar date (UTC midnight, e.g. Postgres DATE). */
export function dateOnly(value: Date): string {
  return value.toISOString().slice(0, 10);
}

/** Parse YYYY-MM-DD as UTC midnight (how Prisma stores @db.Date). */
export function parseDateOnly(value: string): Date {
  return new Date(`${value}T00:00:00.000Z`);
}

const KH_DIGITS = ['០', '១', '២', '៣', '៤', '៥', '៦', '៧', '៨', '៩'];
/** Sunday first, like Date.getUTCDay(). */
const KH_WEEKDAYS = ['អាទិត្យ', 'ច័ន្ទ', 'អង្គារ', 'ពុធ', 'ព្រហស្បតិ៍', 'សុក្រ', 'សៅរ៍'];
const KH_SOLAR_MONTHS = ['មករា', 'កុម្ភៈ', 'មីនា', 'មេសា', 'ឧសភា', 'មិថុនា', 'កក្កដា', 'សីហា', 'កញ្ញា', 'តុលា', 'វិច្ឆិកា', 'ធ្នូ'];

/** Western digits → Khmer numerals (other characters unchanged). */
export function khmerDigits(value: string | number): string {
  return String(value).replace(/[0-9]/g, (d) => KH_DIGITS[Number(d)]!);
}

/**
 * A solar date as written on the certificate copy, with Khmer numerals:
 * 2020-10-23 → "ថ្ងៃសុក្រ ទី២៣ ខែតុលា ឆ្នាំ២០២០". The lunar date is never part of it.
 */
export function formatKhmerLongDate(isoDate: string): string {
  if (!isIsoDate(isoDate)) throw new Error(`formatKhmerLongDate: "${isoDate}" is not YYYY-MM-DD`);
  const [y, m, d] = isoDate.split('-').map(Number) as [number, number, number];
  const weekday = KH_WEEKDAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()]!;
  return `ថ្ងៃ${weekday} ទី${khmerDigits(d)} ខែ${KH_SOLAR_MONTHS[m - 1]!} ឆ្នាំ${khmerDigits(y)}`;
}

export function isIsoDate(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`));
}

/** Completed years between a birth date and a reference date (both YYYY-MM-DD). */
export function ageInYears(dateOfBirth: string, at: string = todayIct()): number {
  const [by, bm, bd] = dateOfBirth.split('-').map(Number) as [number, number, number];
  const [ay, am, ad] = at.split('-').map(Number) as [number, number, number];
  let age = ay - by;
  if (am < bm || (am === bm && ad < bd)) age -= 1;
  return age;
}

/** Shift a YYYY-MM-DD date by whole years (Feb 29 → Feb 28 when needed). */
export function addYears(date: string, years: number): string {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  const target = new Date(Date.UTC(y + years, m - 1, d));
  if (target.getUTCMonth() !== m - 1) target.setUTCDate(0);
  return target.toISOString().slice(0, 10);
}

export function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);
}
