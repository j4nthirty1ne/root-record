/**
 * Flow 2: enrolling a child at school from the school's QR form (confirmed with the user on 2026-12-13).
 *
 * The school (MoEYS) publishes an enrolment form; the parent opens it in the citizen portal, picks one or more of their
 * children, sees the form filled from the birth record (MoI) and confirms: one tap in the portal is the consent, one
 * consent per child. MoI then sends each record to the school over CamDX; the school accepts or refuses and tells the
 * parent. These rules are shared by the portal and the school so both say the same thing.
 */

/** An application at the school, from "sent" to the school's answer. */
export const SCHOOL_APPLICATION_STATUS = {
  /** The parent confirmed; the school waits for the record from MoI. */
  SENT: 'SENT',
  /** The record arrived from MoI (ACL ∩ consent): the application is filled. */
  RECEIVED: 'RECEIVED',
  ACCEPTED: 'ACCEPTED',
  REFUSED: 'REFUSED',
  /** The record could not be read (e.g. the consent was refused by CamDX). */
  FAILED: 'FAILED',
  /** The family withdrew the consent before the school decided. */
  WITHDRAWN: 'WITHDRAWN',
} as const;
export type SchoolApplicationStatus = (typeof SCHOOL_APPLICATION_STATUS)[keyof typeof SCHOOL_APPLICATION_STATUS];

/** Still open, or done with a place: a second application for the same child at the same school is refused. */
export const SCHOOL_APPLICATION_BLOCKS_NEW: SchoolApplicationStatus[] = ['SENT', 'RECEIVED', 'ACCEPTED'];

/** The usual age for a grade in Cambodia: grade 1 at 6, grade 7 at 12. */
export const expectedAgeForGrade = (grade: number): number => grade + 5;

/** What the portal says about one child on a school's form. */
export interface EnrolmentEligibility {
  /** May be ticked. */
  selectable: boolean;
  /** Why it cannot be ticked. */
  reason: 'ALREADY_APPLIED' | 'SUBJECT_MUST_APPROVE' | null;
  /** Ticked anyway, but the school sees it: younger than usual for every grade the form offers. */
  warning: 'YOUNGER_THAN_USUAL' | null;
  /** The grade to pre-select: the one for the child's age, within the form's grades. */
  suggestedGrade: number;
}

/**
 * One child on a form. Not selectable when an application or a place at this school already exists, or when the child
 * is 15+ with a portal account of their own (then only they decide, as for any consent). Younger than usual for the
 * form's grades is a warning only: the school decides.
 */
export function enrolmentEligibility(input: { age: number; grades: number[]; existing: SchoolApplicationStatus | null; subjectMustApprove: boolean }): EnrolmentEligibility {
  const grades = [...input.grades].sort((a, b) => a - b);
  const lowest = grades[0] ?? 1;
  const fits = grades.filter((g) => expectedAgeForGrade(g) <= input.age);
  const suggestedGrade = fits.length ? fits[fits.length - 1]! : lowest;
  const warning = input.age < expectedAgeForGrade(lowest) ? 'YOUNGER_THAN_USUAL' : null;
  if (input.existing && SCHOOL_APPLICATION_BLOCKS_NEW.includes(input.existing)) return { selectable: false, reason: 'ALREADY_APPLIED', warning, suggestedGrade };
  if (input.subjectMustApprove) return { selectable: false, reason: 'SUBJECT_MUST_APPROVE', warning, suggestedGrade };
  return { selectable: true, reason: null, warning, suggestedGrade };
}
