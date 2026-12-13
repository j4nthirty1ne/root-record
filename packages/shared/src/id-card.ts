import { addYears } from './dates';
import type { Gender, Place } from './records';

/** National ID numbers are 9 digits (the number printed at the top of the card). */
export const NID_PATTERN = /^\d{9}$/;

/** First cards are issued from this age (the young person applies and consents themself). */
export const NATIONAL_ID_MIN_AGE = 15;

/** A card is valid for ten years from its issue date (fictional fixtures follow the same rule). */
export const NATIONAL_ID_VALIDITY_YEARS = 10;

export function nationalIdExpiry(issuedDate: string): string {
  return addYears(issuedDate, NATIONAL_ID_VALIDITY_YEARS);
}

/** Height on the card, in centimetres (ស.ម). */
export const HEIGHT_CM_RANGE = { min: 100, max: 230 } as const;

/**
 * A national ID card as the register holds it (អត្តសញ្ញាណប័ណ្ណ): the fields printed on the front, plus the
 * three machine-readable lines at the bottom. Photo, fingerprints and signature are not modelled.
 */
export interface NationalIdCard {
  nid: string;
  lastNameKh: string;
  firstNameKh: string;
  lastNameEn: string;
  firstNameEn: string;
  gender: Gender;
  /** yyyy-MM-dd */
  dob: string;
  nationality: string;
  /** កំពស់, in cm (null when not recorded). */
  heightCm: number | null;
  /** ទីកន្លែងកំណើត */
  placeOfBirth: Place;
  /** អាសយដ្ឋាន: the registered residence. */
  address: Place;
  /** ភិនភាគ: visible marks, e.g. a mole or scar (null when none recorded). */
  distinguishingMarks: string | null;
  /** សុពលភាព: yyyy-MM-dd from … to. */
  issuedDate: string;
  expiredDate: string;
  /** Machine-readable zone (ICAO 9303 TD1: three lines of 30 characters). */
  mrz: [string, string, string];
  /** Printed fields a later birth-record correction changed: the card differs from the record (replacement needed). */
  outdatedFields?: string[];
  /** When the first such correction was made (ISO), or null. */
  outdatedSince?: string | null;
}

/** Every field of a card (for the CamDX ACL of the services that return one). */
export const NATIONAL_ID_CARD_FIELDS = [
  'nid',
  'lastNameKh',
  'firstNameKh',
  'lastNameEn',
  'firstNameEn',
  'gender',
  'dob',
  'nationality',
  'heightCm',
  'placeOfBirth',
  'address',
  'distinguishingMarks',
  'issuedDate',
  'expiredDate',
  'mrz',
] as const satisfies readonly (keyof NationalIdCard)[];

/** Not printed: whether a later birth-record correction made the card differ from the record (the holder may see it). */
export const NATIONAL_ID_CARD_STATUS_FIELDS = ['outdatedFields', 'outdatedSince'] as const;

// ── machine-readable zone (ICAO Doc 9303, TD1) ─────────────────────────────
const MRZ_WEIGHTS = [7, 3, 1];

function mrzValue(ch: string): number {
  if (ch >= '0' && ch <= '9') return ch.charCodeAt(0) - 48;
  if (ch >= 'A' && ch <= 'Z') return ch.charCodeAt(0) - 55;
  return 0; // '<' filler
}

/** ICAO 9303 check digit: weights 7, 3, 1 repeating, sum modulo 10. */
export function mrzCheckDigit(field: string): string {
  let sum = 0;
  for (let i = 0; i < field.length; i++) sum += mrzValue(field[i]!) * MRZ_WEIGHTS[i % 3]!;
  return String(sum % 10);
}

const pad = (s: string, n: number) => (s + '<'.repeat(n)).slice(0, n);

/** Latin name → MRZ characters: upper case, accents dropped, spaces and hyphens become '<'. */
function mrzName(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toUpperCase()
    .replace(/['’]/g, '')
    .replace(/[^A-Z]+/g, '<')
    .replace(/^<+|<+$/g, '');
}

/** yyyy-MM-dd → YYMMDD */
const mrzDate = (iso: string) => iso.slice(2, 4) + iso.slice(5, 7) + iso.slice(8, 10);

export interface Td1Input {
  /** e.g. 'ID' (or 'I', padded with '<'). */
  documentCode: string;
  issuingState: string;
  documentNumber: string;
  /** yyyy-MM-dd */
  dob: string;
  sex: 'M' | 'F' | null;
  /** yyyy-MM-dd */
  expiry: string;
  nationality: string;
  surname: string;
  givenNames: string;
}

/** The three 30-character lines of a TD1 card (ID-card size). */
export function td1Mrz(x: Td1Input): [string, string, string] {
  const number = pad(x.documentNumber.toUpperCase(), 9);
  const upper = pad(x.documentCode, 2) + pad(x.issuingState, 3) + number + mrzCheckDigit(number) + pad('', 15);
  const dob = mrzDate(x.dob);
  const expiry = mrzDate(x.expiry);
  const middleStart = dob + mrzCheckDigit(dob) + (x.sex ?? '<') + expiry + mrzCheckDigit(expiry) + pad(x.nationality, 3) + pad('', 11);
  // Composite check: line 1 from the document number on, birth date, expiry date, optional data of line 2.
  const composite = upper.slice(5, 30) + middleStart.slice(0, 7) + middleStart.slice(8, 15) + middleStart.slice(18, 29);
  const middle = middleStart + mrzCheckDigit(composite);
  const name = pad(`${mrzName(x.surname)}<<${mrzName(x.givenNames)}`, 30);
  return [upper, middle, name];
}

/** MRZ of a Cambodian national ID card: document code ID, issuing state KHM. */
export function nationalIdMrz(c: Pick<NationalIdCard, 'nid' | 'dob' | 'gender' | 'expiredDate' | 'nationality' | 'lastNameEn' | 'firstNameEn'>): [string, string, string] {
  return td1Mrz({
    documentCode: 'ID',
    issuingState: 'KHM',
    documentNumber: c.nid,
    dob: c.dob,
    sex: c.gender,
    expiry: c.expiredDate,
    nationality: c.nationality,
    surname: c.lastNameEn,
    givenNames: c.firstNameEn,
  });
}
