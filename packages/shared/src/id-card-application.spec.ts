import { idCardEligibility } from './id-card-application';

describe('Flow 3: which children a parent may apply for (first national ID card)', () => {
  it('from 15, once', () => {
    expect(idCardEligibility({ age: 15, existing: null, subjectMustApprove: false })).toEqual({ selectable: true, reason: null });
    expect(idCardEligibility({ age: 14, existing: null, subjectMustApprove: false })).toEqual({ selectable: false, reason: 'TOO_YOUNG' });
    expect(idCardEligibility({ age: 16, existing: 'SENT', subjectMustApprove: false }).reason).toBe('ALREADY_APPLIED');
    expect(idCardEligibility({ age: 16, existing: 'READY_FOR_COUNTER', subjectMustApprove: false }).reason).toBe('ALREADY_APPLIED');
    expect(idCardEligibility({ age: 16, existing: 'ISSUED', subjectMustApprove: false }).reason).toBe('HAS_CARD');
  });

  it('after a failed or withdrawn application the parent may apply again', () => {
    expect(idCardEligibility({ age: 16, existing: 'FAILED', subjectMustApprove: false }).selectable).toBe(true);
    expect(idCardEligibility({ age: 16, existing: 'WITHDRAWN', subjectMustApprove: false }).selectable).toBe(true);
  });

  it('a young person who already decides for themself (15+, own portal account) applies themself', () => {
    expect(idCardEligibility({ age: 17, existing: null, subjectMustApprove: true }).reason).toBe('SUBJECT_MUST_APPROVE');
  });
});
