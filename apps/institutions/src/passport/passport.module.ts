import { Body, Controller, Get, HttpCode, Injectable, Logger, Module, OnModuleDestroy, Param, Post, Query, Req, UseGuards } from '@nestjs/common';
import { ApiCreatedResponse, ApiOkResponse, ApiOperation, ApiProperty, ApiPropertyOptional, ApiQuery, ApiSecurity, ApiTags } from '@nestjs/swagger';
import {
  ConsentClaims,
  ConsentDecidedData,
  ConsentRevokedData,
  ErrorCode,
  EventType,
  GatewayEvent,
  MemberCode,
  PASSPORT_APPLICATION_STATUS,
  PASSPORT_MIN_AGE,
  PASSPORT_VALID_YEARS,
  RecordCorrectedData,
  RecordField,
  RootRecordView,
  ServiceCode,
  addYears,
  ageInYears,
  decodeJwtUnsafe,
  parseDateOnly,
  printedFieldsChanged,
  todayIct,
  type NotificationKind,
  type PassportApplicationStatus,
} from '@rr/shared';
import { randomInt } from 'node:crypto';
import { IsNotEmpty, IsOptional, IsString, Matches } from 'class-validator';
import { apiError } from '../common/api-error';
import { PartialRecordDto } from '../common/api-docs';
import { GatewayEventDto } from '../common/event.dto';
import { GatewayClient } from '../common/gateway-client';
import { GatewayRequest, GatewayRequestGuard } from '../common/gateway-request.guard';
import { pgAdapter } from '../common/prisma-adapter';
import { FieldChange, applyCorrection, pullCorrection } from '../common/record-sync';
import { PassportApplication, Prisma, PrismaClient } from './generated/prisma/client';
import { IsKidc, KIDC_DESCRIPTION, KIDC_EXAMPLE } from '../common/is-kidc';

@Injectable()
export class PassportPrisma extends PrismaClient implements OnModuleDestroy {
  constructor() {
    super({ adapter: pgAdapter() });
  }
  async onModuleDestroy(): Promise<void> {
    await this.$disconnect();
  }
}

class PassportApplicationDto {
  @ApiProperty({ example: KIDC_EXAMPLE, description: KIDC_DESCRIPTION }) @IsKidc() rootRecordId!: string;
  @ApiProperty() @IsString() @IsNotEmpty() consentToken!: string;
}

class AppQuery {
  @ApiPropertyOptional() @IsOptional() @IsString() rootRecordId?: string;
}

// ── Flow 4: a passport applied for in the citizen portal by the adult themself ──
/** The passport offices a person can choose (prototype list). */
export const PASSPORT_OFFICES = [
  { id: 'PP-PNH', name: 'Passport office, Phnom Penh', nameKh: 'ការិយាល័យលិខិតឆ្លងដែន រាជធានីភ្នំពេញ' },
  { id: 'PP-SRP', name: 'Passport service point, Siem Reap', nameKh: 'ចំណុចសេវាលិខិតឆ្លងដែន ខេត្តសៀមរាប' },
];
const officeOf = (id: string | null | undefined) => PASSPORT_OFFICES.find((o) => o.id === id) ?? null;

/** What the passport office receives from the birth record (its CamDX ACL: no parents' ID numbers, no address). */
export const PASSPORT_FIELDS: string[] = [
  RecordField.lastNameKh,
  RecordField.firstNameKh,
  RecordField.lastNameEn,
  RecordField.firstNameEn,
  RecordField.dob,
  RecordField.gender,
  RecordField.placeOfBirth,
  RecordField.nationality,
  'father.lastNameKh',
  'father.firstNameKh',
  'father.lastNameEn',
  'father.firstNameEn',
  'father.nationality',
  'mother.lastNameKh',
  'mother.firstNameKh',
  'mother.lastNameEn',
  'mother.firstNameEn',
  'mother.nationality',
];

class PassportOfficeDto {
  @ApiProperty({ example: 'PP-PNH' }) id!: string;
  @ApiProperty() name!: string;
  @ApiProperty() nameKh!: string;
}

class PassportFormDto {
  @ApiProperty({ type: [PassportOfficeDto] }) offices!: PassportOfficeDto[];
  @ApiProperty({ type: [String], description: 'Birth-record fields the passport office receives with the consent' }) fields!: string[];
  @ApiProperty({ example: 18 }) minAge!: number;
}

