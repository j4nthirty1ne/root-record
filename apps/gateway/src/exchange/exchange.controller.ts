import { Controller, ForbiddenException, Get, HttpCode, MessageEvent, NotFoundException, Param, Post, Query, Sse } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { optionalEnv } from '@rr/shared';
import { Type } from 'class-transformer';
import { IsInt, IsOptional, Max, Min } from 'class-validator';
import { Observable, interval, map, merge } from 'rxjs';
import { AuditService } from '../audit/audit.service';

export class FeedRowDto {
  @ApiProperty() id!: string;
  @ApiProperty() requestId!: string;
  @ApiProperty({ enum: ['REQUEST', 'EVENT_PUBLISH', 'EVENT_DELIVERY'] }) kind!: string;
  @ApiProperty({ example: 'MOEYS' }) clientMember!: string;
  @ApiProperty({ example: 'MOI' }) providerMember!: string;
  @ApiProperty({ example: 'MOI/CIVIL_REGISTRY/getRecord' }) service!: string;
  @ApiProperty({ type: String, nullable: true, example: '1••••••687' }) subjectMasked!: string | null;
  @ApiProperty({ type: [String] }) fieldsReturned!: string[];
  @ApiProperty({ type: [String] }) fieldsStripped!: string[];
  @ApiProperty({ type: [String], description: 'Field names in the body the client sent (never values)' }) fieldsSent!: string[];
  @ApiProperty({ description: 'The gateway signed this message (its response, or the request it forwarded / delivered)' }) signed!: boolean;
  @ApiProperty({ type: String, nullable: true }) consentIdShort!: string | null;
  @ApiProperty({ type: String, nullable: true }) purpose!: string | null;
  @ApiProperty({ example: 'OK' }) status!: string;
  @ApiProperty({ type: String, nullable: true, example: 'CONSENT_REQUIRED' }) detail!: string | null;
  @ApiProperty() httpStatus!: number;
  @ApiProperty({ type: String, format: 'date-time' }) createdAt!: string;
}

export class StatsDto {
  @ApiProperty() requestsToday!: number;
  @ApiProperty() allowed!: number;
  @ApiProperty() rejected!: number;
  @ApiProperty() rejectedNoConsent!: number;
  @ApiProperty() rejectedAcl!: number;
  @ApiProperty() rejectedAge!: number;
  @ApiProperty() rejectedCourtOrder!: number;
  @ApiProperty() correctionsPropagated!: number;
}

class SignedHeadersDto {
  @ApiProperty({ name: 'X-Road-Request-Id' }) 'X-Road-Request-Id'!: string;
  @ApiProperty({ name: 'X-Road-Timestamp' }) 'X-Road-Timestamp'!: string;
  @ApiProperty({ name: 'X-Road-Signature' }) 'X-Road-Signature'!: string;
}

export class ChainEntryDto {
  @ApiProperty({ description: 'Position in the audit hash chain' }) seq!: number;
  @ApiProperty({ description: 'Hash of the entry before (64 zeros for the first)' }) prevHash!: string;
  @ApiProperty({ description: 'sha256(prevHash + this entry)' }) hash!: string;
  @ApiProperty({ description: 'Re-computed now: this entry is unchanged and linked to the one before it' }) verified!: boolean;
}

export class ChainCheckDto {
  @ApiProperty() entries!: number;
  @ApiProperty() intact!: boolean;
  @ApiProperty({ type: Number, nullable: true }) brokenAtSeq!: number | null;
  @ApiProperty({ type: Number, nullable: true }) headSeq!: number | null;
  @ApiProperty({ type: String, nullable: true }) headHash!: string | null;
}

