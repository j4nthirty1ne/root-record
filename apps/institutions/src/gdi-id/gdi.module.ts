import { Body, Controller, Get, HttpCode, Injectable, Module, OnModuleDestroy, Param, Post, Query, UseGuards } from '@nestjs/common';
import { ApiCreatedResponse, ApiOkResponse, ApiOperation, ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import {
  AGE_OF_SELF_CONSENT,
  ConsentClaims,
  ConsentDecidedData,
  ErrorCode,
  EventType,
  GatewayEvent,
  MemberCode,
  RecordCorrectedData,
  RecordField,
  RootRecordView,
  ServiceCode,
  ageInYears,
  decodeJwtUnsafe,
} from '@rr/shared';
import { IsNotEmpty, IsOptional, IsString, Matches } from 'class-validator';
import { apiError } from '../common/api-error';
import { FieldChangeDto, PartialRecordDto } from '../common/api-docs';
import { GatewayEventDto } from '../common/event.dto';
import { GatewayClient } from '../common/gateway-client';
import { GatewayRequestGuard } from '../common/gateway-request.guard';
import { pgAdapter } from '../common/prisma-adapter';
import { FieldChange, applyCorrection } from '../common/record-sync';
import { AccessRequest, IdApplication, Prisma, PrismaClient } from './generated/prisma/client';

@Injectable()
export class GdiPrisma extends PrismaClient implements OnModuleDestroy {
  constructor() {
    super({ adapter: pgAdapter() });
  }
  async onModuleDestroy(): Promise<void> {
    await this.$disconnect();
  }
}

const RID = /^KH-\d{6}-\d{4}-\d{6}$/;

class IdApplicationDtoIn {
  @ApiProperty({ example: 'KH-171001-2011-000001' }) @Matches(RID) rootRecordId!: string;
  @ApiProperty({ description: 'Consent token collected by GDI (API path)' }) @IsString() @IsNotEmpty() consentToken!: string;
}

class AccessRequestDtoIn {
  @ApiProperty({ example: 'KH-171001-2011-000001' }) @Matches(RID) rootRecordId!: string;
}

class AppQuery {
  @ApiPropertyOptional() @IsOptional() @IsString() rootRecordId?: string;
}

// ── responses ─────────────────────────────────────────────────────────────
class IdApplicationDto {
  @ApiProperty() id!: string;
  @ApiProperty() rootRecordId!: string;
  @ApiProperty({ example: 'AWAITING_BIOMETRICS' }) status!: string;
  @ApiProperty({ type: PartialRecordDto }) prefilled!: PartialRecordDto;
  @ApiProperty({ type: [FieldChangeDto] }) changeLog!: FieldChangeDto[];
  @ApiProperty({ type: String, nullable: true }) consentId!: string | null;
  @ApiProperty() createdAt!: string;
  @ApiProperty() updatedAt!: string;
}

class GdiAccessRequestDto {
  @ApiProperty() id!: string;
  @ApiProperty() rootRecordId!: string;
  @ApiProperty({ type: String, nullable: true }) consentRequestId!: string | null;
  @ApiProperty({ enum: ['REQUESTED', 'DONE', 'REJECTED', 'REJECTED_TOO_YOUNG', 'FAILED'] }) status!: string;
  @ApiProperty({ type: [String] }) fieldsReceived!: string[];
  @ApiProperty({ type: String, nullable: true }) errorCode!: string | null;
  @ApiProperty({ type: String, nullable: true }) errorMessage!: string | null;
  @ApiProperty({ type: String, nullable: true }) consentId!: string | null;
  @ApiProperty({ type: String, nullable: true }) applicationId!: string | null;
  @ApiProperty({ type: IdApplicationDto, nullable: true }) application!: IdApplicationDto | null;
  @ApiProperty() createdAt!: string;
  @ApiProperty() updatedAt!: string;
}

class ApplyResultDto {
  @ApiProperty({ type: IdApplicationDto }) application!: IdApplicationDto;
  @ApiProperty({ type: [String] }) fieldsReceived!: string[];
  @ApiPropertyOptional() gatewayRequestId?: string;
}

export const GDI_MIN_AGE = AGE_OF_SELF_CONSENT; // 15
export const GDI_FIELDS: RecordField[] = [
  RecordField.nameKh,
  RecordField.nameLatin,
  RecordField.dateOfBirth,
  RecordField.sex,
  RecordField.lunarDateOfBirth,
  RecordField.placeOfBirth,
  RecordField.parents,
  RecordField.parentNids,
  RecordField.nationality,
];

@Injectable()
export class GdiService {
  private readonly gateway = new GatewayClient(MemberCode.GDI);

  constructor(private readonly db: GdiPrisma) {}

  private presentApp(a: IdApplication) {
    return {
      ...a,
      prefilled: a.prefilled as PartialRecordDto,
      changeLog: (a.changeLog as unknown as FieldChange[]) ?? [],
      createdAt: a.createdAt.toISOString(),
      updatedAt: a.updatedAt.toISOString(),
    };
  }

  private async presentAccess(a: AccessRequest) {
    const app = a.applicationId ? await this.db.idApplication.findUnique({ where: { id: a.applicationId } }) : null;
    const { preview: _preview, ...rest } = a;
    return { ...rest, application: app ? this.presentApp(app) : null, createdAt: a.createdAt.toISOString(), updatedAt: a.updatedAt.toISOString() };
  }

  /** Ask CamDigiKey (via CamDX) — for a 15+ applicant the request goes to the young person themself. */
  async requestAccess(dto: AccessRequestDtoIn) {
    const res = await this.gateway.call<{ id: string }>({
      method: 'POST',
      member: MemberCode.CAMDIGIKEY,
      service: ServiceCode.createConsentRequest,
      body: { purpose: 'NATIONAL_ID_APPLICATION', fields: GDI_FIELDS, subjectRootRecordId: dto.rootRecordId },
    });
    const ar = await this.db.accessRequest.create({ data: { rootRecordId: dto.rootRecordId, consentRequestId: res.body.id, fieldsReceived: [] } });
    return this.presentAccess(ar);
  }

  async accessRequest(id: string) {
    const a = await this.db.accessRequest.findUnique({ where: { id } });
    if (!a) throw apiError(404, ErrorCode.NOT_FOUND, `Access request ${id} not found`);
    return this.presentAccess(a);
  }

  async accessRequests() {
    const rows = await this.db.accessRequest.findMany({ orderBy: { createdAt: 'desc' }, take: 20 });
    return Promise.all(rows.map((a) => this.presentAccess(a)));
  }

  private async onConsentDecided(d: ConsentDecidedData) {
    const ar = await this.db.accessRequest.findUnique({ where: { consentRequestId: d.consentRequestId } });
    if (!ar || ar.status !== 'REQUESTED') return { ignored: true };
    if (d.status !== 'APPROVED') {
      await this.db.accessRequest.update({ where: { id: ar.id }, data: { status: 'REJECTED', errorCode: 'CONSENT_DENIED', errorMessage: 'Access was denied in CamDigiKey' } });
      return { updated: true };
    }
    try {
      const tok = await this.gateway.call<{ consentToken: string }>({ method: 'GET', member: MemberCode.CAMDIGIKEY, service: ServiceCode.getConsentToken, path: d.consentRequestId });
      const { application, fieldsReceived } = await this.applyWithToken(ar.rootRecordId, tok.body.consentToken);
      await this.db.accessRequest.update({ where: { id: ar.id }, data: { status: 'DONE', applicationId: application.id, fieldsReceived, consentId: application.consentId } });
    } catch (err) {
      const body = (err as { getResponse?: () => { error?: string; message?: string } }).getResponse?.() ?? {};
      await this.db.accessRequest.update({
        where: { id: ar.id },
        data: {
          status: body.error === ErrorCode.SUBJECT_TOO_YOUNG ? 'REJECTED_TOO_YOUNG' : 'FAILED',
          errorCode: body.error ?? 'ERROR',
          errorMessage: body.message ?? String(err),
        },
      });
    }
    return { updated: true };
  }

  private async applyWithToken(rootRecordId: string, consentToken: string) {
    const res = await this.gateway.call<Partial<RootRecordView>>({
      method: 'GET',
      member: MemberCode.MOI,
      service: ServiceCode.getRecord,
      path: rootRecordId,
      consentToken,
    });
    const r = res.body;
    if (!r.dateOfBirth) throw apiError(422, 'INSUFFICIENT_DATA', 'Consent must include dateOfBirth', { fieldsReceived: Object.keys(r) });
    const age = ageInYears(r.dateOfBirth);
    if (age < GDI_MIN_AGE) {
      throw apiError(422, ErrorCode.SUBJECT_TOO_YOUNG, `National ID cards are issued from age ${GDI_MIN_AGE}; subject is ${age}`);
    }
    const app = await this.db.idApplication.create({
      data: {
        rootRecordId,
        status: 'AWAITING_BIOMETRICS',
        prefilled: r as Prisma.InputJsonValue,
        consentId: decodeJwtUnsafe<ConsentClaims>(consentToken)?.jti ?? null,
      },
    });
    return { application: this.presentApp(app), fieldsReceived: Object.keys(r), gatewayRequestId: res.requestId };
  }

  /** API path: apply with a consent token already collected. */
  apply(dto: IdApplicationDtoIn) {
    return this.applyWithToken(dto.rootRecordId, dto.consentToken);
  }

  async get(id: string) {
    const a = await this.db.idApplication.findUnique({ where: { id } });
    if (!a) throw apiError(404, ErrorCode.NOT_FOUND, `Application ${id} not found`);
    return this.presentApp(a);
  }

  async list(rootRecordId?: string) {
    const rows = await this.db.idApplication.findMany({ where: rootRecordId ? { rootRecordId } : {}, orderBy: { createdAt: 'desc' } });
    return rows.map((a) => this.presentApp(a));
  }

  async onEvent(ev: GatewayEventDto) {
    if (ev.eventType === EventType.ConsentDecided) return this.onConsentDecided(ev.data as unknown as ConsentDecidedData);
    if (ev.eventType !== EventType.RecordCorrected) return { ignored: true };
    const event = ev as unknown as GatewayEvent<RecordCorrectedData>;
    const apps = await this.db.idApplication.findMany({ where: { rootRecordId: ev.subjectRootRecordId } });
    let updated = 0;
    for (const a of apps) {
      const log = (a.changeLog as unknown as FieldChange[]) ?? [];
      if (log.some((c) => c.sourceEventId === ev.eventId)) continue;
      const { next, changes } = applyCorrection(a.prefilled as Record<string, unknown>, event);
      if (changes.length === 0) continue;
      await this.db.idApplication.update({
        where: { id: a.id },
        data: { prefilled: next as Prisma.InputJsonValue, changeLog: [...log, ...changes] as unknown as Prisma.InputJsonValue },
      });
      updated++;
    }
    return { updatedApplications: updated };
  }
}

@ApiTags('gdi-id')
@Controller('gdi')
export class GdiController {
  constructor(private readonly svc: GdiService) {}

  @Post('access-requests')
  @ApiOperation({ summary: 'Request consent for a first ID card; on approval the application is pre-filled automatically' })
  @ApiCreatedResponse({ type: GdiAccessRequestDto })
  requestAccess(@Body() dto: AccessRequestDtoIn) {
    return this.svc.requestAccess(dto);
  }

  @Get('access-requests')
  @ApiOkResponse({ type: [GdiAccessRequestDto] })
  accessRequests() {
    return this.svc.accessRequests();
  }

  @Get('access-requests/:id')
  @ApiOkResponse({ type: GdiAccessRequestDto })
  accessRequest(@Param('id') id: string) {
    return this.svc.accessRequest(id);
  }

  @Post('id-applications')
  @ApiOperation({ summary: 'Apply for a first national ID (15+) with a collected consent token (API path)' })
  @ApiCreatedResponse({ type: ApplyResultDto })
  apply(@Body() dto: IdApplicationDtoIn) {
    return this.svc.apply(dto);
  }

  @Get('id-applications')
  @ApiOkResponse({ type: [IdApplicationDto] })
  list(@Query() q: AppQuery) {
    return this.svc.list(q.rootRecordId);
  }

  @Get('id-applications/:id')
  @ApiOkResponse({ type: IdApplicationDto })
  get(@Param('id') id: string) {
    return this.svc.get(id);
  }

  @Post('events')
  @HttpCode(200)
  @UseGuards(GatewayRequestGuard)
  @ApiOperation({ summary: '[gateway only] Event delivery (consent.decided, record.corrected)' })
  onEvent(@Body() ev: GatewayEventDto) {
    return this.svc.onEvent(ev);
  }
}

@Module({ controllers: [GdiController], providers: [GdiPrisma, GdiService] })
export class GdiIdModule {}