class SubmitPassportApplicationInDto {
  @ApiProperty({ example: '1938472616', description: KIDC_DESCRIPTION }) @IsKidc() rootRecordId!: string;
  @ApiProperty({ example: '100000011', description: "The applicant's national ID number, verified by CamDigiKey" }) @Matches(/^\d{9}$/) nidNumber!: string;
  @ApiProperty({ example: 'PP-PNH' }) @IsString() @IsNotEmpty() officeId!: string;
  @ApiProperty({ description: 'The consent request the portal created (requester PASSPORT, purpose PASSPORT_APPLICATION)' }) @IsString() @IsNotEmpty() consentRequestId!: string;
}

class PassportStatusQuery {
  @ApiProperty({ example: '1938472616', description: "The signed-in person's own KIDC" }) @IsKidc() kidc!: string;
}

class PassportStatusDto {
  @ApiProperty() id!: string;
  @ApiProperty() rootRecordId!: string;
  @ApiProperty({ type: PassportOfficeDto, nullable: true }) office!: PassportOfficeDto | null;
  @ApiProperty({ enum: ['OFFICE', 'PORTAL'] }) origin!: string;
  @ApiProperty({ enum: Object.values(PASSPORT_APPLICATION_STATUS) }) status!: string;
  @ApiProperty({ type: String, nullable: true }) passportNumber!: string | null;
  @ApiProperty({ type: String, nullable: true }) issuedAt!: string | null;
  @ApiProperty({ type: String, nullable: true }) expiresAt!: string | null;
  @ApiProperty({ type: [String], description: 'Printed fields a later birth-record correction changed (replacement needed)' }) outdatedFields!: string[];
  @ApiProperty() createdAt!: string;
}

class PassportStatusesDto {
  @ApiProperty({ type: [PassportStatusDto] }) applications!: PassportStatusDto[];
}

class ClerkPassportApplicationDto extends PassportStatusDto {
  @ApiProperty({ type: PartialRecordDto, nullable: true, description: 'From the birth record (MoI), once it arrived' }) prefilled!: PartialRecordDto | null;
  @ApiProperty({ type: String, nullable: true, description: "The applicant's ID number (verified by CamDigiKey, sent by the portal)" }) nidNumber!: string | null;
  @ApiProperty({ type: String, nullable: true }) errorCode!: string | null;
  @ApiProperty({ type: String, nullable: true }) errorMessage!: string | null;
}

/** Only the citizen portal speaks for the applicant: it signed them in with CamDigiKey and holds their consent. */
function fromPortal(req: GatewayRequest): void {
  if (req.gateway?.client.split('/')[2] !== MemberCode.PORTAL) throw apiError(403, ErrorCode.ACCESS_DENIED, 'Only the citizen portal may act for the applicant');
}

/** A passport number in the prototype's format: one letter and 7 digits. */
const passportNumber = () => `N${String(randomInt(0, 10_000_000)).padStart(7, '0')}`;

@Injectable()
export class PassportService {
  private readonly gateway = new GatewayClient(MemberCode.PASSPORT);
  private readonly log = new Logger('PASSPORT');
  constructor(private readonly db: PassportPrisma) {}

  /** API path: an application with a consent token the office already collected (adults only). */
  async apply(dto: PassportApplicationDto) {
    const res = await this.gateway.call<Partial<RootRecordView>>({
      method: 'GET',
      member: MemberCode.MOI,
      service: ServiceCode.getRecord,
      path: dto.rootRecordId,
      consentToken: dto.consentToken,
    });
    const r = res.body;
    if (!r.dob) throw apiError(422, 'INSUFFICIENT_DATA', 'Consent must include dob');
    const age = ageInYears(r.dob);
    if (age < PASSPORT_MIN_AGE) throw apiError(422, ErrorCode.SUBJECT_TOO_YOUNG, `Passport applications require age ${PASSPORT_MIN_AGE}+; subject is ${age}`);
    const app = await this.db.passportApplication.create({
      data: {
        rootRecordId: dto.rootRecordId,
        status: 'AWAITING_BIOMETRICS',
        prefilled: r as Prisma.InputJsonValue,
        consentId: decodeJwtUnsafe<ConsentClaims>(dto.consentToken)?.jti ?? null,
      },
    });
    return { application: app, fieldsReceived: Object.keys(r), gatewayRequestId: res.requestId };
  }

