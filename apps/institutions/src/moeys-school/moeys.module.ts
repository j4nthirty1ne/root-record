import { Body, Controller, Get, HttpCode, Injectable, Logger, Module, OnModuleDestroy, Param, Post, Query, UseGuards } from '@nestjs/common';
import { ApiCreatedResponse, ApiOkResponse, ApiOperation, ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import {
  ConsentClaims,
  ConsentDecidedData,
  ConsentRevokedData,
  ErrorCode,
  EventType,
  GatewayEvent,
  H,
  MEMBER_SUBSYSTEM,
  MemberCode,
  PARENT_NAME_PATHS,
  RecordCorrectedData,
  RecordField,
  RootRecordView,
  ServiceCode,
  dateOnly,
  decodeJwtUnsafe,
  formatClientId,
  parseDateOnly,
} from '@rr/shared';
import { IsInt, IsNotEmpty, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';
import { apiError } from '../common/api-error';
import { FieldChangeDto, PartialParentDto, PartialRecordDto } from '../common/api-docs';
import { instConfig } from '../common/config';
import { GatewayEventDto } from '../common/event.dto';
import { GatewayClient } from '../common/gateway-client';
import { GatewayRequestGuard } from '../common/gateway-request.guard';
import { pgAdapter } from '../common/prisma-adapter';
import { applyCorrection, pullCorrection } from '../common/record-sync';
import { AccessRequest, Prisma, PrismaClient, Student } from './generated/prisma/client';
import { IsKidc, KIDC_DESCRIPTION, KIDC_EXAMPLE } from '../common/is-kidc';

@Injectable()
export class MoeysPrisma extends PrismaClient implements OnModuleDestroy {
  constructor() {
    super({ adapter: pgAdapter() });
  }
  async onModuleDestroy(): Promise<void> {
    await this.$disconnect();
  }
}

class MoeysAccessRequestDtoIn {
  @ApiProperty({ example: 'S-PP-001' }) @IsString() @IsNotEmpty() schoolId!: string;
  @ApiProperty({ example: KIDC_EXAMPLE, description: KIDC_DESCRIPTION }) @IsKidc() rootRecordId!: string;
}

class EnrollDto {
  @ApiPropertyOptional({ description: 'Preferred: an access request in status READY' }) @IsOptional() @IsString() accessRequestId?: string;
  @ApiPropertyOptional({ example: 'S-PP-001' }) @IsOptional() @IsString() schoolId?: string;
  @ApiPropertyOptional({ example: KIDC_EXAMPLE, description: KIDC_DESCRIPTION }) @IsOptional() @IsKidc() rootRecordId?: string;
  @ApiPropertyOptional({ description: 'Legacy/API path: consent token collected by the school' }) @IsOptional() @IsString() consentToken?: string;
  @ApiPropertyOptional({ example: 1 }) @IsOptional() @IsInt() @Min(0) @Max(12) grade?: number;
  @ApiPropertyOptional({ example: '1A' }) @IsOptional() @IsString() @MaxLength(20) className?: string;
}

class StudentQuery {
  @ApiPropertyOptional() @IsOptional() @IsString() rootRecordId?: string;
}

// ── responses ─────────────────────────────────────────────────────────────
class SchoolDto {
  @ApiProperty() id!: string;
  @ApiProperty() name!: string;
  @ApiProperty() nameKh!: string;
  @ApiProperty() communeCode!: string;
  @ApiProperty() level!: string;
}

class AccessRequestDto {
  @ApiProperty() id!: string;
  @ApiProperty() schoolId!: string;
  @ApiProperty() rootRecordId!: string;
  @ApiProperty({ type: String, nullable: true }) consentRequestId!: string | null;
  @ApiProperty({ enum: ['REQUESTED', 'READY', 'REJECTED', 'REVOKED', 'FAILED', 'DONE'] }) status!: string;
  @ApiProperty({ type: PartialRecordDto, nullable: true }) preview!: PartialRecordDto | null;
  @ApiProperty({ type: [String] }) fieldsReceived!: string[];
  @ApiProperty({ type: String, nullable: true }) errorCode!: string | null;
  @ApiProperty({ type: String, nullable: true }) errorMessage!: string | null;
  @ApiProperty({ type: String, nullable: true }) studentId!: string | null;
  @ApiProperty({ type: String, nullable: true }) consentId!: string | null;
  @ApiProperty() createdAt!: string;
  @ApiProperty() updatedAt!: string;
}

class StudentDto {
  @ApiProperty() id!: string;
  @ApiProperty() schoolId!: string;
  @ApiProperty() rootRecordId!: string;
  @ApiProperty() lastNameKh!: string;
  @ApiProperty() firstNameKh!: string;
  @ApiProperty() lastNameEn!: string;
  @ApiProperty() firstNameEn!: string;
  @ApiProperty() dob!: string;
  @ApiProperty() gender!: string;
  @ApiProperty({ type: PartialParentDto, nullable: true, description: 'Names only (school ACL)' }) father!: PartialParentDto | null;
  @ApiProperty({ type: PartialParentDto, nullable: true, description: 'Names only (school ACL)' }) mother!: PartialParentDto | null;
  @ApiProperty({ type: Number, nullable: true }) grade!: number | null;
  @ApiProperty({ type: String, nullable: true }) className!: string | null;
  @ApiProperty({ type: String, nullable: true }) consentId!: string | null;
  @ApiProperty() enrolledAt!: string;
  @ApiProperty() updatedAt!: string;
  @ApiProperty({ type: [FieldChangeDto] }) changes!: FieldChangeDto[];
}

class EnrollResultDto {
  @ApiProperty({ type: StudentDto }) student!: StudentDto;
  @ApiProperty({ type: [String] }) fieldsReceived!: string[];
  @ApiPropertyOptional() gatewayRequestId?: string;
}

class ProbeDto {
  @ApiProperty() attempted!: string;
  @ApiProperty() status!: number;
  @ApiProperty({ nullable: true }) body!: unknown;
}

/** Fields of the birth record a school needs — and the only ones it asks for: the child, and the parents' names. */
export const SCHOOL_FIELDS: string[] = [
  RecordField.lastNameKh,
  RecordField.firstNameKh,
  RecordField.lastNameEn,
  RecordField.firstNameEn,
  RecordField.dob,
  RecordField.gender,
  ...PARENT_NAME_PATHS,
];

@Injectable()
export class MoeysService {
  private readonly log = new Logger('MOEYS');
  private readonly gateway = new GatewayClient(MemberCode.MOEYS);

  constructor(private readonly db: MoeysPrisma) {}

  schools() {
    return this.db.school.findMany({ orderBy: { id: 'asc' } });
  }

  // ── access requests (consent in the citizen portal, decision arrives as a live event) ──
  async requestAccess(dto: MoeysAccessRequestDtoIn) {
    const school = await this.db.school.findUnique({ where: { id: dto.schoolId } });
    if (!school) throw apiError(404, ErrorCode.NOT_FOUND, `Unknown school ${dto.schoolId}`);
    const res = await this.gateway.call<{ id: string }>({
      method: 'POST',
      member: MemberCode.PORTAL,
      service: ServiceCode.createConsentRequest,
      body: { purpose: 'SCHOOL_ENROLLMENT', fields: SCHOOL_FIELDS, subjectRootRecordId: dto.rootRecordId },
    });
    const ar = await this.db.accessRequest.create({
      data: { schoolId: dto.schoolId, rootRecordId: dto.rootRecordId, consentRequestId: res.body.id, fieldsReceived: [] },
    });
    return this.presentAccess(ar);
  }

  private presentAccess(a: AccessRequest) {
    return { ...a, preview: (a.preview as PartialRecordDto | null) ?? null, createdAt: a.createdAt.toISOString(), updatedAt: a.updatedAt.toISOString() };
  }

  async accessRequest(id: string) {
    const a = await this.db.accessRequest.findUnique({ where: { id } });
    if (!a) throw apiError(404, ErrorCode.NOT_FOUND, `Access request ${id} not found`);
    return this.presentAccess(a);
  }

  async accessRequests() {
    const rows = await this.db.accessRequest.findMany({ orderBy: { createdAt: 'desc' }, take: 20 });
    return rows.map((a) => this.presentAccess(a));
  }

  /** consent.decided → collect the token (once) → read the record through CamDX. */
  /**
   * The family withdrew its consent in the citizen portal. Not enrolled yet: the pre-filled form is dropped and enrolment is
   * no longer possible. Already enrolled: the student record stays (it was made under a valid consent); the gateway
   * refuses the token from now on either way.
   */
  private async onConsentRevoked(d: ConsentRevokedData) {
    const ar = await this.db.accessRequest.findUnique({ where: { consentRequestId: d.consentRequestId } });
    if (!ar || !['REQUESTED', 'READY'].includes(ar.status)) return { ignored: true };
    await this.db.accessRequest.update({
      where: { id: ar.id },
      data: { status: 'REVOKED', preview: Prisma.DbNull, errorCode: 'CONSENT_REVOKED', errorMessage: 'The family withdrew its consent in the citizen portal' },
    });
    return { updated: true };
  }

  private async onConsentDecided(d: ConsentDecidedData) {
    const ar = await this.db.accessRequest.findUnique({ where: { consentRequestId: d.consentRequestId } });
    if (!ar || ar.status !== 'REQUESTED') return { ignored: true };
    if (d.status !== 'APPROVED') {
      await this.db.accessRequest.update({ where: { id: ar.id }, data: { status: 'REJECTED', errorCode: 'CONSENT_DENIED', errorMessage: 'The family denied access' } });
      return { updated: true };
    }
    try {
      const tok = await this.gateway.call<{ consentToken: string }>({ method: 'GET', member: MemberCode.PORTAL, service: ServiceCode.getConsentToken, path: d.consentRequestId });
      const rec = await this.gateway.call<Partial<RootRecordView>>({
        method: 'GET',
        member: MemberCode.MOI,
        service: ServiceCode.getRecord,
        path: ar.rootRecordId,
        consentToken: tok.body.consentToken,
      });
      await this.db.accessRequest.update({
        where: { id: ar.id },
        data: {
          status: 'READY',
          preview: rec.body as Prisma.InputJsonValue,
          fieldsReceived: Object.keys(rec.body),
          consentId: decodeJwtUnsafe<ConsentClaims>(tok.body.consentToken)?.jti ?? null,
        },
      });
    } catch (err) {
      const body = (err as { getResponse?: () => { error?: string; message?: string } }).getResponse?.() ?? {};
      await this.db.accessRequest.update({
        where: { id: ar.id },
        data: { status: 'FAILED', errorCode: body.error ?? 'ERROR', errorMessage: body.message ?? String(err) },
      });
    }
    return { updated: true };
  }

  /** Enrol from the root record — the clerk types nothing about the child, only grade/class. */
  async enroll(dto: EnrollDto) {
    if (dto.accessRequestId) return this.enrollFromAccess(dto.accessRequestId, dto.grade, dto.className);
    if (!dto.schoolId || !dto.rootRecordId || !dto.consentToken) {
      throw apiError(400, ErrorCode.VALIDATION_FAILED, 'Send accessRequestId, or schoolId + rootRecordId + consentToken');
    }
    const res = await this.gateway.call<Partial<RootRecordView>>({
      method: 'GET',
      member: MemberCode.MOI,
      service: ServiceCode.getRecord,
      path: dto.rootRecordId,
      consentToken: dto.consentToken,
    });
    const student = await this.createStudent(dto.schoolId, dto.rootRecordId, res.body, decodeJwtUnsafe<ConsentClaims>(dto.consentToken)?.jti ?? null, dto.grade, dto.className);
    return { student, fieldsReceived: Object.keys(res.body), gatewayRequestId: res.requestId };
  }

  private async enrollFromAccess(id: string, grade?: number, className?: string) {
    const ar = await this.db.accessRequest.findUnique({ where: { id } });
    if (!ar) throw apiError(404, ErrorCode.NOT_FOUND, `Access request ${id} not found`);
    if (ar.status !== 'READY' || !ar.preview) throw apiError(409, 'ACCESS_NOT_READY', `Access request is ${ar.status}`);
    const student = await this.createStudent(ar.schoolId, ar.rootRecordId, ar.preview as Partial<RootRecordView>, ar.consentId, grade, className);
    await this.db.accessRequest.update({ where: { id }, data: { status: 'DONE', studentId: student.id } });
    return { student, fieldsReceived: ar.fieldsReceived };
  }

  private async createStudent(schoolId: string, rootRecordId: string, r: Partial<RootRecordView>, consentId: string | null, grade?: number, className?: string) {
    const school = await this.db.school.findUnique({ where: { id: schoolId } });
    if (!school) throw apiError(404, ErrorCode.NOT_FOUND, `Unknown school ${schoolId}`);
    const existing = await this.db.student.findUnique({ where: { schoolId_rootRecordId: { schoolId, rootRecordId } } });
    if (existing) throw apiError(409, ErrorCode.ALREADY_EXISTS, 'Already enrolled at this school', { studentId: existing.id });
    const missing = ['lastNameKh', 'firstNameKh', 'lastNameEn', 'firstNameEn', 'dob', 'gender'].filter((f) => !(f in r));
    if (missing.length) {
      throw apiError(422, 'INSUFFICIENT_DATA', `Consent did not cover required fields: ${missing.join(', ')}`, { fieldsReceived: Object.keys(r) });
    }
    const s = await this.db.student.create({
      data: {
        schoolId,
        rootRecordId,
        lastNameKh: r.lastNameKh!,
        firstNameKh: r.firstNameKh!,
        lastNameEn: r.lastNameEn!,
        firstNameEn: r.firstNameEn!,
        dob: parseDateOnly(r.dob!),
        gender: r.gender!,
        father: r.father ? (r.father as unknown as Prisma.InputJsonValue) : Prisma.DbNull,
        mother: r.mother ? (r.mother as unknown as Prisma.InputJsonValue) : Prisma.DbNull,
        grade: grade ?? null,
        className: className ?? null,
        consentId,
      },
    });
    return { ...this.present(s), changes: [] };
  }

  private present(s: Student) {
    return { ...s, dob: dateOnly(s.dob), father: s.father as PartialParentDto | null, mother: s.mother as PartialParentDto | null, enrolledAt: s.enrolledAt.toISOString(), updatedAt: s.updatedAt.toISOString() };
  }

  async student(id: string) {
    const s = await this.db.student.findUnique({ where: { id }, include: { changes: { orderBy: { createdAt: 'asc' } } } });
    if (!s) throw apiError(404, ErrorCode.NOT_FOUND, `Student ${id} not found`);
    return { ...this.present(s), changes: s.changes.map((c) => ({ ...c, createdAt: c.createdAt.toISOString() })) };
  }

  async students(rootRecordId?: string) {
    const rows = await this.db.student.findMany({
      where: rootRecordId ? { rootRecordId } : {},
      include: { changes: { orderBy: { createdAt: 'asc' } } },
      orderBy: { enrolledAt: 'desc' },
    });
    return rows.map((s) => ({ ...this.present(s), changes: s.changes.map((c) => ({ ...c, createdAt: c.createdAt.toISOString() })) }));
  }

  async onEvent(ev: GatewayEventDto) {
    if (ev.eventType === EventType.ConsentDecided) return this.onConsentDecided(ev.data as unknown as ConsentDecidedData);
    if (ev.eventType === EventType.ConsentRevoked) return this.onConsentRevoked(ev.data as unknown as ConsentRevokedData);
    if (ev.eventType !== EventType.RecordCorrected) return { ignored: true };
    const event = ev as unknown as GatewayEvent<RecordCorrectedData>;
    const students = await this.db.student.findMany({ where: { rootRecordId: ev.subjectRootRecordId } });
    if (students.length === 0) return { updatedStudents: 0 };
    // The notice names the fields only: pull the new values through CamDX.
    const record = await pullCorrection(this.gateway, event);
    let updated = 0;
    for (const s of students) {
      const held: Record<string, unknown> = {
        lastNameKh: s.lastNameKh,
        firstNameKh: s.firstNameKh,
        lastNameEn: s.lastNameEn,
        firstNameEn: s.firstNameEn,
        dob: dateOnly(s.dob),
        gender: s.gender,
        father: s.father,
        mother: s.mother,
      };
      const { next, changes } = applyCorrection(held, event, record);
      const already = await this.db.studentChangeLog.count({ where: { studentId: s.id, sourceEventId: ev.eventId } });
      if (changes.length === 0 || already > 0) continue;
      await this.db.$transaction([
        this.db.student.update({
          where: { id: s.id },
          data: {
            lastNameKh: next.lastNameKh as string,
            firstNameKh: next.firstNameKh as string,
            lastNameEn: next.lastNameEn as string,
            firstNameEn: next.firstNameEn as string,
            dob: parseDateOnly(next.dob as string),
            gender: next.gender as string,
            father: next.father ? (next.father as Prisma.InputJsonValue) : Prisma.DbNull,
            mother: next.mother ? (next.mother as Prisma.InputJsonValue) : Prisma.DbNull,
          },
        }),
        ...changes.map((c) =>
          this.db.studentChangeLog.create({
            data: {
              studentId: s.id,
              field: c.field,
              oldValue: c.oldValue as Prisma.InputJsonValue,
              newValue: c.newValue as Prisma.InputJsonValue,
              correctionType: c.correctionType,
              sourceEventId: c.sourceEventId,
            },
          }),
        ),
      ]);
      updated++;
    }
    this.log.log(`record.corrected applied to ${updated} student record(s)`);
    return { updatedStudents: updated };
  }

  // ── Demo-only isolation probes (DEMO_PROBES=true) ─────────────────────────
  async probeDirect(rootRecordId: string) {
    const url = `${instConfig.institutionsUrl()}/moi/records/${encodeURIComponent(rootRecordId)}`;
    const res = await fetch(url, {
      headers: {
        [H.client]: formatClientId(MemberCode.MOEYS, MEMBER_SUBSYSTEM[MemberCode.MOEYS]),
        [H.authorization]: `Bearer ${instConfig.memberApiKey(MemberCode.MOEYS)}`,
      },
    });
    return { attempted: `GET ${url} (direct, no gateway)`, status: res.status, body: (await res.json()) as unknown };
  }

  async probeNoConsent(rootRecordId: string) {
    const res = await this.gateway.raw({ method: 'GET', member: MemberCode.MOI, service: ServiceCode.getRecord, path: rootRecordId });
    return { attempted: 'GET via gateway without X-Consent-Token', status: res.status, body: res.body };
  }
}

@ApiTags('moeys-school')
@Controller('moeys')
export class MoeysController {
  constructor(private readonly svc: MoeysService) {}

  @Get('schools')
  @ApiOkResponse({ type: [SchoolDto] })
  schools() {
    return this.svc.schools();
  }

  @Post('access-requests')
  @ApiOperation({ summary: 'Ask the family (citizen portal, via CamDX) for the fields a school needs' })
  @ApiCreatedResponse({ type: AccessRequestDto })
  requestAccess(@Body() dto: MoeysAccessRequestDtoIn) {
    return this.svc.requestAccess(dto);
  }

  @Get('access-requests')
  @ApiOkResponse({ type: [AccessRequestDto] })
  accessRequests() {
    return this.svc.accessRequests();
  }

  @Get('access-requests/:id')
  @ApiOperation({ summary: 'Status; READY includes the read-only preview received through CamDX' })
  @ApiOkResponse({ type: AccessRequestDto })
  accessRequest(@Param('id') id: string) {
    return this.svc.accessRequest(id);
  }

  @Post('enrollments')
  @ApiOperation({ summary: 'Enrol from a READY access request (staff add only grade/class)' })
  @ApiCreatedResponse({ type: EnrollResultDto })
  enroll(@Body() dto: EnrollDto) {
    return this.svc.enroll(dto);
  }

  @Get('students')
  @ApiOkResponse({ type: [StudentDto] })
  students(@Query() q: StudentQuery) {
    return this.svc.students(q.rootRecordId);
  }

  @Get('students/:id')
  @ApiOkResponse({ type: StudentDto })
  student(@Param('id') id: string) {
    return this.svc.student(id);
  }

  @Post('events')
  @HttpCode(200)
  @UseGuards(GatewayRequestGuard)
  @ApiOperation({ summary: '[gateway only] Event delivery (consent.decided, record.corrected)' })
  onEvent(@Body() ev: GatewayEventDto) {
    return this.svc.onEvent(ev);
  }

  @Get('_probe/direct-moi/:rootRecordId')
  @ApiOperation({ summary: '[demo] Prove isolation: direct call to MOI without the gateway (must fail)' })
  @ApiOkResponse({ type: ProbeDto })
  probeDirect(@Param('rootRecordId') id: string) {
    if (!instConfig.demoProbes()) throw apiError(404, ErrorCode.NOT_FOUND, 'Probes disabled');
    return this.svc.probeDirect(id);
  }

  @Get('_probe/no-consent/:rootRecordId')
  @ApiOperation({ summary: '[demo] Prove consent enforcement: gateway call without consent (must fail)' })
  @ApiOkResponse({ type: ProbeDto })
  probeNoConsent(@Param('rootRecordId') id: string) {
    if (!instConfig.demoProbes()) throw apiError(404, ErrorCode.NOT_FOUND, 'Probes disabled');
    return this.svc.probeNoConsent(id);
  }
}

@Module({ controllers: [MoeysController], providers: [MoeysPrisma, MoeysService] })
export class MoeysSchoolModule {}

