import { Body, Controller, Get, HttpCode, Injectable, Module, OnModuleDestroy, Param, Post, Query, UseGuards } from '@nestjs/common';
import { ApiCreatedResponse, ApiOkResponse, ApiOperation, ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import {
  AGE_OF_SELF_CONSENT,
  ConsentClaims,
  ConsentDecidedData,
  ConsentRevokedData,
  ErrorCode,
  EventType,
  GatewayEvent,
  HEIGHT_CM_RANGE,
  MemberCode,
  NationalIdCard,
  RecordCorrectedData,
  RecordField,
  RootRecordView,
  ServiceCode,
  ageInYears,
  decodeJwtUnsafe,
} from '@rr/shared';
import { IsInt, IsNotEmpty, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';
import { apiError } from '../common/api-error';
import { FieldChangeDto, NationalIdCardDto, PartialRecordDto } from '../common/api-docs';
import { GatewayEventDto } from '../common/event.dto';
import { GatewayClient } from '../common/gateway-client';
import { GatewayRequestGuard } from '../common/gateway-request.guard';
import { pgAdapter } from '../common/prisma-adapter';
import { FieldChange, applyCorrection, pullCorrection } from '../common/record-sync';
import { AccessRequest, IdApplication, Prisma, PrismaClient } from './generated/prisma/client';
import { IsKidc, KIDC_DESCRIPTION } from '../common/is-kidc';

@Injectable()
export class GdiPrisma extends PrismaClient implements OnModuleDestroy {
  constructor() {
    super({ adapter: pgAdapter() });
  }
  async onModuleDestroy(): Promise<void> {
    await this.$disconnect();
  }
}

class IdApplicationDtoIn {
  @ApiProperty({ example: '1155679172', description: KIDC_DESCRIPTION }) @IsKidc() rootRecordId!: string;
  @ApiProperty({ description: 'Consent token collected by GDI (API path)' }) @IsString() @IsNotEmpty() consentToken!: string;
}

class GdiAccessRequestDtoIn {
  @ApiProperty({ example: '1155679172', description: KIDC_DESCRIPTION }) @IsKidc() rootRecordId!: string;
}

/** Taken at the counter with the photo and fingerprints (photo and fingerprints themselves are not modelled). */
class IssueCardDtoIn {
  @ApiProperty({ example: 168, minimum: HEIGHT_CM_RANGE.min, maximum: HEIGHT_CM_RANGE.max, description: 'កំពស់, in cm' })
  @IsInt()
  @Min(HEIGHT_CM_RANGE.min)
  @Max(HEIGHT_CM_RANGE.max)
  heightCm!: number;

  @ApiPropertyOptional({ example: 'ប្រជ្រុយ ០,២ស.ម ក្រោមត្រចៀកស្តាំ', maxLength: 120, description: 'ភិនភាគ: visible marks, if any' })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  distinguishingMarks?: string;
}

class AppQuery {
  @ApiPropertyOptional() @IsOptional() @IsString() rootRecordId?: string;
}

// ── responses ─────────────────────────────────────────────────────────────
class IdApplicationDto {
  @ApiProperty() id!: string;
  @ApiProperty() rootRecordId!: string;
  @ApiProperty({ enum: ['AWAITING_BIOMETRICS', 'ISSUED'] }) status!: string;
  @ApiProperty({ type: PartialRecordDto }) prefilled!: PartialRecordDto;
  @ApiProperty({ type: [FieldChangeDto] }) changeLog!: FieldChangeDto[];
  @ApiProperty({ type: String, nullable: true }) consentId!: string | null;
  @ApiProperty({ type: Number, nullable: true }) heightCm!: number | null;
  @ApiProperty({ type: String, nullable: true }) distinguishingMarks!: string | null;
  @ApiProperty({ type: String, nullable: true, description: 'National ID number, once issued' }) nid!: string | null;
  @ApiProperty({ type: NationalIdCardDto, nullable: true, description: 'The card as entered in the national ID register' }) card!: NationalIdCardDto | null;
  @ApiProperty({ type: String, nullable: true }) issuedAt!: string | null;
  @ApiProperty() createdAt!: string;
  @ApiProperty() updatedAt!: string;
}

class GdiAccessRequestDto {
  @ApiProperty() id!: string;
  @ApiProperty() rootRecordId!: string;
  @ApiProperty({ type: String, nullable: true }) consentRequestId!: string | null;
  @ApiProperty({ enum: ['REQUESTED', 'DONE', 'REJECTED', 'REJECTED_TOO_YOUNG', 'REVOKED', 'FAILED'] }) status!: string;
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

class IssueResultDto {
  @ApiProperty({ type: IdApplicationDto }) application!: IdApplicationDto;
  @ApiProperty() gatewayRequestId!: string;
}

export const GDI_MIN_AGE = AGE_OF_SELF_CONSENT; // 15
/** Everything on the birth record, including both parents in full. */
export const GDI_FIELDS: string[] = Object.values(RecordField).filter((f) => f !== RecordField.kidc);

@Injectable()
export class GdiService {
  private readonly gateway = new GatewayClient(MemberCode.GDI);

  constructor(private readonly db: GdiPrisma) {}

  private presentApp(a: IdApplication) {
    return {
      ...a,
      prefilled: a.prefilled as PartialRecordDto,
      changeLog: (a.changeLog as unknown as FieldChange[]) ?? [],
      card: (a.card as unknown as NationalIdCard | null) ?? null,
      issuedAt: a.issuedAt?.toISOString() ?? null,
      createdAt: a.createdAt.toISOString(),
      updatedAt: a.updatedAt.toISOString(),
    };
  }

  private async presentAccess(a: AccessRequest) {
    const app = a.applicationId ? await this.db.idApplication.findUnique({ where: { id: a.applicationId } }) : null;
    const { preview: _preview, ...rest } = a;
    return { ...rest, application: app ? this.presentApp(app) : null, createdAt: a.createdAt.toISOString(), updatedAt: a.updatedAt.toISOString() };
  }

  /** Ask the family in the citizen portal (via CamDX) — for a 15+ applicant with a portal account, the young person themself. */
  async requestAccess(dto: GdiAccessRequestDtoIn) {
    const res = await this.gateway.call<{ id: string }>({
      method: 'POST',
      member: MemberCode.PORTAL,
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

  /** The family withdrew its consent before the application was pre-filled: the request is closed. */
  private async onConsentRevoked(d: ConsentRevokedData) {
    const ar = await this.db.accessRequest.findUnique({ where: { consentRequestId: d.consentRequestId } });
    if (!ar || ar.status !== 'REQUESTED') return { ignored: true };
    await this.db.accessRequest.update({
      where: { id: ar.id },
      data: { status: 'REVOKED', errorCode: 'CONSENT_REVOKED', errorMessage: 'The family withdrew its consent in the citizen portal' },
    });
    return { updated: true };
  }

  private async onConsentDecided(d: ConsentDecidedData) {
    const ar = await this.db.accessRequest.findUnique({ where: { consentRequestId: d.consentRequestId } });
    if (!ar || ar.status !== 'REQUESTED') return { ignored: true };
    if (d.status !== 'APPROVED') {
      await this.db.accessRequest.update({ where: { id: ar.id }, data: { status: 'REJECTED', errorCode: 'CONSENT_DENIED', errorMessage: 'Access was denied in the citizen portal' } });
      return { updated: true };
    }
    try {
      const tok = await this.gateway.call<{ consentToken: string }>({ method: 'GET', member: MemberCode.PORTAL, service: ServiceCode.getConsentToken, path: d.consentRequestId });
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
    if (!r.dob) throw apiError(422, 'INSUFFICIENT_DATA', 'Consent must include dob', { fieldsReceived: Object.keys(r) });
    const age = ageInYears(r.dob);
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

  /**
   * Photo and fingerprints taken: ask the national ID register (MOI, via CamDX) to enter the card. The register
   * assigns the number and fills the card from the root record; GDI sends only what it measured at the counter.
   */
  async issue(id: string, dto: IssueCardDtoIn) {
    const a = await this.db.idApplication.findUnique({ where: { id } });
    if (!a) throw apiError(404, ErrorCode.NOT_FOUND, `Application ${id} not found`);
    if (a.status !== 'AWAITING_BIOMETRICS') {
      throw apiError(409, ErrorCode.ALREADY_EXISTS, a.nid ? `Card already issued: ${a.nid}` : `Application is ${a.status}`, { nid: a.nid });
    }
    const distinguishingMarks = dto.distinguishingMarks?.trim() || null;
    const res = await this.gateway.call<NationalIdCard>({
      method: 'POST',
      member: MemberCode.MOI,
      service: ServiceCode.registerNationalId,
      path: a.rootRecordId,
      body: { heightCm: dto.heightCm, ...(distinguishingMarks ? { distinguishingMarks } : {}) },
    });
    const card = res.body;
    const updated = await this.db.idApplication.update({
      where: { id },
      data: { status: 'ISSUED', heightCm: dto.heightCm, distinguishingMarks, nid: card.nid, card: card as unknown as Prisma.InputJsonValue, issuedAt: new Date() },
    });
    return { application: this.presentApp(updated), gatewayRequestId: res.requestId };
  }

  async list(rootRecordId?: string) {
    const rows = await this.db.idApplication.findMany({ where: rootRecordId ? { rootRecordId } : {}, orderBy: { createdAt: 'desc' } });
    return rows.map((a) => this.presentApp(a));
  }

  async onEvent(ev: GatewayEventDto) {
    if (ev.eventType === EventType.ConsentDecided) return this.onConsentDecided(ev.data as unknown as ConsentDecidedData);
    if (ev.eventType === EventType.ConsentRevoked) return this.onConsentRevoked(ev.data as unknown as ConsentRevokedData);
    if (ev.eventType !== EventType.RecordCorrected) return { ignored: true };
    const event = ev as unknown as GatewayEvent<RecordCorrectedData>;
    const apps = await this.db.idApplication.findMany({ where: { rootRecordId: ev.subjectRootRecordId } });
    const pending = apps.filter((a) => !((a.changeLog as unknown as FieldChange[]) ?? []).some((c) => c.sourceEventId === ev.eventId));
    if (pending.length === 0) return { updatedApplications: 0 };
    // The notice names the fields only: pull the new values through CamDX.
    const record = await pullCorrection(this.gateway, event);
    let updated = 0;
    for (const a of pending) {
      const log = (a.changeLog as unknown as FieldChange[]) ?? [];
      if (log.some((c) => c.sourceEventId === ev.eventId)) continue;
      const { next, changes } = applyCorrection(a.prefilled as Record<string, unknown>, event, record);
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
  requestAccess(@Body() dto: GdiAccessRequestDtoIn) {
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

  @Post('id-applications/:id/issue')
  @ApiOperation({
    summary: 'Photo and fingerprints taken: issue the card. The national ID register (MOI/CIVIL_REGISTRY/registerNationalId via CamDX) assigns the number',
  })
  @ApiCreatedResponse({ type: IssueResultDto })
  issue(@Param('id') id: string, @Body() dto: IssueCardDtoIn) {
    return this.svc.issue(id, dto);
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