  list(rootRecordId?: string) {
    return this.db.passportApplication.findMany({ where: rootRecordId ? { rootRecordId } : {} });
  }

  // ── Flow 4 ──
  form() {
    return { offices: PASSPORT_OFFICES, fields: PASSPORT_FIELDS, minAge: PASSPORT_MIN_AGE };
  }

  private statusOf(a: PassportApplication): PassportApplicationStatus {
    if (a.status === 'ISSUED') return PASSPORT_APPLICATION_STATUS.ISSUED;
    if (a.status === 'AWAITING_BIOMETRICS') return PASSPORT_APPLICATION_STATUS.READY_FOR_COUNTER;
    if (a.status === 'SENT') return PASSPORT_APPLICATION_STATUS.SENT;
    if (a.status === 'WITHDRAWN') return PASSPORT_APPLICATION_STATUS.WITHDRAWN;
    return PASSPORT_APPLICATION_STATUS.FAILED;
  }

  private present(a: PassportApplication) {
    return {
      id: a.id,
      rootRecordId: a.rootRecordId,
      office: officeOf(a.officeId),
      origin: a.origin,
      status: this.statusOf(a),
      passportNumber: a.passportNumber,
      issuedAt: a.issuedAt?.toISOString() ?? null,
      expiresAt: a.expiresAt ? a.expiresAt.toISOString().slice(0, 10) : null,
      outdatedFields: a.outdatedFields,
      createdAt: a.createdAt.toISOString(),
    };
  }

  /**
   * The adult's application from the portal, with the consent request the portal created (requester PASSPORT). The
   * record then arrives as for any requester: consent.decided → collect the token once → getRecord (18+ at CamDX).
   */
  async submitFromPortal(dto: SubmitPassportApplicationInDto) {
    if (!officeOf(dto.officeId)) throw apiError(422, 'UNKNOWN_OFFICE', `No passport office ${dto.officeId}`, { offices: PASSPORT_OFFICES.map((o) => o.id) });
    const open = await this.db.passportApplication.findFirst({ where: { rootRecordId: dto.rootRecordId, status: { in: ['SENT', 'AWAITING_BIOMETRICS', 'ISSUED'] } } });
    if (open) throw apiError(409, open.status === 'ISSUED' ? 'HAS_PASSPORT' : 'ALREADY_APPLIED', open.status === 'ISSUED' ? 'A passport was already issued (renewal is a future plan)' : 'A passport application is already open');
    const a = await this.db.passportApplication.create({
      data: { rootRecordId: dto.rootRecordId, status: 'SENT', origin: 'PORTAL', officeId: dto.officeId, nidNumber: dto.nidNumber, consentRequestId: dto.consentRequestId },
    });
    return this.present(a);
  }

  /** The person's own applications (through the portal), newest first. */
  async statusFor(kidc: string) {
    const rows = await this.db.passportApplication.findMany({ where: { rootRecordId: kidc }, orderBy: { createdAt: 'desc' } });
    return { applications: rows.map((a) => this.present(a)) };
  }

  /** The office's list (newest first), with the record once it arrived. */
  async clerkList() {
    const rows = await this.db.passportApplication.findMany({ orderBy: { createdAt: 'desc' }, take: 50 });
    return rows.map((a) => this.clerkView(a));
  }

  private clerkView(a: PassportApplication) {
    return { ...this.present(a), prefilled: (a.prefilled as PartialRecordDto | null) ?? null, nidNumber: a.nidNumber, errorCode: a.errorCode, errorMessage: a.errorMessage };
  }

  /** At the counter: photo and fingerprints taken → the passport is issued (number, 10 years). */
  async issue(id: string) {
    const a = await this.db.passportApplication.findUnique({ where: { id } });
    if (!a) throw apiError(404, ErrorCode.NOT_FOUND, `Passport application ${id} not found`);
    if (a.status !== 'AWAITING_BIOMETRICS') throw apiError(409, 'APPLICATION_NOT_READY', `The application is ${a.status}`);
    const issuedDate = todayIct();
    let done: PassportApplication | null = null;
    for (let attempt = 0; attempt < 10 && !done; attempt++) {
      try {
        done = await this.db.passportApplication.update({
          where: { id },
          data: { status: 'ISSUED', passportNumber: passportNumber(), issuedAt: new Date(), expiresAt: parseDateOnly(addYears(issuedDate, PASSPORT_VALID_YEARS)) },
        });
      } catch (err) {
        if ((err as { code?: string }).code !== 'P2002') throw err; // a taken number: draw again
      }
    }
    if (!done) throw new Error('Could not allocate an unused passport number');
    if (done.origin === 'PORTAL') await this.tellPerson(done.rootRecordId, 'PASSPORT_ISSUED');
    return this.clerkView(done);
  }

