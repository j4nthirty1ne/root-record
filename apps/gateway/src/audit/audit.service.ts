import { Injectable, Logger } from '@nestjs/common';
import { GATEWAY_EVENTS_CLIENT, MEMBER_CLASS, XROAD_INSTANCE, maskRootRecordId, todayIct } from '@rr/shared';
import { Subject } from 'rxjs';
import type { AuditStatus } from '../common/gateway-error';
import type { ExchangeFeed } from '../generated/prisma/client';
import { PrismaService } from '../prisma.service';
import { GENESIS_HASH, chainHash, verifyChain, type ChainRow, type ChainedEntry } from './hash-chain';

export type AuditKind = 'REQUEST' | 'EVENT_PUBLISH' | 'EVENT_DELIVERY';

export interface AuditEntry {
  requestId: string;
  client: string;
  service: string;
  subjectRootRecordId?: string | null;
  fieldsReturned?: string[];
  fieldsRequested?: string[];
  fieldsStripped?: string[];
  consentId?: string | null;
  purpose?: string | null;
  status: AuditStatus;
  httpStatus: number;
  detail?: string | null;
  kind?: AuditKind;
  providerMember?: string | null;
  responseTimestamp?: string | null;
  responseSignature?: string | null;
  /** Gateway signature on the request it forwarded / the event it delivered. */
  requestSignature?: string | null;
  /** Field names of the body the client sent. */
  fieldsSent?: string[];
  /** Override the member shown as the sender on the live feed (e.g. GATEWAY for deliveries). */
  feedClientMember?: string;
}

/** What the live dashboard receives (masked). `RESET` tells screens to reload. */
export type FeedMessage = ExchangeFeed | { kind: 'RESET'; createdAt: string };

const memberOf = (client: string) => (client.includes('/') ? (client.split('/')[2] ?? client) : client);
/** Serialises chained writes across connections (and gateway instances). */
const CHAIN_LOCK = 7_531_001;

@Injectable()
export class AuditService {
  private readonly log = new Logger('Audit');
  /** In-process fan-out for the SSE stream (Supabase Realtime reads the table directly). */
  readonly feed$ = new Subject<FeedMessage>();

  constructor(private readonly prisma: PrismaService) {}

