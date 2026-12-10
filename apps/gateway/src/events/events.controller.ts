import { Body, Controller, Headers, HttpCode, Post, Res } from '@nestjs/common';
import { ApiHeader, ApiOperation, ApiProperty, ApiTags } from '@nestjs/swagger';
import { ConsentRevokedData, ErrorCode, EventType, H, MemberCode } from '@rr/shared';
import type { Response } from 'express';
import { IsEnum, IsObject, IsOptional } from 'class-validator';
import { randomUUID } from 'node:crypto';
import { AuditService } from '../audit/audit.service';
import { bodyFieldPaths } from '../audit/hash-chain';
import { GatewayError } from '../common/gateway-error';
import { IsKidc, KIDC_DESCRIPTION, KIDC_EXAMPLE } from '../common/is-kidc';
import { PrismaService } from '../prisma.service';
import { ProxyService } from '../proxy/proxy.service';
import { RegistryService } from '../registry/registry.service';

class PublishEventDto {
  @ApiProperty({ enum: EventType })
  @IsEnum(EventType)
  eventType!: EventType;

  @ApiProperty({ example: KIDC_EXAMPLE, description: KIDC_DESCRIPTION, required: false, nullable: true })
  @IsOptional()
  @IsKidc()
  subjectRootRecordId?: string | null;

  @ApiProperty({ type: Object })
  @IsObject()
  data!: Record<string, unknown>;
}

/** Which members may publish which event types. */
const PUBLISHERS: Record<EventType, string[]> = {
  [EventType.RecordCreated]: [MemberCode.MOI],
  [EventType.RecordCorrected]: [MemberCode.MOI],
  [EventType.RegistrationAwaitingParent]: [MemberCode.MOI],
  [EventType.CorrectionRejected]: [MemberCode.MOI],
  [EventType.NationalIdIssued]: [MemberCode.MOI],
  [EventType.ConsentDecided]: [MemberCode.CAMDIGIKEY],
  [EventType.ConsentRevoked]: [MemberCode.CAMDIGIKEY],
};

@ApiTags('events')
@Controller('events')
export class EventsController {
  constructor(
    private readonly registry: RegistryService,
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly proxy: ProxyService,
  ) {}

  @Post()
  @HttpCode(202)
  @ApiOperation({ summary: 'Publish an event into the outbox (record owner only). Delivery is asynchronous with retries.' })
  @ApiHeader({ name: 'X-Road-Client', example: 'CAMBODIA/GOV/MOI/CIVIL_REGISTRY', required: true })
  @ApiHeader({ name: 'Authorization', description: 'Bearer <member API key>', required: true })
  async publish(
    @Headers() headers: Record<string, string | undefined>,
    @Body() dto: PublishEventDto,
    @Res() res: Response,
  ): Promise<void> {
    const requestId = randomUUID();
    let client = headers['x-road-client'] ?? 'UNKNOWN';
    let out;
    try {
      const auth = await this.registry.authenticateClient(headers);
      client = auth.clientId;
      if (!PUBLISHERS[dto.eventType].includes(auth.member)) {
        throw new GatewayError(403, ErrorCode.ACCESS_DENIED, `${auth.member} may not publish ${dto.eventType}`);
      }
      if (dto.eventType === EventType.ConsentRevoked) await this.revoke(dto.data, dto.subjectRootRecordId ?? null);
      const event = await this.prisma.outboxEvent.create({
        data: {
          eventType: dto.eventType,
          publisher: auth.clientId,
          subjectRootRecordId: dto.subjectRootRecordId ?? null,
          payload: dto.data as object,
        },
      });
      out = this.proxy.respond(202, { eventId: event.id, requestId }, requestId);
      await this.audit.write({
        requestId,
        client,
        service: `EVENT ${dto.eventType} (publish)`,
        subjectRootRecordId: dto.subjectRootRecordId,
        fieldsReturned: [],
        fieldsSent: bodyFieldPaths(dto.data),
        status: 'ACCEPTED',
        httpStatus: 202,
        kind: 'EVENT_PUBLISH',
        providerMember: 'GATEWAY',
        detail: dto.eventType === EventType.CorrectionRejected ? 'COURT_ORDER_REQUIRED' : null,
        responseTimestamp: out.headers[H.timestamp] ?? null,
        responseSignature: out.headers[H.responseSignature] ?? null,
      });
    } catch (err) {
      const e = err instanceof GatewayError ? err : new GatewayError(500, ErrorCode.UPSTREAM_UNREACHABLE, String(err), 'ERROR');
      out = this.proxy.respond(e.status, { error: e.code, message: e.message, requestId }, requestId);
      await this.audit.write({
        requestId,
        client,
        service: `EVENT ${dto.eventType} (publish)`,
        subjectRootRecordId: dto.subjectRootRecordId,
        status: e.auditStatus,
        httpStatus: e.status,
        detail: e.code,
        kind: 'EVENT_PUBLISH',
        providerMember: 'GATEWAY',
        responseTimestamp: out.headers[H.timestamp] ?? null,
        responseSignature: out.headers[H.responseSignature] ?? null,
      });
    }
    res.status(out.status).set(out.headers).send(out.body);
  }

  /**
   * consent.revoked: from this moment the gateway refuses the token (before CamDigiKey's revoke call returns), and
   * the outbox tells the requesting institution.
   */
  private async revoke(data: Record<string, unknown>, subject: string | null): Promise<void> {
    const d = data as Partial<ConsentRevokedData>;
    if (typeof d.consentId !== 'string' || typeof d.consentRequestId !== 'string' || typeof d.requesterMember !== 'string') {
      throw new GatewayError(400, ErrorCode.VALIDATION_FAILED, 'consent.revoked needs consentId, consentRequestId and requesterMember', 'BAD_REQUEST');
    }
    const revokedAt = typeof d.revokedAt === 'string' && !Number.isNaN(Date.parse(d.revokedAt)) ? new Date(d.revokedAt) : new Date();
    await this.prisma.revokedConsent.upsert({
      where: { consentId: d.consentId },
      create: { consentId: d.consentId, consentRequestId: d.consentRequestId, requesterMember: d.requesterMember, subjectRootRecordId: subject, revokedAt },
      update: {},
    });
  }
}