  /** The person hears about it in the portal (a kind and a link). For an adult, the portal tells the person, not the parents. */
  private async tellPerson(rootRecordId: string, kind: NotificationKind) {
    try {
      await this.gateway.call({ method: 'POST', member: MemberCode.PORTAL, service: ServiceCode.notifyCitizen, body: { subjects: [rootRecordId], kind, link: '/portal?passport=status' } });
    } catch (err) {
      this.log.warn(`notifyCitizen ${kind} failed: ${String(err)}`);
    }
  }

  private async onConsentDecided(d: ConsentDecidedData) {
    const a = await this.db.passportApplication.findUnique({ where: { consentRequestId: d.consentRequestId } });
    if (!a || a.status !== 'SENT') return { ignored: true };
    if (d.status !== 'APPROVED') {
      await this.db.passportApplication.update({ where: { id: a.id }, data: { status: 'FAILED', errorCode: 'CONSENT_DENIED', errorMessage: 'Consent was refused in the citizen portal' } });
      return { updated: true };
    }
    try {
      const tok = await this.gateway.call<{ consentToken: string }>({ method: 'GET', member: MemberCode.PORTAL, service: ServiceCode.getConsentToken, path: d.consentRequestId });
      const rec = await this.gateway.call<Partial<RootRecordView>>({ method: 'GET', member: MemberCode.MOI, service: ServiceCode.getRecord, path: a.rootRecordId, consentToken: tok.body.consentToken });
      await this.db.passportApplication.update({
        where: { id: a.id },
        data: { status: 'AWAITING_BIOMETRICS', prefilled: rec.body as Prisma.InputJsonValue, consentId: decodeJwtUnsafe<ConsentClaims>(tok.body.consentToken)?.jti ?? null },
      });
      await this.tellPerson(a.rootRecordId, 'PASSPORT_APPLICATION_READY');
    } catch (err) {
      const body = (err as { getResponse?: () => { error?: string; message?: string } }).getResponse?.() ?? {};
      await this.db.passportApplication.update({ where: { id: a.id }, data: { status: 'FAILED', errorCode: body.error ?? 'ERROR', errorMessage: body.message ?? String(err) } });
    }
    return { updated: true };
  }

  /**
   * Flow 5 (option 1): a correction changed what is printed on an issued passport. It stays valid until replaced, but
   * differs from the birth record: the office marks it and tells the person (the replacement is a future plan).
   */
  private async flagIssuedPassport(rootRecordId: string, changedFields: string[]) {
    const printed = printedFieldsChanged(changedFields);
    if (!printed.length) return;
    const issued = await this.db.passportApplication.findMany({ where: { rootRecordId, status: 'ISSUED' } });
    for (const a of issued) {
      const fields = [...new Set([...a.outdatedFields, ...printed])];
      if (fields.length === a.outdatedFields.length) continue;
      await this.db.passportApplication.update({ where: { id: a.id }, data: { outdatedFields: fields, outdatedAt: a.outdatedAt ?? new Date() } });
      await this.tellPerson(rootRecordId, 'PASSPORT_REPLACEMENT_NEEDED');
    }
  }

  /** The person withdrew the consent before the record arrived: the application is closed. */
  private async onConsentRevoked(d: ConsentRevokedData) {
    const a = await this.db.passportApplication.findUnique({ where: { consentRequestId: d.consentRequestId } });
    if (!a || a.status !== 'SENT') return { ignored: true };
    await this.db.passportApplication.update({ where: { id: a.id }, data: { status: 'WITHDRAWN', errorCode: 'CONSENT_REVOKED', errorMessage: 'The consent was withdrawn in the citizen portal' } });
    return { updated: true };
  }

