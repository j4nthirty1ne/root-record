import {
  addYears,
  ageInYears,
  canonicalRequest,
  generateEd25519KeyPair,
  formatKhmerLongDate,
  khmerDigits,
  levenshtein,
  parseClientId,
  registrarTitle,
  describePick,
  intersectPaths,
  pickFields,
  pickPaths,
  signEd25519,
  signJwt,
  verifyEd25519,
  verifyJwt,
} from './index';

describe('crypto', () => {
  const keys = generateEd25519KeyPair();
  const other = generateEd25519KeyPair();

  it('signs and verifies Ed25519', () => {
    const sig = signEd25519(keys.privateKey, 'hello');
    expect(verifyEd25519(keys.publicKey, 'hello', sig)).toBe(true);
    expect(verifyEd25519(keys.publicKey, 'hellO', sig)).toBe(false);
    expect(verifyEd25519(other.publicKey, 'hello', sig)).toBe(false);
  });

  it('rejects non-canonical base64url signatures (padding-bit malleability)', () => {
    const sig = signEd25519(keys.privateKey, 'hello');
    const last = sig.slice(-1);
    // 64-byte signature → last char carries 2 data bits + 4 padding bits; flipping a padding bit decodes to the same bytes
    const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
    const sibling = alphabet[alphabet.indexOf(last) ^ 1]!;
    expect(Buffer.from(sig.slice(0, -1) + sibling, 'base64url').equals(Buffer.from(sig, 'base64url'))).toBe(true);
    expect(verifyEd25519(keys.publicKey, 'hello', sig.slice(0, -1) + sibling)).toBe(false);
  });

  it('canonical request changes with the body', () => {
    const base = { method: 'get', path: '/x', requestId: 'r', timestamp: 't', client: 'c', body: '' };
    expect(canonicalRequest(base)).not.toEqual(canonicalRequest({ ...base, body: '{}' }));
  });

  it('verifies JWT signature and expiry', () => {
    const now = Math.floor(Date.now() / 1000);
    const token = signJwt({ sub: 'x', exp: now + 60 }, keys.privateKey);
    expect(verifyJwt(token, keys.publicKey)).toEqual({ ok: true, claims: { sub: 'x', exp: now + 60 } });
    expect(verifyJwt(token, other.publicKey)).toEqual({ ok: false, reason: 'BAD_SIGNATURE' });
    expect(verifyJwt(token, keys.publicKey, now + 61)).toEqual({ ok: false, reason: 'EXPIRED' });
    const [h, , s] = token.split('.');
    const forged = `${h}.${Buffer.from(JSON.stringify({ sub: 'y', exp: now + 60 })).toString('base64url')}.${s}`;
    expect(verifyJwt(forged, keys.publicKey)).toEqual({ ok: false, reason: 'BAD_SIGNATURE' });
  });
});

describe('helpers', () => {
  it('computes ages on birthdays', () => {
    expect(ageInYears('2011-11-25', '2026-11-25')).toBe(15);
    expect(ageInYears('2011-11-26', '2026-11-25')).toBe(14);
    expect(addYears('2024-02-29', -1)).toBe('2023-02-28');
  });

  it('formats a certificate date of birth in Khmer (weekday, day, solar month, year; Khmer numerals)', () => {
    expect(formatKhmerLongDate('2020-10-23')).toBe('ថ្ងៃសុក្រ ទី២៣ ខែតុលា ឆ្នាំ២០២០');
    expect(formatKhmerLongDate('2026-01-04')).toBe('ថ្ងៃអាទិត្យ ទី៤ ខែមករា ឆ្នាំ២០២៦');
    expect(formatKhmerLongDate('2024-02-29')).toBe('ថ្ងៃព្រហស្បតិ៍ ទី២៩ ខែកុម្ភៈ ឆ្នាំ២០២៤');
    expect(khmerDigits('01/2026')).toBe('០១/២០២៦');
    expect(() => formatKhmerLongDate('23/10/2020')).toThrow();
  });

  it('registrar title follows the type of the issuing commune', () => {
    expect(registrarTitle('COMMUNE')).toEqual({ kh: 'មេឃុំ', en: 'Commune/Sangkat chief' });
    expect(registrarTitle('SANGKAT')).toEqual({ kh: 'ចៅសង្កាត់', en: 'Commune/Sangkat chief' });
    expect(registrarTitle('COMMUNE', true).kh).toBe('មេឃុំស្តីទី');
    expect(registrarTitle('SANGKAT', true)).toEqual({ kh: 'ចៅសង្កាត់ស្តីទី', en: 'Commune/Sangkat chief (acting)' });
    expect(() => registrarTitle('VILLAGE')).toThrow();
  });

  it('levenshtein works on Latin and Khmer', () => {
    expect(levenshtein('TEP CHANMONEY', 'TEP CHANMONY')).toBe(1);
    expect(levenshtein('សុខ', 'សុខា')).toBe(1);
  });

  it('pickPaths keeps whole fields or single keys of a parent', () => {
    const rec = { kidc: '1', dob: 'd', father: { lastNameKh: 'ក', idNumber: '9' }, mother: null };
    expect(pickPaths(rec, ['kidc', 'father.lastNameKh', 'mother.lastNameKh'])).toEqual({ kidc: '1', father: { lastNameKh: 'ក' }, mother: null });
    expect(pickPaths(rec, ['father'])).toEqual({ father: { lastNameKh: 'ក', idNumber: '9' } });
    expect(pickPaths(rec, ['nope', 'nope.x'])).toEqual({});
  });

  it('intersectPaths is a tree intersection', () => {
    expect(intersectPaths(['father', 'dob'], ['father.idNumber', 'kidc'])).toEqual(['father.idNumber']);
    expect(intersectPaths(['father.lastNameKh'], ['father', 'mother'])).toEqual(['father.lastNameKh']);
    expect(intersectPaths(['dob'], ['dob'])).toEqual(['dob']);
  });

  it('describePick lists partly released parents by key', () => {
    const rec = { kidc: '1', dob: 'd', father: { lastNameKh: 'ក', idNumber: '9' } };
    expect(describePick(rec, pickPaths(rec, ['kidc', 'father.lastNameKh']))).toEqual({
      returned: ['kidc', 'father.lastNameKh'],
      stripped: ['dob', 'father.idNumber'],
    });
  });

  it('pickFields keeps only listed keys', () => {
    expect(pickFields({ a: 1, b: 2, c: 3 }, ['a', 'c', 'z'])).toEqual({ a: 1, c: 3 });
  });

  it('parses X-Road client ids', () => {
    expect(parseClientId('CAMBODIA/GOV/MOEYS/SIS')).toEqual({
      instance: 'CAMBODIA',
      memberClass: 'GOV',
      member: 'MOEYS',
      subsystem: 'SIS',
    });
    expect(parseClientId('CAMBODIA/GOV/MOEYS')).toBeNull();
  });
});
