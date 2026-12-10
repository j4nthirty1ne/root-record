import { CHOOSE_FAMILY_BOOK_TASK, CREATE_FAMILY_BOOK_TASK, FAMILY_RELATIONSHIP as R } from '@rr/shared';
import { CommunePoliceService, PolicePrisma } from './commune-police.module';
import { BookCandidate, chooseFamilyBook, nextSeq } from './family-book.rules';

const MOTHER = '100000001';
const FATHER = '100000002';

const book = (bookNo: string, lines: Array<[string, string | null, string | null]>): BookCandidate => ({
  bookNo,
  members: lines.map(([relationship, nid, kidc], i) => ({ seq: i + 1, relationship, nid, kidc })),
});

/** Family book: a prototype outside the MVP. These tests run only in `pnpm test:future` (RR_TEST_FUTURE=1). */
const describeFuture = process.env.RR_TEST_FUTURE === '1' ? describe : describe.skip;

describeFuture('chooseFamilyBook', () => {
  const ab = book('FB-A', [
    [R.HEAD, FATHER, null],
    [R.WIFE, MOTHER, null],
  ]);

  it('picks the book both parents hold', () => {
    expect(chooseFamilyBook([ab], [MOTHER, FATHER])).toEqual({ kind: 'BOOK', bookNo: 'FB-A' });
  });

  it('picks the book of the only named parent', () => {
    expect(chooseFamilyBook([ab], [MOTHER])).toEqual({ kind: 'BOOK', bookNo: 'FB-A' });
  });

  it('no book: none of the parents is a head or spouse anywhere', () => {
    expect(chooseFamilyBook([], [MOTHER, FATHER])).toEqual({ kind: 'NONE' });
    expect(chooseFamilyBook([], [])).toEqual({ kind: 'NONE' });
  });

  it('a parent listed only as a child in their own parents’ book holds no book', () => {
    const grandparents = book('FB-G', [
      [R.HEAD, '900000001', null],
      [R.WIFE, '900000002', null],
      [R.CHILD, MOTHER, null],
    ]);
    expect(chooseFamilyBook([grandparents], [MOTHER])).toEqual({ kind: 'NONE' });
  });

  it('parents holding different books: the police post must choose', () => {
    const his = book('FB-2', [[R.HEAD, FATHER, null]]);
    const hers = book('FB-1', [[R.HEAD, MOTHER, null]]);
    expect(chooseFamilyBook([his, hers], [MOTHER, FATHER])).toEqual({ kind: 'AMBIGUOUS', bookNos: ['FB-1', 'FB-2'] });
  });

  it('prefers the book both parents hold over a parent’s older book', () => {
    const old = book('FB-OLD', [[R.HEAD, FATHER, null]]);
    expect(chooseFamilyBook([old, ab], [MOTHER, FATHER])).toEqual({ kind: 'BOOK', bookNo: 'FB-A' });
  });

  it('nextSeq follows the last line', () => {
    expect(nextSeq([])).toBe(1);
    expect(nextSeq([{ seq: 1 }, { seq: 3 }, { seq: 2 }])).toBe(4);
  });
});

// ── service, against an in-memory stand-in for the police schema ─────────────
interface Line {
  id: number;
  familyBookId: string;
  seq: number;
  relationship: string;
  nid: string | null;
  kidc: string | null;
  source: string;
  evidence: unknown;
  addedAt: Date;
  [k: string]: unknown;
}
interface Task {
  id: string;
  type: string;
  kidc: string;
  titleKh: string;
  status: string;
  [k: string]: unknown;
}

function fakeDb(books: Array<{ id: string; bookNo: string; lines: Array<[string, string | null]> }>) {
  const lines: Line[] = [];
  const tasks: Task[] = [];
  const bookRows = books.map((b) => ({ id: b.id, bookNo: b.bookNo, updatedAt: new Date(0) }));
  let id = 0;
  for (const b of books) {
    b.lines.forEach(([relationship, nid], i) =>
      lines.push({ id: ++id, familyBookId: b.id, seq: i + 1, relationship, nid, kidc: null, source: 'COUNTER', evidence: null, addedAt: new Date(0) }),
    );
  }
  const familyBookMember = {
    findFirst: async ({ where }: { where: { kidc: string } }) => {
      const l = lines.find((x) => x.kidc === where.kidc);
      return l ? { ...l, familyBook: bookRows.find((b) => b.id === l.familyBookId)! } : null;
    },
    findMany: async ({ where }: { where: { nid: { in: string[] } } }) => lines.filter((l) => l.nid && where.nid.in.includes(l.nid)),
    create: async ({ data }: { data: Omit<Line, 'id' | 'addedAt'> }) => {
      const row = { ...data, id: ++id, addedAt: new Date() } as Line;
      lines.push(row);
      return row;
    },
  };
  const familyBook = {
    findMany: async ({ where }: { where: { id: { in: string[] } } }) =>
      bookRows.filter((b) => where.id.in.includes(b.id)).map((b) => ({ ...b, members: lines.filter((l) => l.familyBookId === b.id) })),
    update: async ({ where, data }: { where: { id: string }; data: { updatedAt: Date } }) => Object.assign(bookRows.find((b) => b.id === where.id)!, data),
  };
  const pendingTask = {
    upsert: async ({ where, create, update }: { where: { type_kidc: { type: string; kidc: string } }; create: Task; update: Partial<Task> }) => {
      const t = tasks.find((x) => x.type === where.type_kidc.type && x.kidc === where.type_kidc.kidc);
      if (t) return Object.assign(t, update);
      const row = { ...create, id: `T-${tasks.length + 1}` };
      tasks.push(row);
      return row;
    },
    updateMany: async ({ where, data }: { where: { kidc: string; status: string }; data: Partial<Task> }) => {
      const hit = tasks.filter((t) => t.kidc === where.kidc && t.status === where.status);
      hit.forEach((t) => Object.assign(t, data));
      return { count: hit.length };
    },
  };
  const db = { familyBookMember, familyBook, pendingTask, $transaction: async <T>(fn: (tx: unknown) => Promise<T>) => fn(db) };
  return { db: db as unknown as PolicePrisma, lines, tasks };
}

