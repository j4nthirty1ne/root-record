import { Body, Controller, Get, HttpCode, Injectable, Logger, Module, OnModuleDestroy, Param, Post, Query, Req, UseGuards } from '@nestjs/common';
import { ApiCreatedResponse, ApiOkResponse, ApiOperation, ApiProperty, ApiPropertyOptional, ApiQuery, ApiSecurity, ApiTags } from '@nestjs/swagger';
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
  SCHOOL_APPLICATION_BLOCKS_NEW,
  SCHOOL_APPLICATION_STATUS,
  type NotificationKind,
  type SchoolApplicationStatus,
  ServiceCode,
  dateOnly,
  decodeJwtUnsafe,
  formatClientId,
  parseDateOnly,
} from '@rr/shared';
import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsInt, IsNotEmpty, IsOptional, IsString, Matches, Max, MaxLength, Min, ValidateNested } from 'class-validator';
import { apiError } from '../common/api-error';
import { FieldChangeDto, PartialParentDto, PartialRecordDto } from '../common/api-docs';
import { instConfig } from '../common/config';
import { GatewayEventDto } from '../common/event.dto';
import { GatewayClient } from '../common/gateway-client';
import { GatewayRequest, GatewayRequestGuard } from '../common/gateway-request.guard';
import { pgAdapter } from '../common/prisma-adapter';
import { applyCorrection, pullCorrection } from '../common/record-sync';
import { AccessRequest, EnrollmentApplication, EnrollmentForm, Prisma, PrismaClient, School, Student } from './generated/prisma/client';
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

// ── Flow 2: the school's enrolment form, applications started by a parent in the citizen portal ──
class EnrollmentSchoolDto {
  @ApiProperty() id!: string;
  @ApiProperty() name!: string;
  @ApiProperty() nameKh!: string;
  @ApiProperty() level!: string;
  @ApiProperty() communeCode!: string;
}

class EnrollmentFormDto {
  @ApiProperty({ example: 'EF-S-PP-001-2026' }) id!: string;
  @ApiProperty({ type: EnrollmentSchoolDto }) school!: EnrollmentSchoolDto;
  @ApiProperty({ example: '2026-2027' }) schoolYear!: string;
  @ApiProperty({ type: [Number], example: [1, 2, 3, 4, 5, 6] }) grades!: number[];
  @ApiProperty({ type: [String], description: 'Birth-record fields the school asks for (its CamDX ACL allows no more)' }) fields!: string[];
  @ApiProperty({ type: [String], example: ['contactPhone'], description: 'What the parent types: no ministry holds it' }) extraFields!: string[];
  @ApiProperty({ enum: ['OPEN', 'CLOSED'] }) status!: string;
}

class SchoolApplicationChildInDto {
  @ApiProperty({ example: KIDC_EXAMPLE, description: KIDC_DESCRIPTION }) @IsKidc() rootRecordId!: string;
  @ApiProperty({ example: 1 }) @IsInt() @Min(1) @Max(12) grade!: number;
  @ApiProperty({ description: 'The consent request the portal created for this child (requester MOEYS, purpose SCHOOL_ENROLLMENT)' })
  @IsString()
  @IsNotEmpty()
  consentRequestId!: string;
}

