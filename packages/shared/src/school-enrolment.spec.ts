import { enrolmentEligibility, expectedAgeForGrade } from './school-enrolment';

describe('Flow 2: which children a parent may pick on a school form', () => {
  const primary = [1, 2, 3, 4, 5, 6];

  it('grade 1 at 6; the suggested grade follows the age within the form', () => {
    expect(expectedAgeForGrade(1)).toBe(6);
    expect(enrolmentEligibility({ age: 6, grades: primary, existing: null, subjectMustApprove: false })).toEqual({ selectable: true, reason: null, warning: null, suggestedGrade: 1 });
    expect(enrolmentEligibility({ age: 8, grades: primary, existing: null, subjectMustApprove: false }).suggestedGrade).toBe(3);
    expect(enrolmentEligibility({ age: 14, grades: primary, existing: null, subjectMustApprove: false }).suggestedGrade).toBe(6);
  });

  it('younger than usual is a warning only: the school decides', () => {
    expect(enrolmentEligibility({ age: 4, grades: primary, existing: null, subjectMustApprove: false })).toEqual({ selectable: true, reason: null, warning: 'YOUNGER_THAN_USUAL', suggestedGrade: 1 });
  });

  it('already applied or enrolled at this school: not selectable; refused or withdrawn: may apply again', () => {
    for (const existing of ['SENT', 'RECEIVED', 'ACCEPTED'] as const) {
      expect(enrolmentEligibility({ age: 6, grades: primary, existing, subjectMustApprove: false })).toMatchObject({ selectable: false, reason: 'ALREADY_APPLIED' });
    }
    for (const existing of ['REFUSED', 'FAILED', 'WITHDRAWN'] as const) {
      expect(enrolmentEligibility({ age: 6, grades: primary, existing, subjectMustApprove: false }).selectable).toBe(true);
    }
  });

  it('15+ with a portal account of their own: only they decide', () => {
    expect(enrolmentEligibility({ age: 16, grades: [7, 8, 9, 10, 11, 12], existing: null, subjectMustApprove: true })).toMatchObject({ selectable: false, reason: 'SUBJECT_MUST_APPROVE' });
  });
});