const GW = { client: 'CAMBODIA/GOV/MOI/CIVIL_REGISTRY', requestId: 'req-1' };
const request = (over: Partial<{ motherNid: string | null; fatherNid: string | null }> = {}) => ({
  recordRef: { communeCode: '120101', registerBookNo: '01/2026', certificateNo: '0001', version: 1 },
  kidc: '1760895687',
  lastNameKh: 'កែវ',
  firstNameKh: 'សុវណ្ណ',
  lastNameEn: 'KEO',
  firstNameEn: 'SOVANN',
  gender: 'M' as const,
  dob: '2026-12-10',
  motherNid: MOTHER,
  fatherNid: FATHER,
  ...over,
});

describeFuture('CommunePoliceService.addMember', () => {
  const familyA = [
    {
      id: 'b1',
      bookNo: 'FB-120101-0035',
      lines: [
        [R.HEAD, FATHER],
        [R.WIFE, MOTHER],
      ] as Array<[string, string | null]>,
    },
  ];

  it('adds the child to the parents’ book as កូន, with the birth record version as evidence', async () => {
    const { db, lines, tasks } = fakeDb(familyA);
    const out = await new CommunePoliceService(db).addMember(request(), GW);
    expect(out).toEqual({ status: 'ADDED', familyBookNo: 'FB-120101-0035', seq: 3, relationship: R.CHILD, task: null });
    const child = lines.find((l) => l.kidc === '1760895687')!;
    expect(child).toMatchObject({ familyBookId: 'b1', seq: 3, relationship: 'កូន', source: 'MOI', lastNameKh: 'កែវ', gender: 'M' });
    expect(child.evidence).toMatchObject({
      service: 'family-book-member-add',
      client: GW.client,
      gatewayRequestId: 'req-1',
      recordRef: { certificateNo: '0001', version: 1 },
    });
    expect(tasks).toHaveLength(0);
  });

  it('sent twice: the child is listed once', async () => {
    const { db, lines } = fakeDb(familyA);
    const svc = new CommunePoliceService(db);
    await svc.addMember(request(), GW);
    const again = await svc.addMember(request(), GW);
    expect(again).toMatchObject({ status: 'ALREADY_MEMBER', familyBookNo: 'FB-120101-0035', seq: 3 });
    expect(lines.filter((l) => l.kidc === '1760895687')).toHaveLength(1);
  });

  it('no family book: a pending task "ត្រូវបង្កើតសៀវភៅគ្រួសារ", not an error', async () => {
    const { db, lines, tasks } = fakeDb(familyA);
    const out = await new CommunePoliceService(db).addMember(request({ motherNid: '100000003', fatherNid: null }), GW);
    expect(out).toMatchObject({ status: 'PENDING_TASK', familyBookNo: null, seq: null });
    expect(out.task).toMatchObject({ type: CREATE_FAMILY_BOOK_TASK.type, titleKh: 'ត្រូវបង្កើតសៀវភៅគ្រួសារ' });
    expect(tasks).toHaveLength(1);
    expect(tasks[0]).toMatchObject({ kidc: '1760895687', parentNids: ['100000003'], status: 'OPEN' });
    expect(lines.some((l) => l.kidc === '1760895687')).toBe(false);
  });

  it('parents in different books: a task to choose one', async () => {
    const { db } = fakeDb([
      { id: 'b1', bookNo: 'FB-1', lines: [[R.HEAD, MOTHER]] },
      { id: 'b2', bookNo: 'FB-2', lines: [[R.HEAD, FATHER]] },
    ]);
    const out = await new CommunePoliceService(db).addMember(request(), GW);
    expect(out.task).toMatchObject({ type: CHOOSE_FAMILY_BOOK_TASK.type });
  });

  it('a book created later closes the open task when the child is added', async () => {
    const { db, tasks } = fakeDb(familyA);
    const svc = new CommunePoliceService(db);
    await svc.addMember(request({ motherNid: '100000003', fatherNid: null }), GW);
    expect(tasks[0]!.status).toBe('OPEN');
    await svc.addMember(request(), GW);
    expect(tasks[0]!.status).toBe('DONE');
  });
});
