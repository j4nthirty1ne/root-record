import { generateKidc, isValidKidc, kidcCheckValue, kidcKind } from './kidc';
import { maskRootRecordId } from './records';

/** Returns the given 8-digit bodies in order (for deterministic tests). */
const sequence = (...bodies: string[]) => {
  const queue = [...bodies];
  const fn = jest.fn(() => {
    const next = queue.shift();
    if (next === undefined) throw new Error('random source exhausted');
    return next;
  });
  return fn;
};

describe('KIDC Mod 11 check digit', () => {
  it('weights 10..2 over the first 9 digits, check = (11 - sum mod 11) mod 11', () => {
    // 1·10 + 6·2 = 22 → 22 mod 11 = 0 → check 0
    expect(kidcCheckValue('100000006')).toBe(0);
    // 1·10 + 2·2 = 14 → 3 → check 8
    expect(kidcCheckValue('100000002')).toBe(8);
    // 10+18+24+28+30+30+28+24+18 = 210 → 1 → check 10 (no single digit)
    expect(kidcCheckValue('123456789')).toBe(10);
    // 1·10 + 1·2 = 12 → 1 → check 10
    expect(kidcCheckValue('100000001')).toBe(10);
  });

  it('rejects input that is not exactly 9 digits', () => {
    expect(() => kidcCheckValue('12345678')).toThrow();
    expect(() => kidcCheckValue('12345678a')).toThrow();
  });
});

describe('generateKidc', () => {
  it('builds reserved digit + 8 random digits + check digit', () => {
    expect(generateKidc('citizen', sequence('00000002'))).toBe('1000000028');
    expect(generateKidc('foreigner', sequence('00000002'))).toMatch(/^900000002\d$/);
  });

  it('draws the random part again when Mod 11 gives 10', () => {
    const random = sequence('00000001', '23456789', '00000006'); // 1+00000001 → 10, 1+23456789 → 10, then 0
    expect(generateKidc('citizen', random)).toBe('1000000060');
    expect(random).toHaveBeenCalledTimes(3);
  });

  it('only ever produces valid, 10-digit codes', () => {
    for (let i = 0; i < 2000; i++) {
      const c = generateKidc();
      expect(c).toMatch(/^1\d{9}$/);
      expect(isValidKidc(c)).toBe(true);
    }
    expect(kidcKind(generateKidc('foreigner'))).toBe('foreigner');
  });

  it('contains no commune, year or sequence (two calls differ)', () => {
    const seen = new Set(Array.from({ length: 200 }, () => generateKidc()));
    expect(seen.size).toBe(200);
  });

  it('refuses a random source that does not return 8 digits', () => {
    expect(() => generateKidc('citizen', () => '123')).toThrow();
  });
});

describe('isValidKidc', () => {
  it('accepts correct codes', () => {
    expect(isValidKidc('1000000060')).toBe(true);
    expect(isValidKidc('1000000028')).toBe(true);
    expect(kidcKind('1000000060')).toBe('citizen');
  });

  it('rejects a wrong check digit, one changed digit and swapped neighbours', () => {
    expect(isValidKidc('1000000061')).toBe(false);
    expect(isValidKidc('1000000160')).toBe(false);
    expect(isValidKidc('1760895687')).toBe(true);
    expect(isValidKidc('1706895687')).toBe(false); // 6 and 0 transposed
  });

  it('rejects a body whose check value would be 10, whatever the last digit', () => {
    for (let d = 0; d <= 9; d++) expect(isValidKidc(`123456789${d}`)).toBe(false);
  });

  it('rejects other reserved digits, lengths and formats', () => {
    expect(isValidKidc('2000000020')).toBe(false); // reserved digit must be 1 or 9
    expect(isValidKidc('100000006')).toBe(false);
    expect(isValidKidc('10000000600')).toBe(false);
    expect(isValidKidc('KH-120101-2020-000001')).toBe(false);
    expect(isValidKidc(' 1000000060')).toBe(false);
    expect(isValidKidc(1000000060)).toBe(false);
    expect(isValidKidc(null)).toBe(false);
  });
});

describe('maskRootRecordId', () => {
  it('keeps only the reserved digit and the last three digits', () => {
    expect(maskRootRecordId('1760895687')).toBe('1••••••687');
    expect(maskRootRecordId(null)).toBeNull();
  });
});