  async onEvent(ev: GatewayEventDto) {
    if (ev.eventType === EventType.ConsentDecided) return this.onConsentDecided(ev.data as unknown as ConsentDecidedData);
    if (ev.eventType === EventType.ConsentRevoked) return this.onConsentRevoked(ev.data as unknown as ConsentRevokedData);
    if (ev.eventType !== EventType.RecordCorrected) return { ignored: true };
    const event = ev as unknown as GatewayEvent<RecordCorrectedData>;
    await this.flagIssuedPassport(ev.subjectRootRecordId, event.data.changedFields);
    const apps = (await this.db.passportApplication.findMany({ where: { rootRecordId: ev.subjectRootRecordId } })).filter((a) => a.prefilled);
    const pending = apps.filter((a) => !((a.changeLog as unknown as FieldChange[]) ?? []).some((c) => c.sourceEventId === ev.eventId));
    if (pending.length === 0) return { ok: true };
    // The notice names the fields only: pull the new values through CamDX.
    const record = await pullCorrection(this.gateway, event);
    for (const a of pending) {
      const log = (a.changeLog as unknown as FieldChange[]) ?? [];
      if (log.some((c) => c.sourceEventId === ev.eventId)) continue;
      const { next, changes } = applyCorrection(a.prefilled as Record<string, unknown>, event, record);
      if (changes.length === 0) continue;
      await this.db.passportApplication.update({
        where: { id: a.id },
        data: { prefilled: next as Prisma.InputJsonValue, changeLog: [...log, ...changes] as unknown as Prisma.InputJsonValue },
      });
    }
    return { ok: true };
  }
}

@ApiTags('passport')
@Controller('passport')
export class PassportController {
  constructor(private readonly svc: PassportService) {}

  @Post('applications')
  @ApiOperation({ summary: 'Passport application (18+), pre-filled via CamDX (API path: a consent token already collected)' })
  apply(@Body() dto: PassportApplicationDto) {
    if (!dto.rootRecordId) throw apiError(400, ErrorCode.VALIDATION_FAILED, 'rootRecordId required');
    return this.svc.apply(dto);
  }

  @Get('applications')
  list(@Query() q: AppQuery) {
    return this.svc.list(q.rootRecordId);
  }

  @Get('office/applications')
  @ApiOperation({ summary: '[passport office] Applications, with the record from MoI once it arrived' })
  @ApiOkResponse({ type: [ClerkPassportApplicationDto] })
  clerkList() {
    return this.svc.clerkList();
  }

  @Post('office/applications/:id/issue')
  @HttpCode(200)
  @ApiOperation({ summary: '[passport office] Photo and fingerprints taken: issue the passport (number, valid 10 years); the person is told in the portal' })
  @ApiOkResponse({ type: ClerkPassportApplicationDto })
  issue(@Param('id') id: string) {
    return this.svc.issue(id);
  }

  @Get('citizen/form')
  @UseGuards(GatewayRequestGuard)
  @ApiSecurity('gateway-signature')
  @ApiOperation({ summary: '[gateway only, citizen portal] getPassportApplicationForm: the passport offices and what the office receives' })
  @ApiOkResponse({ type: PassportFormDto })
  citizenForm(@Req() req: GatewayRequest) {
    fromPortal(req);
    return this.svc.form();
  }

  @Post('citizen/applications')
  @UseGuards(GatewayRequestGuard)
  @ApiSecurity('gateway-signature')
  @ApiOperation({ summary: "[gateway only, citizen portal] submitPassportApplication: the adult's own application (office, ID number, consent request)" })
  @ApiCreatedResponse({ type: PassportStatusDto })
  citizenApply(@Body() dto: SubmitPassportApplicationInDto, @Req() req: GatewayRequest) {
    fromPortal(req);
    return this.svc.submitFromPortal(dto);
  }

  @Get('citizen/applications')
  @UseGuards(GatewayRequestGuard)
  @ApiSecurity('gateway-signature')
  @ApiQuery({ name: 'kidc', example: '1938472616' })
  @ApiOperation({ summary: "[gateway only, citizen portal] listPassportApplications: the person's own applications and their status" })
  @ApiOkResponse({ type: PassportStatusesDto })
  citizenApplications(@Query() q: PassportStatusQuery, @Req() req: GatewayRequest) {
    fromPortal(req);
    return this.svc.statusFor(q.kidc);
  }

  @Post('events')
  @HttpCode(200)
  @UseGuards(GatewayRequestGuard)
  @ApiOperation({ summary: '[gateway only] Event delivery (consent.decided, consent.revoked, record.corrected)' })
  onEvent(@Body() ev: GatewayEventDto) {
    return this.svc.onEvent(ev);
  }
}

@Module({ controllers: [PassportController], providers: [PassportPrisma, PassportService] })
export class PassportModule {}
