import type { Gender, PersonNames } from './records';
import { NAME_FIELDS } from './records';

/**
 * Family book (សៀវភៅគ្រួសារ): kept by the commune administrative police post (ប៉ុស្តិ៍នគរបាលរដ្ឋបាល). After MOI
 * registers a birth, it adds the child to the parents' book over CamDX, so the family never brings the paper
 * birth certificate to the police post. This file is the contract both sides share.
 */

/** Relationship to the head of family, as written in the book. */
export const FAMILY_RELATIONSHIP = {
  HEAD: 'មេគ្រួសារ',
  WIFE: 'ប្រពន្ធ',
  HUSBAND: 'ប្តី',
  CHILD: 'កូន',
} as const;

/** Task the police post gets when a child's parents have no family book yet. */
export const CREATE_FAMILY_BOOK_TASK = { type: 'CREATE_FAMILY_BOOK', titleKh: 'ត្រូវបង្កើតសៀវភៅគ្រួសារ' } as const;
/** Task when the parents hold different books, so the police post must choose one. */
export const CHOOSE_FAMILY_BOOK_TASK = { type: 'CHOOSE_FAMILY_BOOK', titleKh: 'ត្រូវជ្រើសរើសសៀវភៅគ្រួសារ' } as const;

/** The birth register entry a family book line is copied from (kept as evidence, with the record version). */
export interface BirthRecordRef {
  communeCode: string;
  registerBookNo: string;
  certificateNo: string;
  version: number;
}

/**
 * Body of family-book-member-add, and nothing more: the record reference, the KIDC, the child's name, sex and
 * date of birth, and the parents' ID numbers. No informant, no occupation, no place of birth (the provider
 * rejects any other field).
 */
export interface FamilyBookMemberAddRequest extends PersonNames {
  recordRef: BirthRecordRef;
  kidc: string;
  gender: Gender;
  /** yyyy-MM-dd */
  dob: string;
  motherNid: string | null;
  fatherNid: string | null;
}

export const FAMILY_BOOK_MEMBER_ADD_FIELDS = ['recordRef', 'kidc', ...NAME_FIELDS, 'gender', 'dob', 'motherNid', 'fatherNid'] as const;

/** ADDED: a new line in the book. ALREADY_MEMBER: sent again, nothing changed. PENDING_TASK: no book found. */
export type FamilyBookAddStatus = 'ADDED' | 'ALREADY_MEMBER' | 'PENDING_TASK';

export interface FamilyBookMemberAddResult {
  status: FamilyBookAddStatus;
  familyBookNo: string | null;
  /** Line number of the child in the book. */
  seq: number | null;
  relationship: string | null;
  task: { id: string; type: string; titleKh: string } | null;
}