  async write(entry: AuditEntry): Promise<void> {
    try {
      const data: Omit<ChainedEntry, 'createdAt'> = {
        requestId: entry.requestId,
        client: entry.client,
        service: entry.service,
        subjectRootRecordId: entry.subjectRootRecordId ?? null,
        fieldsReturned: entry.fieldsReturned ?? [],
        fieldsRequested: entry.fieldsRequested ?? [],
        fieldsStripped: entry.fieldsStripped ?? [],
        fieldsSent: entry.fieldsSent ?? [],
        consentId: entry.consentId ?? null,
        purpose: entry.purpose ?? null,
        status: entry.status,
        httpStatus: entry.httpStatus,
        detail: entry.detail ?? null,
        kind: entry.kind ?? 'REQUEST',
        providerMember: entry.providerMember ?? null,
        responseTimestamp: entry.responseTimestamp ?? null,
        responseSignature: entry.responseSignature ?? null,
        requestSignature: entry.requestSignature ?? null,
      };
      // Tamper-evident: chain this entry to the last one (one writer at a time).
      await this.prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(${CHAIN_LOCK})`;
        const last = await tx.auditLog.findFirst({ where: { hash: { not: null } }, orderBy: { seq: 'desc' }, select: { hash: true } });
        const prevHash = last?.hash ?? GENESIS_HASH;
        const createdAt = new Date();
        await tx.auditLog.create({ data: { ...data, createdAt, prevHash, hash: chainHash(prevHash, { ...data, createdAt }) } });
      });
      const row = await this.prisma.exchangeFeed.create({
        data: {
          requestId: entry.requestId,
          kind: entry.kind ?? 'REQUEST',
          clientMember: entry.feedClientMember ?? memberOf(entry.client),
          providerMember: entry.providerMember ?? 'GATEWAY',
          service: entry.service,
          subjectMasked: maskRootRecordId(entry.subjectRootRecordId),
          fieldsReturned: entry.fieldsReturned ?? [],
          fieldsStripped: entry.fieldsStripped ?? [],
          fieldsSent: entry.fieldsSent ?? [],
          signed: !!(entry.responseSignature || entry.requestSignature),
          consentIdShort: entry.consentId ? entry.consentId.slice(0, 8) : null,
          purpose: entry.purpose ?? null,
          status: entry.status,
          detail: entry.detail ?? null,
          httpStatus: entry.httpStatus,
        },
      });
      this.feed$.next(row);
    } catch (err) {
      // Never lose the fact that an audit write failed.
      this.log.error(`audit write failed for ${entry.requestId}: ${String(err)}`);
    }
  }

  list(filter: { subject?: string; client?: string; limit?: number }) {
    return this.prisma.auditLog.findMany({
      where: {
        ...(filter.subject ? { subjectRootRecordId: filter.subject } : {}),
        ...(filter.client ? { client: { contains: filter.client } } : {}),
      },
      orderBy: { createdAt: 'asc' },
      take: Math.min(filter.limit ?? 200, 1000),
    });
  }

  recentFeed(limit = 100) {
    return this.prisma.exchangeFeed.findMany({ orderBy: { createdAt: 'desc' }, take: Math.min(limit, 500) });
  }

  /** One audit row for the dashboard drill-down (subject masked). */
  async detail(requestId: string) {
    const rows = await this.prisma.auditLog.findMany({ where: { requestId }, orderBy: { seq: 'asc' } });
    return Promise.all(rows.map(async (r) => ({
      requestId: r.requestId,
      createdAt: r.createdAt.toISOString(),
      kind: r.kind,
      client: r.client,
      providerMember: r.providerMember,
      service: r.service,
      subjectMasked: maskRootRecordId(r.subjectRootRecordId),
      status: r.status,
      httpStatus: r.httpStatus,
      detail: r.detail,
      purpose: r.purpose,
      consentIdShort: r.consentId ? r.consentId.slice(0, 8) : null,
      fieldsRequested: r.fieldsRequested,
      fieldsReturned: r.fieldsReturned,
      fieldsStripped: r.fieldsStripped,
      fieldsSent: r.fieldsSent,
      requestHeaders: this.requestHeaders(r),
      responseHeaders: r.responseSignature
        ? { 'X-Road-Request-Id': r.requestId, 'X-Road-Timestamp': r.responseTimestamp ?? '', 'X-Road-Signature': r.responseSignature }
        : null,
      chain: await this.chainEntry(r),
    })));
  }

  /** The message as it crossed CamDX, X-Road style (consent token shown by its id only). */
  private requestHeaders(r: ChainRow & { kind: string }): Record<string, string> {
    const delivery = r.kind === 'EVENT_DELIVERY';
    const h: Record<string, string> = {
      'X-Road-Client': delivery ? GATEWAY_EVENTS_CLIENT : r.client,
      'X-Road-Service': r.kind === 'REQUEST' ? `${XROAD_INSTANCE}/${MEMBER_CLASS}/${r.service}` : r.service,
      'X-Road-Request-Id': r.requestId,
    };
    if (r.consentId) h['X-Consent-Token'] = `jti=${r.consentId.slice(0, 8)}… (citizen portal)`;
    if (r.requestSignature) h['X-Gateway-Signature'] = r.requestSignature;
    return h;
  }

  /** This entry's place in the hash chain, re-checked against the entry before it. */
  private async chainEntry(r: ChainRow) {
    if (!r.hash) return null;
    const before = await this.prisma.auditLog.findFirst({ where: { seq: { lt: r.seq }, hash: { not: null } }, orderBy: { seq: 'desc' }, select: { hash: true } });
    const expectedPrev = before?.hash ?? GENESIS_HASH;
    return { seq: r.seq, prevHash: r.prevHash ?? '', hash: r.hash, verified: r.prevHash === expectedPrev && chainHash(expectedPrev, r) === r.hash };
  }

  /** Re-compute the whole chain (demo-sized log). */
  async verifyChain() {
    const rows = await this.prisma.auditLog.findMany({ orderBy: { seq: 'asc' } });
    return verifyChain(rows);
  }

  /** Counters for "today" in Cambodia time. */
  async stats() {
    const since = new Date(`${todayIct()}T00:00:00+07:00`);
    const rows = await this.prisma.exchangeFeed.findMany({
      where: { createdAt: { gte: since } },
      select: { kind: true, status: true, detail: true, service: true },
    });
    const req = rows.filter((r) => r.kind === 'REQUEST');
    const by = (codes: string[]) => req.filter((r) => r.status !== 'OK' && codes.includes(r.detail ?? '')).length;
    return {
      requestsToday: req.length,
      allowed: req.filter((r) => r.status === 'OK').length,
      rejected: req.filter((r) => r.status !== 'OK').length,
      rejectedNoConsent: by(['CONSENT_REQUIRED', 'CONSENT_INVALID']),
      rejectedAcl: by(['ACCESS_DENIED', 'UNAUTHENTICATED_CLIENT']),
      rejectedAge: by(['SUBJECT_TOO_YOUNG']),
      rejectedCourtOrder: rows.filter((r) => r.kind === 'EVENT_PUBLISH' && r.service.includes('correction.rejected')).length,
      correctionsPropagated: rows.filter((r) => r.kind === 'EVENT_DELIVERY' && r.service.includes('record.corrected') && r.status === 'DELIVERED').length,
    };
  }

  async resetRuntime(): Promise<void> {
    await this.prisma.$transaction([
      this.prisma.delivery.deleteMany(),
      this.prisma.outboxEvent.deleteMany(),
      this.prisma.auditLog.deleteMany(),
      this.prisma.exchangeFeed.deleteMany(),
      this.prisma.subjectHolder.deleteMany(),
      this.prisma.revokedConsent.deleteMany(),
    ]);
    this.feed$.next({ kind: 'RESET', createdAt: new Date().toISOString() });
  }
}