export class RequestDetailDto {
  @ApiProperty() requestId!: string;
  @ApiProperty() createdAt!: string;
  @ApiProperty() kind!: string;
  @ApiProperty() client!: string;
  @ApiProperty({ type: String, nullable: true }) providerMember!: string | null;
  @ApiProperty() service!: string;
  @ApiProperty({ type: String, nullable: true }) subjectMasked!: string | null;
  @ApiProperty() status!: string;
  @ApiProperty() httpStatus!: number;
  @ApiProperty({ type: String, nullable: true }) detail!: string | null;
  @ApiProperty({ type: String, nullable: true }) purpose!: string | null;
  @ApiProperty({ type: String, nullable: true }) consentIdShort!: string | null;
  @ApiProperty({ type: [String] }) fieldsRequested!: string[];
  @ApiProperty({ type: [String] }) fieldsReturned!: string[];
  @ApiProperty({ type: [String] }) fieldsStripped!: string[];
  @ApiProperty({ type: [String] }) fieldsSent!: string[];
  @ApiProperty({
    type: 'object',
    additionalProperties: { type: 'string' },
    description: 'The message as it crossed CamDX: X-Road-Client, X-Road-Service, X-Road-Request-Id, X-Consent-Token (id only), X-Gateway-Signature',
  })
  requestHeaders!: Record<string, string>;
  @ApiProperty({ type: SignedHeadersDto, nullable: true }) responseHeaders!: SignedHeadersDto | null;
  @ApiProperty({ type: ChainEntryDto, nullable: true }) chain!: ChainEntryDto | null;
}

class FeedQuery {
  @ApiPropertyOptional({ default: 100 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(500)
  limit?: number;
}

@ApiTags('exchange')
@Controller('exchange')
export class ExchangeController {
  constructor(private readonly audit: AuditService) {}

  @Get('feed')
  @ApiOperation({ summary: 'Latest masked exchange messages, newest first (initial load for the live dashboard)' })
  @ApiOkResponse({ type: [FeedRowDto] })
  feed(@Query() q: FeedQuery) {
    return this.audit.recentFeed(q.limit ?? 100);
  }

  @Get('stats')
  @ApiOkResponse({ type: StatsDto })
  stats() {
    return this.audit.stats();
  }

  @Get('requests/:requestId')
  @ApiOperation({ summary: 'Drill-down: signed response headers and fields stripped by minimisation' })
  @ApiOkResponse({ type: [RequestDetailDto] })
  async detail(@Param('requestId') requestId: string) {
    const rows = await this.audit.detail(requestId);
    if (rows.length === 0) throw new NotFoundException({ error: 'NOT_FOUND', message: 'Unknown request id' });
    return rows;
  }

  @Get('chain')
  @ApiOperation({ summary: 'Re-compute the audit hash chain (tamper evidence)' })
  @ApiOkResponse({ type: ChainCheckDto })
  chain() {
    return this.audit.verifyChain();
  }

  /** SSE fallback for Supabase Realtime: same masked rows, plus a heartbeat every 15 s. */
  @Sse('stream')
  @ApiOperation({ summary: 'Server-Sent Events: live masked feed (fallback when Supabase Realtime is not configured)' })
  stream(): Observable<MessageEvent> {
    return merge(
      this.audit.feed$.pipe(map((row) => ({ type: row.kind === 'RESET' ? 'reset' : 'feed', data: row }) as MessageEvent)),
      interval(15_000).pipe(map(() => ({ type: 'ping', data: { t: Date.now() } }) as MessageEvent)),
    );
  }
}

@ApiTags('admin')
@Controller('admin')
export class AdminController {
  constructor(private readonly audit: AuditService) {}

  @Post('reset')
  @HttpCode(200)
  @ApiOperation({ summary: '[demo] Wipe audit log, feed, outbox and holders (requires DEMO_ADMIN=true)' })
  async reset() {
    if (optionalEnv('DEMO_ADMIN', 'false') !== 'true') throw new ForbiddenException({ error: 'DEMO_ADMIN_DISABLED', message: 'Set DEMO_ADMIN=true' });
    await this.audit.resetRuntime();
    return { ok: true };
  }
}
