import { BIRTH_SIGNAL_FIELDS, fieldDiff, NOTICE_REF_PATTERN, routeForBirth, unclaimedAlert } from './birth-request';

describe('Confirmed Flow 1 (shared rules)', () => {
  it('the birth signal has three fields, none of them personal', () => {
    expect([...BIRTH_SIGNAL_FIELDS]).toEqual(['noticeRef', 'residenceCommuneCode', 'birthDate']);
  });

  it('notice references look like BN- and 8 characters', () => {
    expect(NOTICE_REF_PATTERN.test('BN-RDY00001')).toBe(true);
    expect(NOTICE_REF_PATTERN.test('BN-123')).toBe(false);
    expect(NOTICE_REF_PATTERN.test('100000004')).toBe(false);
  });

  it('within 30 days: online request; later: late registration', () => {
    expect(routeForBirth('2026-12-10', '2026-12-12')).toBe('ONLINE_REQUEST');
    expect(routeForBirth('2026-11-12', '2026-12-12')).toBe('ONLINE_REQUEST');
    expect(routeForBirth('2026-11-11', '2026-12-12')).toBe('LATE_REGISTRATION');
  });

  it('unclaimed 20 days or more: highlighted with a reminder; over 30: late', () => {
    expect(unclaimedAlert('2026-11-23', '2026-12-12')).toEqual({ daysSinceBirth: 19, remind: false, late: false });
    expect(unclaimedAlert('2026-11-22', '2026-12-12')).toEqual({ daysSinceBirth: 20, remind: true, late: false });
    expect(unclaimedAlert('2026-11-01', '2026-12-12')).toEqual({ daysSinceBirth: 41, remind: true, late: true });
  });

  it('the diff lists only changed fields, old → new', () => {
    const before: { a: string; b: number; c: string | null } = { a: 'x', b: 1, c: null };
    expect(fieldDiff(before, { a: 'x', b: 2, c: 'new' }, ['a', 'b', 'c'])).toEqual([
      { field: 'b', old: 1, new: 2 },
      { field: 'c', old: null, new: 'new' },
    ]);
    expect(fieldDiff(before, { ...before }, ['a', 'b', 'c'])).toEqual([]);
  });
});
