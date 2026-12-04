import { generateKidc, type KidcKind } from '@rr/shared';

/** Minimal shape so both the Nest service and the seed (and transactions) can use it. */
interface IssuedKidcDelegate {
  createMany(args: { data: { kidc: string }[]; skipDuplicates: true }): Promise<{ count: number }>;
}

/**
 * Issue a new KIDC (prototype, NSPI 2017–2026): random, never reused.
 * The KIDC is reserved in moi.issued_kidc first (ON CONFLICT DO NOTHING, so a collision does not
 * abort the surrounding transaction); on a collision another random KIDC is drawn.
 */
export async function allocateRootRecordId(db: { issuedKidc: IssuedKidcDelegate }, kind: KidcKind = 'citizen'): Promise<string> {
  for (let attempt = 0; attempt < 20; attempt++) {
    const kidc = generateKidc(kind);
    const { count } = await db.issuedKidc.createMany({ data: [{ kidc }], skipDuplicates: true });
    if (count === 1) return kidc;
  }
  throw new Error('Could not allocate an unused KIDC');
}

/** Reserve KIDCs that were issued elsewhere (seed fixtures). Already-reserved ones are kept. */
export async function reserveKidcs(db: { issuedKidc: IssuedKidcDelegate }, kidcs: string[]): Promise<void> {
  await db.issuedKidc.createMany({ data: kidcs.map((kidc) => ({ kidc })), skipDuplicates: true });
}

interface RegisterBookDelegate {
  upsert(args: {
    where: { communeCode_year: { communeCode: string; year: number } };
    create: { communeCode: string; year: number; bookNo: string; nextCertificate: number };
    update: { nextCertificate: { increment: number } };
  }): Promise<{ bookNo: string; nextCertificate: number }>;
}

/**
 * Next entry in the commune's register book for that year: book "01/2026", certificate "0001", …
 * Certificate numbers are sequential per commune book (like the paper register); the KIDC is not.
 * Assumption: one register book per commune per year.
 */
export async function allocateCertificateNo(
  db: { registerBook: RegisterBookDelegate },
  communeCode: string,
  year: number,
): Promise<{ registerBookNo: string; certificateNo: string }> {
  const book = await db.registerBook.upsert({
    where: { communeCode_year: { communeCode, year } },
    create: { communeCode, year, bookNo: `01/${year}`, nextCertificate: 2 },
    update: { nextCertificate: { increment: 1 } },
  });
  return { registerBookNo: book.bookNo, certificateNo: String(book.nextCertificate - 1).padStart(4, '0') };
}
