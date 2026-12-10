import { createHash } from 'node:crypto';

/** prevHash of the first entry in the chain. */
export const GENESIS_HASH = '0'.repeat(64);

/** The audit columns covered by the hash (everything except id, seq and the hashes themselves). */
export interface ChainedEntry {
  requestId: string;
  client: string;
  service: string;
  subjectRootRecordId: string | null;
  fieldsReturned: string[];
  fieldsRequested: string[];
  fieldsStripped: string[];
  fieldsSent: string[];
  consentId: string | null;
  purpose: string | null;
  status: string;
  httpStatus: number;
  detail: string | null;
  kind: string;
  providerMember: string | null;
  responseTimestamp: string | null;
  responseSignature: string | null;
  requestSignature: string | null;
  createdAt: Date;
}

/** Fixed field order, so the same entry always hashes the same way. */
export function canonicalEntry(e: ChainedEntry): string {
  return JSON.stringify([
    e.requestId,
    e.client,
    e.service,
    e.subjectRootRecordId,
    e.fieldsReturned,
    e.fieldsRequested,
    e.fieldsStripped,
    e.fieldsSent,
    e.consentId,
    e.purpose,
    e.status,
    e.httpStatus,
    e.detail,
    e.kind,
    e.providerMember,
    e.responseTimestamp,
    e.responseSignature,
    e.requestSignature,
    e.createdAt.toISOString(),
  ]);
}

/** hash = sha256(prevHash + "\n" + canonical entry), hex. */
export function chainHash(prevHash: string, e: ChainedEntry): string {
  return createHash('sha256').update(`${prevHash}\n${canonicalEntry(e)}`).digest('hex');
}

export type ChainRow = ChainedEntry & { seq: number; prevHash: string | null; hash: string | null };

export interface ChainCheck {
  /** Hashed entries checked. */
  entries: number;
  intact: boolean;
  /** seq of the first entry whose hash or link does not match (null when intact). */
  brokenAtSeq: number | null;
  headSeq: number | null;
  headHash: string | null;
}

/**
 * Re-compute the chain over rows in seq order. Rows written before the chain existed (no hash) are
 * skipped; after the first hashed row, every row must be hashed and linked to the one before it.
 */
export function verifyChain(rows: readonly ChainRow[]): ChainCheck {
  let prev: string | null = null;
  let entries = 0;
  let head: ChainRow | null = null;
  for (const r of rows) {
    if (prev === null && r.hash === null) continue; // before the chain started
    const expectedPrev = prev ?? GENESIS_HASH;
    const ok = r.hash !== null && r.prevHash === expectedPrev && chainHash(expectedPrev, r) === r.hash;
    if (!ok) return { entries, intact: false, brokenAtSeq: r.seq, headSeq: head?.seq ?? null, headHash: head?.hash ?? null };
    entries += 1;
    prev = r.hash;
    head = r;
  }
  return { entries, intact: true, brokenAtSeq: null, headSeq: head?.seq ?? null, headHash: head?.hash ?? null };
}

/**
 * Field paths in a message body, for the audit log: top-level keys, and `parent.key` for nested objects
 * (one level deep). Names only — values are never logged.
 */
export function bodyFieldPaths(body: unknown, max = 60): string[] {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return [];
  const out: string[] = [];
  for (const [k, v] of Object.entries(body as Record<string, unknown>)) {
    if (v && typeof v === 'object' && !Array.isArray(v) && Object.keys(v).length) {
      for (const sub of Object.keys(v)) out.push(`${k}.${sub}`);
    } else {
      out.push(k);
    }
    if (out.length >= max) break;
  }
  return out.slice(0, max);
}
