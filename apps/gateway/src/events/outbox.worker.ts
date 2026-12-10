import { Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import {
  ConsentDecidedData,
  EventType,
  GATEWAY_EVENTS_CLIENT,
  GatewayEvent,
  H,
  RecordCorrectedData,
  canonicalRequest,
  intersectPaths,
  signEd25519,
} from '@rr/shared';
import { randomUUID } from 'node:crypto';
import { AuditService } from '../audit/audit.service';
import { bodyFieldPaths } from '../audit/hash-chain';
import { gatewayConfig } from '../config';
import { PrismaService } from '../prisma.service';

/**
 * Transactional-outbox delivery:
 *  1. fan-out: each new outbox event → one Delivery per eligible subscription
 *     (record.corrected only goes to members that already hold the subject, and only
 *      for the changed fields they hold);
 *  2. deliver: POST signed payloads, retry with exponential backoff.
 */
@Injectable()
export class OutboxWorker implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly log = new Logger('Outbox');
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  onApplicationBootstrap(): void {
    this.timer = setInterval(() => void this.tick(), gatewayConfig().outboxIntervalMs);
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  async tick(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      await this.fanOut();
      await this.deliverDue();
    } catch (err) {
      this.log.error(`tick failed: ${String(err)}`);
    } finally {
      this.running = false;
    }
  }

  private async fanOut(): Promise<void> {
    const events = await this.prisma.outboxEvent.findMany({ where: { fannedOut: false }, orderBy: { createdAt: 'asc' }, take: 50 });
    for (const ev of events) {
      const subs = await this.prisma.subscription.findMany({ where: { eventType: ev.eventType } });
      for (const sub of subs) {
        let fields: string[] = [];
        if (ev.eventType === EventType.ConsentDecided || ev.eventType === EventType.ConsentRevoked) {
          // A consent decision or withdrawal goes only to the institution that asked for it.
          if ((ev.payload as unknown as ConsentDecidedData).requesterMember !== sub.memberCode) continue;
        }
        if (ev.eventType === EventType.RecordCorrected) {
          if (!ev.subjectRootRecordId) continue;
          const holder = await this.prisma.subjectHolder.findUnique({
            where: { memberCode_subjectRootRecordId: { memberCode: sub.memberCode, subjectRootRecordId: ev.subjectRootRecordId } },
          });
          if (!holder) continue; // never obtained this person's record → not told about it
          const changed = (ev.payload as unknown as RecordCorrectedData).changedFields ?? [];
          fields = intersectPaths(changed, holder.fieldsHeld); // e.g. changed `mother` ∩ held `mother.lastNameKh`
          if (fields.length === 0) continue; // holds none of the changed fields
        }
        await this.prisma.delivery.upsert({
          where: { outboxEventId_subscriptionId: { outboxEventId: ev.id, subscriptionId: sub.id } },
          create: { outboxEventId: ev.id, subscriptionId: sub.id, fieldsDelivered: fields },
          update: {},
        });
      }
      await this.prisma.outboxEvent.update({ where: { id: ev.id }, data: { fannedOut: true } });
    }
  }

  private async deliverDue(): Promise<void> {
    const cfg = gatewayConfig();
    const due = await this.prisma.delivery.findMany({
      where: { status: 'PENDING', nextAttemptAt: { lte: new Date() } },
      include: { outboxEvent: true, subscription: true },
      orderBy: { createdAt: 'asc' },
      take: 25,
    });
    for (const d of due) {
      const ev = d.outboxEvent;
      let data: unknown = ev.payload;
      if (ev.eventType === EventType.RecordCorrected) {
        // A notice with field NAMES only (those this holder holds). The holder pulls the values via getRecordUpdate.
        const p = ev.payload as unknown as RecordCorrectedData;
        const notice: RecordCorrectedData = {
          version: p.version,
          correctionType: p.correctionType,
          legalBasis: p.legalBasis ?? 'ADMINISTRATIVE',
          changedFields: d.fieldsDelivered,
        };
        data = notice;
      }
      const message: GatewayEvent = {
        eventId: ev.id,
        eventType: ev.eventType as EventType,
        publisher: ev.publisher,
        subjectRootRecordId: ev.subjectRootRecordId ?? '',
        occurredAt: ev.createdAt.toISOString(),
        data,
      };
      const requestId = randomUUID();
      const body = JSON.stringify(message);
      const url = new URL(d.subscription.endpoint);
      const timestamp = new Date().toISOString();
      const signature = signEd25519(
        cfg.gatewayPrivateKey,
        canonicalRequest({ method: 'POST', path: url.pathname, requestId, timestamp, client: GATEWAY_EVENTS_CLIENT, body }),
      );
      const auditBase = {
        requestId,
        client: d.subscription.memberCode,
        service: `EVENT ${ev.eventType} (delivery)`,
        subjectRootRecordId: ev.subjectRootRecordId,
        // No record values travel with an event: a correction notice names the changed fields, the holder pulls them.
        fieldsReturned: [] as string[],
        fieldsSent: bodyFieldPaths(message),
        purpose: ev.eventType === EventType.RecordCorrected ? 'RECORD_SYNC' : null,
        kind: 'EVENT_DELIVERY' as const,
        providerMember: d.subscription.memberCode,
        feedClientMember: 'GATEWAY',
        requestSignature: signature,
      };
      try {
        const res = await fetch(url, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            [H.client]: GATEWAY_EVENTS_CLIENT,
            [H.requestId]: requestId,
            [H.timestamp]: timestamp,
            [H.gatewaySignature]: signature,
          },
          body,
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
        await this.prisma.delivery.update({
          where: { id: d.id },
          data: { status: 'DELIVERED', attempts: d.attempts + 1, deliveredAt: new Date(), lastError: null },
        });
        await this.audit.write({ ...auditBase, status: 'DELIVERED', httpStatus: res.status });
      } catch (err) {
        const attempts = d.attempts + 1;
        const failed = attempts >= cfg.maxDeliveryAttempts;
        const backoffMs = Math.min(2 ** attempts * 1000, 60_000);
        await this.prisma.delivery.update({
          where: { id: d.id },
          data: {
            attempts,
            status: failed ? 'FAILED' : 'PENDING',
            nextAttemptAt: new Date(Date.now() + backoffMs),
            lastError: String(err).slice(0, 500),
          },
        });
        this.log.warn(`delivery ${d.id} → ${d.subscription.memberCode} attempt ${attempts} failed: ${String(err)}`);
        if (failed) await this.audit.write({ ...auditBase, status: 'DELIVERY_FAILED', httpStatus: 0, detail: String(err).slice(0, 200) });
      }
    }
  }
}
