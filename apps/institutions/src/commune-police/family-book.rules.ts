import { FAMILY_RELATIONSHIP } from '@rr/shared';

/** Lines that make someone a holder of the book: the head of family and the spouse (not a child of the family). */
export const HOLDER_RELATIONSHIPS: readonly string[] = [FAMILY_RELATIONSHIP.HEAD, FAMILY_RELATIONSHIP.WIFE, FAMILY_RELATIONSHIP.HUSBAND];

export interface BookLine {
  seq: number;
  relationship: string;
  nid: string | null;
  kidc: string | null;
}

export interface BookCandidate {
  bookNo: string;
  members: BookLine[];
}

export type BookChoice =
  | { kind: 'BOOK'; bookNo: string }
  /** No parent heads a book or is a spouse in one: the police post must create a book. */
  | { kind: 'NONE' }
  /** The parents hold different books: the police post must decide which one. */
  | { kind: 'AMBIGUOUS'; bookNos: string[] };

const holds = (book: BookCandidate, nid: string) => book.members.some((m) => m.nid === nid && HOLDER_RELATIONSHIPS.includes(m.relationship));

/**
 * The family book a newborn joins: the one both named parents hold (as head or spouse). With one parent named,
 * or only one parent holding a book, that parent's book. A parent who is still listed as a child (កូន) in their
 * own parents' book does not hold that book, so the baby does not go there.
 */
export function chooseFamilyBook(books: readonly BookCandidate[], parentNids: readonly string[]): BookChoice {
  const nids = parentNids.filter(Boolean);
  if (nids.length === 0) return { kind: 'NONE' };
  const all = books.filter((b) => nids.every((n) => holds(b, n)));
  if (all.length === 1) return { kind: 'BOOK', bookNo: all[0]!.bookNo };
  const some = books.filter((b) => nids.some((n) => holds(b, n)));
  if (some.length === 0) return { kind: 'NONE' };
  if (some.length === 1) return { kind: 'BOOK', bookNo: some[0]!.bookNo };
  return { kind: 'AMBIGUOUS', bookNos: some.map((b) => b.bookNo).sort() };
}

/** The next line number in a book. */
export function nextSeq(members: readonly Pick<BookLine, 'seq'>[]): number {
  return members.reduce((max, m) => Math.max(max, m.seq), 0) + 1;
}
