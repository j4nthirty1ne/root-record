/** Minimal shape so both the Nest service and the seed (and transactions) can use it. */
interface SequenceDelegate {
  upsert(args: {
    where: { communeCode_year: { communeCode: string; year: number } };
    create: { communeCode: string; year: number; next: number };
    update: { next: { increment: number } };
  }): Promise<{ next: number }>;
}

/** KH-{communeCode}-{yyyy}-{seq6}, sequence per commune per year (atomic upsert). */
export async function allocateRootRecordId(db: { communeSequence: SequenceDelegate }, communeCode: string, year: number): Promise<string> {
  const seq = await db.communeSequence.upsert({
    where: { communeCode_year: { communeCode, year } },
    create: { communeCode, year, next: 2 },
    update: { next: { increment: 1 } },
  });
  return `KH-${communeCode}-${year}-${String(seq.next - 1).padStart(6, '0')}`;
}
