import { passportEligibility } from './passport-application';

describe('Flow 4: who may apply for a passport in the portal', () => {
  it('an adult with a birth record, once', () => {
    expect(passportEligibility({ age: 20, hasBirthRecord: true, existing: null })).toEqual({ selectable: true, reason: null });
    expect(passportEligibility({ age: 17, hasBirthRecord: true, existing: null }).reason).toBe('TOO_YOUNG');
    expect(passportEligibility({ age: 40, hasBirthRecord: false, existing: null }).reason).toBe('NO_BIRTH_RECORD');
    expect(passportEligibility({ age: 20, hasBirthRecord: true, existing: 'SENT' }).reason).toBe('ALREADY_APPLIED');
    expect(passportEligibility({ age: 20, hasBirthRecord: true, existing: 'READY_FOR_COUNTER' }).reason).toBe('ALREADY_APPLIED');
    expect(passportEligibility({ age: 20, hasBirthRecord: true, existing: 'ISSUED' }).reason).toBe('HAS_PASSPORT');
  });

  it('after a failed or withdrawn application the person may apply again', () => {
    expect(passportEligibility({ age: 20, hasBirthRecord: true, existing: 'FAILED' }).selectable).toBe(true);
    expect(passportEligibility({ age: 20, hasBirthRecord: true, existing: 'WITHDRAWN' }).selectable).toBe(true);
  });
});