class SchoolApplicationInDto {
  @ApiProperty({ example: 'EF-S-PP-001-2026' }) @IsString() @IsNotEmpty() formId!: string;
  @ApiProperty({ type: [SchoolApplicationChildInDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(10)
  @ValidateNested({ each: true })
  @Type(() => SchoolApplicationChildInDto)
  children!: SchoolApplicationChildInDto[];
  @ApiPropertyOptional({ example: '012345678', description: 'Typed by the parent; the portal does not keep it' })
  @IsOptional()
  @Matches(/^0\d{8,9}$/)
  contactPhone?: string;
}

class SchoolApplicationsQuery {
  @ApiProperty({ example: `${KIDC_EXAMPLE},1324687908`, description: 'KIDCs of the signed-in parent’s own children (the portal got them from MoI)' })
  @Matches(/^\d{10}(,\d{10}){0,19}$/)
  kidcs!: string;
}

class SchoolQuery {
  @ApiPropertyOptional({ example: 'S-PP-001' }) @IsOptional() @IsString() school?: string;
}

class AcceptApplicationDto {
  @ApiProperty({ example: '1A' }) @IsString() @IsNotEmpty() @MaxLength(20) className!: string;
}

class RefuseApplicationDto {
  @ApiProperty({ example: 'No place left in grade 1 this year' }) @IsString() @IsNotEmpty() @MaxLength(300) reason!: string;
}

class SchoolApplicationDto {
  @ApiProperty() id!: string;
  @ApiProperty() formId!: string;
  @ApiProperty({ type: EnrollmentSchoolDto }) school!: EnrollmentSchoolDto;
  @ApiProperty() schoolYear!: string;
  @ApiProperty() rootRecordId!: string;
  @ApiProperty() grade!: number;
  @ApiProperty({ enum: Object.values(SCHOOL_APPLICATION_STATUS) }) status!: string;
  @ApiProperty({ type: String, nullable: true }) className!: string | null;
  @ApiProperty({ type: String, nullable: true }) refusedReason!: string | null;
  @ApiProperty() createdAt!: string;
  @ApiProperty({ type: String, nullable: true }) decidedAt!: string | null;
}

class SchoolPlaceDto {
  @ApiProperty() rootRecordId!: string;
  @ApiProperty() schoolId!: string;
  @ApiProperty({ type: Number, nullable: true }) grade!: number | null;
}

class SchoolApplicationsDto {
  @ApiProperty({ type: [SchoolApplicationDto] }) applications!: SchoolApplicationDto[];
  @ApiProperty({ type: [SchoolPlaceDto], description: 'Places these children already have (also those the school requested itself)' }) places!: SchoolPlaceDto[];
}

class ClerkSchoolApplicationDto extends SchoolApplicationDto {
  @ApiProperty({ type: String, nullable: true }) contactPhone!: string | null;
  @ApiProperty({ type: PartialRecordDto, nullable: true, description: 'The record from MoI (ACL ∩ consent), once RECEIVED' }) preview!: PartialRecordDto | null;
  @ApiProperty({ type: [String] }) fieldsReceived!: string[];
  @ApiProperty({ type: String, nullable: true }) studentId!: string | null;
}

/** Only the citizen portal speaks for a parent: it signed them in with CamDigiKey and holds their consent. */
function fromPortal(req: GatewayRequest): void {
  if (req.gateway?.client.split('/')[2] !== MemberCode.PORTAL) throw apiError(403, ErrorCode.ACCESS_DENIED, 'Only the citizen portal may act for a parent');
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

  /** Requests the school started itself (an application from a parent has its own list, with its access request inside). */
  async accessRequests() {
    const viaApplication = (await this.db.enrollmentApplication.findMany({ select: { accessRequestId: true } })).map((a) => a.accessRequestId);
    const rows = await this.db.accessRequest.findMany({ where: { id: { notIn: viaApplication } }, orderBy: { createdAt: 'desc' }, take: 20 });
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
    await this.applicationFollows(ar.id, SCHOOL_APPLICATION_STATUS.WITHDRAWN);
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
      await this.applicationFollows(ar.id, SCHOOL_APPLICATION_STATUS.RECEIVED);
    } catch (err) {
      const body = (err as { getResponse?: () => { error?: string; message?: string } }).getResponse?.() ?? {};
      await this.db.accessRequest.update({
        where: { id: ar.id },
        data: { status: 'FAILED', errorCode: body.error ?? 'ERROR', errorMessage: body.message ?? String(err) },
      });
      await this.applicationFollows(ar.id, SCHOOL_APPLICATION_STATUS.FAILED);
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

  // ── Flow 2: enrolment forms and applications a parent starts in the citizen portal ──
  private presentForm(f: EnrollmentForm & { school: School }) {
    const { school } = f;
    return {
      id: f.id,
      school: { id: school.id, name: school.name, nameKh: school.nameKh, level: school.level, communeCode: school.communeCode },
      schoolYear: f.schoolYear,
      grades: f.grades,
      fields: f.fields,
      extraFields: f.extraFields,
      status: f.status,
    };
  }

  async forms(schoolId?: string) {
    const rows = await this.db.enrollmentForm.findMany({ where: schoolId ? { schoolId } : {}, include: { school: true }, orderBy: { id: 'asc' } });
    return rows.map((f) => this.presentForm(f));
  }

  /** The form behind the school's QR, as the parent sees it in the portal (through CamDX: it is the school's own). */
  async form(id: string) {
    const f = await this.db.enrollmentForm.findUnique({ where: { id }, include: { school: true } });
    if (!f) throw apiError(404, ErrorCode.NOT_FOUND, `No enrolment form ${id}`);
    if (f.status !== 'OPEN') throw apiError(409, 'FORM_CLOSED', 'This enrolment form is closed');
    return this.presentForm(f);
  }

  private presentApplication(a: EnrollmentApplication & { form: EnrollmentForm & { school: School } }) {
    return {
      id: a.id,
      formId: a.formId,
      school: this.presentForm(a.form).school,
      schoolYear: a.form.schoolYear,
      rootRecordId: a.rootRecordId,
      grade: a.grade,
      status: a.status,
      className: a.className,
      refusedReason: a.refusedReason,
      createdAt: a.createdAt.toISOString(),
      decidedAt: a.decidedAt?.toISOString() ?? null,
    };
  }

  /**
   * A parent's application from the portal: one per child, each with the consent request the portal created (requester
   * MOEYS). The school keeps an access request per child, so the record arrives exactly as when the school asks itself:
   * consent.decided → collect the token once → getRecord (ACL ∩ consent). All children or none.
   */
  async submitApplication(dto: SchoolApplicationInDto) {
    const form = await this.db.enrollmentForm.findUnique({ where: { id: dto.formId } });
    if (!form) throw apiError(404, ErrorCode.NOT_FOUND, `No enrolment form ${dto.formId}`);
    if (form.status !== 'OPEN') throw apiError(409, 'FORM_CLOSED', 'This enrolment form is closed');
    const kidcs = dto.children.map((c) => c.rootRecordId);
    if (new Set(kidcs).size !== kidcs.length) throw apiError(400, ErrorCode.VALIDATION_FAILED, 'A child appears twice');
    const badGrade = dto.children.find((c) => !form.grades.includes(c.grade));
    if (badGrade) throw apiError(422, 'GRADE_NOT_OFFERED', `Grade ${badGrade.grade} is not on this form`, { grades: form.grades });
    const open = await this.db.enrollmentApplication.findMany({
      where: { schoolId: form.schoolId, rootRecordId: { in: kidcs }, status: { in: SCHOOL_APPLICATION_BLOCKS_NEW } },
      select: { rootRecordId: true },
    });
    const enrolled = await this.db.student.findMany({ where: { schoolId: form.schoolId, rootRecordId: { in: kidcs } }, select: { rootRecordId: true } });
    const taken = [...new Set([...open, ...enrolled].map((x) => x.rootRecordId))];
    if (taken.length) throw apiError(409, 'ALREADY_APPLIED', 'Already applied or enrolled at this school', { rootRecordIds: taken });
    const created = await this.db.$transaction(async (tx) => {
      const out: string[] = [];
      for (const c of dto.children) {
        const ar = await tx.accessRequest.create({ data: { schoolId: form.schoolId, rootRecordId: c.rootRecordId, consentRequestId: c.consentRequestId, fieldsReceived: [] } });
        const app = await tx.enrollmentApplication.create({
          data: { formId: form.id, schoolId: form.schoolId, rootRecordId: c.rootRecordId, grade: c.grade, contactPhone: dto.contactPhone ?? null, accessRequestId: ar.id },
        });
        out.push(app.id);
      }
      return out;
    });
    const rows = await this.db.enrollmentApplication.findMany({ where: { id: { in: created } }, include: { form: { include: { school: true } } }, orderBy: { createdAt: 'asc' } });
    return { applications: rows.map((a) => this.presentApplication(a)) };
  }

  /** The parent's view (through the portal): applications and places of these children, with the school's answer. */
  async applicationsFor(kidcsCsv: string) {
    const kidcs = kidcsCsv.split(',');
    const rows = await this.db.enrollmentApplication.findMany({
      where: { rootRecordId: { in: kidcs } },
      include: { form: { include: { school: true } } },
      orderBy: { createdAt: 'desc' },
    });
    const students = await this.db.student.findMany({ where: { rootRecordId: { in: kidcs } }, select: { rootRecordId: true, schoolId: true, grade: true } });
    return { applications: rows.map((a) => this.presentApplication(a)), places: students };
  }

  /** The school's list: applications with the record from MoI once it arrived. */
  async clerkApplications(schoolId?: string) {
    const rows = await this.db.enrollmentApplication.findMany({
      where: schoolId ? { schoolId } : {},
      include: { form: { include: { school: true } } },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
    const access = await this.db.accessRequest.findMany({ where: { id: { in: rows.map((r) => r.accessRequestId) } } });
    const byId = new Map(access.map((a) => [a.id, a]));
    return rows.map((a) => {
      const ar = byId.get(a.accessRequestId);
      return {
        ...this.presentApplication(a),
        contactPhone: a.contactPhone,
        preview: (ar?.preview as PartialRecordDto | null) ?? null,
        fieldsReceived: ar?.fieldsReceived ?? [],
        studentId: a.studentId,
      };
    });
  }

  private async decided(id: string) {
    const a = await this.db.enrollmentApplication.findUnique({ where: { id }, include: { form: { include: { school: true } } } });
    if (!a) throw apiError(404, ErrorCode.NOT_FOUND, `Application ${id} not found`);
    return a;
  }

  /** The school accepts: the student record is made from the record received (staff add only the class). */
  async accept(id: string, className: string) {
    const a = await this.decided(id);
    if (a.status !== SCHOOL_APPLICATION_STATUS.RECEIVED) throw apiError(409, 'APPLICATION_NOT_READY', `The application is ${a.status}: the record from MoI has not arrived`);
    const { student } = await this.enrollFromAccess(a.accessRequestId, a.grade, className);
    const done = await this.db.enrollmentApplication.update({
      where: { id },
      data: { status: SCHOOL_APPLICATION_STATUS.ACCEPTED, className, studentId: student.id, decidedAt: new Date() },
      include: { form: { include: { school: true } } },
    });
    await this.tellFamily(done, 'SCHOOL_APPLICATION_ACCEPTED');
    return this.presentApplication(done);
  }

  async refuse(id: string, reason: string) {
    const a = await this.decided(id);
    if (a.status !== SCHOOL_APPLICATION_STATUS.SENT && a.status !== SCHOOL_APPLICATION_STATUS.RECEIVED) {
      throw apiError(409, 'APPLICATION_CLOSED', `The application is already ${a.status}`);
    }
    const done = await this.db.enrollmentApplication.update({
      where: { id },
      data: { status: SCHOOL_APPLICATION_STATUS.REFUSED, refusedReason: reason, decidedAt: new Date() },
      include: { form: { include: { school: true } } },
    });
    await this.db.accessRequest.update({ where: { id: a.accessRequestId }, data: { status: 'REJECTED', errorCode: 'APPLICATION_REFUSED', errorMessage: reason } });
    await this.tellFamily(done, 'SCHOOL_APPLICATION_REFUSED');
    return this.presentApplication(done);
  }

  /** The access request behind an application moved on: the application follows, and the family hears when it arrived. */
  private async applicationFollows(accessRequestId: string, status: SchoolApplicationStatus) {
    const a = await this.db.enrollmentApplication.findUnique({ where: { accessRequestId }, include: { form: { include: { school: true } } } });
    if (!a || a.status === SCHOOL_APPLICATION_STATUS.ACCEPTED || a.status === SCHOOL_APPLICATION_STATUS.REFUSED) return;
    const next = await this.db.enrollmentApplication.update({ where: { id: a.id }, data: { status }, include: { form: { include: { school: true } } } });
    if (status === SCHOOL_APPLICATION_STATUS.RECEIVED) await this.tellFamily(next, 'SCHOOL_APPLICATION_RECEIVED');
  }

  /**
   * The family hears about it in the citizen portal: a kind and a link only. The school names the child (KIDC, which it
   * holds); the portal finds the child's parents at MoI and notifies those with an account. MoEYS never learns their ID
   * numbers.
   */
  private async tellFamily(a: EnrollmentApplication, kind: NotificationKind) {
    try {
      await this.gateway.call({ method: 'POST', member: MemberCode.PORTAL, service: ServiceCode.notifyCitizen, body: { subjects: [a.rootRecordId], kind, link: `/portal?school=${a.id}` } });
    } catch (err) {
      this.log.warn(`notifyCitizen ${kind} for application ${a.id} failed: ${String(err)}`);
    }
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

  // ── Flow 2: the enrolment form (QR) and applications ──
  @Get('enrollment-forms')
  @ApiOperation({ summary: "[school] The school's enrolment forms (each shown as a QR that opens it in the citizen portal)" })
  @ApiOkResponse({ type: [EnrollmentFormDto] })
  forms(@Query() q: SchoolQuery) {
    return this.svc.forms(q.school);
  }

  @Get('enrollment-applications')
  @ApiOperation({ summary: '[school] Applications parents sent from the citizen portal, with the record from MoI once it arrived' })
  @ApiOkResponse({ type: [ClerkSchoolApplicationDto] })
  clerkApplications(@Query() q: SchoolQuery) {
    return this.svc.clerkApplications(q.school);
  }

  @Post('enrollment-applications/:id/accept')
  @HttpCode(200)
  @ApiOperation({ summary: '[school] Accept: the student record is made from the record received; the family is told in the portal' })
  @ApiOkResponse({ type: SchoolApplicationDto })
  accept(@Param('id') id: string, @Body() dto: AcceptApplicationDto) {
    return this.svc.accept(id, dto.className);
  }

  @Post('enrollment-applications/:id/refuse')
  @HttpCode(200)
  @ApiOperation({ summary: '[school] Refuse with a reason; the family is told in the portal' })
  @ApiOkResponse({ type: SchoolApplicationDto })
  refuse(@Param('id') id: string, @Body() dto: RefuseApplicationDto) {
    return this.svc.refuse(id, dto.reason);
  }

  @Get('parent/forms/:id')
  @UseGuards(GatewayRequestGuard)
  @ApiSecurity('gateway-signature')
  @ApiOperation({ summary: '[gateway only, citizen portal] getEnrollmentForm: the form behind the school’s QR' })
  @ApiOkResponse({ type: EnrollmentFormDto })
  parentForm(@Param('id') id: string, @Req() req: GatewayRequest) {
    fromPortal(req);
    return this.svc.form(id);
  }

  @Post('parent/applications')
  @UseGuards(GatewayRequestGuard)
  @ApiSecurity('gateway-signature')
  @ApiOperation({ summary: '[gateway only, citizen portal] submitEnrollmentApplication: a parent applies for one or more children' })
  @ApiCreatedResponse({ type: SchoolApplicationsDto })
  parentApply(@Body() dto: SchoolApplicationInDto, @Req() req: GatewayRequest) {
    fromPortal(req);
    return this.svc.submitApplication(dto);
  }

  @Get('parent/applications')
  @UseGuards(GatewayRequestGuard)
  @ApiSecurity('gateway-signature')
  @ApiQuery({ name: 'kidcs', example: `${KIDC_EXAMPLE},1324687908` })
  @ApiOperation({ summary: "[gateway only, citizen portal] listEnrollmentApplications: these children's applications and places" })
  @ApiOkResponse({ type: SchoolApplicationsDto })
  parentApplications(@Query() q: SchoolApplicationsQuery, @Req() req: GatewayRequest) {
    fromPortal(req);
    return this.svc.applicationsFor(q.kidcs);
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

