import { Body, Controller, Get, HttpCode, Injectable, Logger, Module, OnModuleDestroy, Param, Post, Query, Req, UseGuards } from '@nestjs/common';
import { ApiCreatedResponse, ApiOkResponse, ApiOperation, ApiProperty, ApiPropertyOptional, ApiSecurity, ApiTags } from '@nestjs/swagger';
import { ErrorCode, MOH_NOTICE_FIELDS, MemberCode, type MohNoticeField, ServiceCode } from '@rr/shared';
import { randomUUID } from 'node:crypto';
import { Type } from 'class-transformer';
import { IsBoolean, IsIn, IsInt, IsISO8601, IsNotEmpty, IsOptional, IsString, Matches, Max, MaxLength, Min, ValidateNested } from 'class-validator';
import { AdminCodesDto } from '../common/admin-codes.dto';
import { apiError } from '../common/api-error';
import { GatewayClient } from '../common/gateway-client';
import { GatewayRequest, GatewayRequestGuard } from '../common/gateway-request.guard';
import { pgAdapter } from '../common/prisma-adapter';
import { PrismaClient, type BirthNotification, type NoticeCorrectionRequest } from './generated/prisma/client';
import { birthSignalOf, fieldText, noticeCorrection, noticeData, noticeHash, noticeReference, parentsResidenceOf } from './notification-payload';

@Injectable()
export class MohPrisma extends PrismaClient implements OnModuleDestroy {
  constructor() {
    super({ adapter: pgAdapter() });
  }
  async onModuleDestroy(): Promise<void> {
    await this.$disconnect();
  }
}

export class CreateNotificationDto {
  @ApiProperty({ example: 'H-PP-001', description: 'The place of delivery (ទីកន្លែងសម្រាល) is this hospital’s village' }) @IsString() @IsNotEmpty() hospitalId!: string;
  @ApiProperty({ example: '100000001' }) @Matches(/^\d{9}$/) motherNid!: string;
  @ApiPropertyOptional({ example: '100000002' }) @IsOptional() @Matches(/^\d{9}$/) fatherNid?: string;
  @ApiProperty({ enum: ['M', 'F'] }) @IsIn(['M', 'F']) childGender!: 'M' | 'F';
  @ApiProperty({ example: '2026-11-25T01:30:00.000Z' }) @IsISO8601() birthDatetime!: string;
  @ApiProperty({
    type: AdminCodesDto,
    description:
      'ទីលំនៅអចិន្ត្រៃយ៍របស់ឪពុកម្តាយ — the parents’ permanent residence. Its commune/sangkat registers the birth, and it becomes the child’s place of birth (MoI handbook).',
  })
  @ValidateNested()
  @Type(() => AdminCodesDto)
  parentsResidence!: AdminCodesDto;
  @ApiProperty({ example: 3200 }) @IsInt() @Min(300) @Max(7000) birthWeightGrams!: number;
}

export class HospitalDto {
  @ApiProperty() id!: string;
  @ApiProperty() name!: string;
  @ApiProperty() nameKh!: string;
  @ApiProperty({ description: 'Village code of the hospital (= place of delivery of its births)' }) placeCode!: string;
}

export class NotificationDto {
  @ApiProperty() id!: string;
  @ApiProperty({ example: 'BN-1A2B3C4D', description: 'Reference on the mother’s slip (with a QR of it)' }) reference!: string;
  @ApiProperty({ description: 'Goes up with each correction by the hospital' }) version!: number;
  @ApiProperty() hospitalId!: string;
  @ApiProperty({ description: 'Hospital name (MoH)' }) hospitalName!: string;
  @ApiProperty() motherNid!: string;
  @ApiProperty({ type: String, nullable: true }) fatherNid!: string | null;
  @ApiProperty() childGender!: string;
  @ApiProperty({ type: String, format: 'date-time' }) birthAt!: string;
  @ApiProperty({ description: 'ទីកន្លែងសម្រាល: village code of the hospital (MoH only — not the place of birth)' }) placeOfDeliveryCode!: string;
  @ApiProperty({ type: AdminCodesDto, description: 'ទីលំនៅអចិន្ត្រៃយ៍របស់ឪពុកម្តាយ (decides the registering commune)' }) parentsResidence!: AdminCodesDto;
  @ApiProperty() birthWeightGrams!: number;
  @ApiProperty({ enum: ['RECORDED', 'CLAIMED', 'REGISTERED'], description: 'RECORDED = kept at MoH, signal sent to MoI; CLAIMED = a parent submitted the request; REGISTERED = KIDC issued' })
  status!: string;
  @ApiProperty({ type: String, format: 'date-time', nullable: true, description: 'When the birth signal reached MoI' }) signalledAt!: string | null;
  @ApiProperty({ type: String, format: 'date-time', nullable: true }) reminderSentAt!: string | null;
  @ApiProperty({ type: String, nullable: true, enum: ['PORTAL', 'VILLAGE_CHIEF'] }) reminderChannel!: string | null;
  @ApiProperty({ description: 'Open correction requests (សំណើកែតម្រូវ)' }) openCorrections!: number;
  @ApiProperty({ type: String, nullable: true }) rootRecordId!: string | null;
  @ApiProperty({ type: String, format: 'date-time' }) createdAt!: string;
}

export class CreateNotificationResultDto {
  @ApiProperty({ type: NotificationDto }) notification!: NotificationDto;
  @ApiProperty({ example: 'BN-1A2B3C4D', description: 'Reference printed on the mother’s slip (ref + QR): she requests the birth certificate with it' }) reference!: string;
  @ApiProperty({ description: 'The birth signal reached MoI over CamDX ({ noticeRef, residenceCommuneCode, birthDate }: no names, no ID numbers)' })
  signalled!: boolean;
}

export class ParentLookupDto {
  @ApiProperty() nid!: string;
  @ApiProperty() lastNameKh!: string;
  @ApiProperty() firstNameKh!: string;
  @ApiProperty() lastNameEn!: string;
  @ApiProperty() firstNameEn!: string;
  @ApiProperty({ type: AdminCodesDto, nullable: true, description: 'Registered residence (pre-fills the parents’ residence on the notice)' })
  residence!: AdminCodesDto | null;
}

class PlaceOfDeliveryOutDto {
  @ApiProperty() hospitalId!: string;
  @ApiProperty() hospitalName!: string;
  @ApiProperty() hospitalNameKh!: string;
  @ApiProperty() villageCode!: string;
}

export class OpenCorrectionDto {
  @ApiProperty() id!: string;
  @ApiProperty({ enum: MOH_NOTICE_FIELDS }) field!: string;
  @ApiProperty() note!: string;
  @ApiProperty({ enum: ['OPEN', 'CORRECTED', 'REJECTED'] }) status!: string;
  @ApiProperty({ type: String, format: 'date-time' }) createdAt!: string;
  @ApiProperty({ type: String, format: 'date-time', nullable: true }) resolvedAt!: string | null;
}

/** The hospital notice as MoI pulls it by reference (gateway only). */
export class PulledNoticeDto {
  @ApiProperty() noticeRef!: string;
  @ApiProperty() version!: number;
  @ApiProperty({ description: 'sha256 of the notice fields and version: MoI keeps it as evidence' }) hash!: string;
  @ApiProperty({ enum: ['RECORDED', 'CLAIMED', 'REGISTERED'] }) status!: string;
  @ApiProperty() motherNid!: string;
  @ApiProperty({ type: String, nullable: true }) fatherNid!: string | null;
  @ApiProperty({ enum: ['M', 'F'] }) childGender!: string;
  @ApiProperty({ type: String, format: 'date-time' }) birthAt!: string;
  @ApiProperty({ example: '2026-12-10' }) birthDate!: string;
  @ApiProperty() birthWeightGrams!: number;
  @ApiProperty({ type: PlaceOfDeliveryOutDto }) placeOfDelivery!: PlaceOfDeliveryOutDto;
  @ApiProperty({ type: AdminCodesDto }) parentsResidence!: AdminCodesDto;
  @ApiProperty({ type: [OpenCorrectionDto], description: 'Correction requests a parent made on this notice' }) corrections!: OpenCorrectionDto[];
}

class MatchQuery {
  @ApiProperty({ example: '100000001' }) @Matches(/^\d{9}$/) motherNid!: string;
  @ApiProperty({ example: '2026-12-10' }) @Matches(/^\d{4}-\d{2}-\d{2}$/) birthDate!: string;
  @ApiProperty({ example: 'H-PP-001' }) @IsString() @IsNotEmpty() hospitalId!: string;
  @ApiProperty({ example: '100000001', description: 'The parent asking (mother or father on the notice)' }) @Matches(/^\d{9}$/) requesterNid!: string;
}

class RequesterQuery {
  @ApiProperty({ example: '100000001', description: 'The parent asking (mother or father on the notice)' }) @Matches(/^\d{9}$/) requesterNid!: string;
}

class NoticeStatusDto {
  @ApiProperty({ enum: ['CLAIMED', 'REGISTERED'] }) @IsIn(['CLAIMED', 'REGISTERED']) status!: 'CLAIMED' | 'REGISTERED';
  @ApiPropertyOptional({ description: 'KIDC, once registered' }) @IsOptional() @IsString() rootRecordId?: string;
}

class NoticeStatusResultDto {
  @ApiProperty() noticeRef!: string;
  @ApiProperty() status!: string;
}

class ReminderResultDto {
  @ApiProperty() noticeRef!: string;
  @ApiProperty({ enum: ['PORTAL', 'VILLAGE_CHIEF'], description: 'PORTAL: the mother has a portal account and was notified; VILLAGE_CHIEF: contact her via the village chief' })
  channel!: string;
  @ApiProperty({ type: String, format: 'date-time' }) sentAt!: string;
}

class ReportMistakeDto {
  @ApiProperty({ example: '100000001' }) @Matches(/^\d{9}$/) requesterNid!: string;
  @ApiProperty({ enum: MOH_NOTICE_FIELDS }) @IsIn(MOH_NOTICE_FIELDS) field!: MohNoticeField;
  @ApiProperty({ example: 'The baby was born at 13:15, not 03:15' }) @IsString() @IsNotEmpty() @MaxLength(300) note!: string;
}

class ResolveCorrectionDto {
  @ApiPropertyOptional({ description: 'The corrected value (M/F, ISO date-time, grams, or hospital id). Omit with reject' }) @IsOptional() @IsString() value?: string;
  @ApiPropertyOptional({ description: 'The hospital checked and the notice was right' }) @IsOptional() @IsBoolean() reject?: boolean;
}

export class CorrectionRequestDto extends OpenCorrectionDto {
  @ApiProperty() noticeRef!: string;
  @ApiProperty() notificationId!: string;
  @ApiProperty() requestedByNid!: string;
  @ApiProperty({ type: String, nullable: true }) oldValue!: string | null;
  @ApiProperty({ type: String, nullable: true }) newValue!: string | null;
  @ApiProperty({ description: 'The current value of the field on the notice' }) currentValue!: string;
}

/** The notification as MoH shows it (with the hospital name, which only MoH keeps). */
function present(n: BirthNotification & { hospital?: unknown; corrections?: NoticeCorrectionRequest[] }, hospitalName: string) {
  const {
    hospital: _hospital,
    corrections,
    parentsResidenceProvinceCode: _p,
    parentsResidenceDistrictCode: _d,
    parentsResidenceCommuneCode: _c,
    parentsResidenceVillageCode: _v,
    proposedLastNameKh: _a,
    proposedFirstNameKh: _b,
    proposedLastNameEn: _e,
    proposedFirstNameEn: _f,
    ...rest
  } = n;
  return { ...rest, parentsResidence: parentsResidenceOf(n), hospitalName, openCorrections: (corrections ?? []).filter((c) => c.status === 'OPEN').length };
}

const presentCorrection = (c: NoticeCorrectionRequest) => ({
  id: c.id,
  field: c.field,
  note: c.note,
  status: c.status,
  createdAt: c.createdAt.toISOString(),
  resolvedAt: c.resolvedAt?.toISOString() ?? null,
});

const NO_NOTICE = 'NO_BIRTH_NOTICE';

@Injectable()
export class MohService {
  private readonly log = new Logger('MOH');
  private readonly gateway = new GatewayClient(MemberCode.MOH);

  constructor(private readonly db: MohPrisma) {}

  hospitals() {
    return this.db.hospital.findMany({ orderBy: { id: 'asc' } });
  }

  async create(dto: CreateNotificationDto) {
    const hospital = await this.db.hospital.findUnique({ where: { id: dto.hospitalId } });
    if (!hospital) throw apiError(404, ErrorCode.NOT_FOUND, `Unknown hospital ${dto.hospitalId}`);
    const id = randomUUID();
    const n = await this.db.birthNotification.create({
      data: {
        id,
        reference: noticeReference(id),
        hospitalId: dto.hospitalId,
        motherNid: dto.motherNid,
        fatherNid: dto.fatherNid ?? null,
        childGender: dto.childGender,
        birthAt: new Date(dto.birthDatetime),
        // ទីកន្លែងសម្រាល = the hospital's own village; the place of birth is the parents' residence (decided by MOI).
        placeOfDeliveryCode: hospital.placeCode,
        parentsResidenceProvinceCode: dto.parentsResidence.provinceCode,
        parentsResidenceDistrictCode: dto.parentsResidence.districtCode,
        parentsResidenceCommuneCode: dto.parentsResidence.communeCode,
        parentsResidenceVillageCode: dto.parentsResidence.villageCode,
        birthWeightGrams: dto.birthWeightGrams,
      },
    });
    const signalled = await this.sendSignals(n.id);
    const saved = (await this.db.birthNotification.findUnique({ where: { id: n.id } }))!;
    return { notification: present(saved, hospital.name), reference: saved.reference, signalled };
  }

  /**
   * The birth signal to MoI over CamDX: { noticeRef, residenceCommuneCode, birthDate } only. A notice whose signal
   * could not be sent is sent again with the next one. Returns whether the given notice's signal got through.
   */
  private async sendSignals(justSaved: string): Promise<boolean> {
    const pending = await this.db.birthNotification.findMany({ where: { signalledAt: null }, orderBy: { createdAt: 'asc' }, take: 20 });
    let ok = false;
    for (const n of pending) {
      try {
        await this.gateway.call({ method: 'POST', member: MemberCode.MOI, service: ServiceCode.sendBirthSignal, body: birthSignalOf(n) });
        await this.db.birthNotification.update({ where: { id: n.id }, data: { signalledAt: new Date() } });
        if (n.id === justSaved) ok = true;
      } catch (err) {
        this.log.warn(`birth signal ${n.reference} not sent: ${String(err)}`);
      }
    }
    return ok;
  }

  async list() {
    const rows = await this.db.birthNotification.findMany({ orderBy: { createdAt: 'desc' }, take: 30, include: { hospital: true, corrections: true } });
    return rows.map((n) => present(n, n.hospital.name));
  }

  /** Look up a parent in the national ID register through CamDX (names only — ACL-filtered). */
  async lookupParent(nid: string) {
    const res = await this.gateway.call<ParentLookupDto>({ method: 'GET', member: MemberCode.MOI, service: ServiceCode.lookupParent, path: nid });
    return res.body;
  }

  async get(id: string) {
    const n = await this.db.birthNotification.findUnique({ where: { id }, include: { hospital: true, corrections: true } });
    if (!n) throw apiError(404, ErrorCode.NOT_FOUND, `Notification ${id} not found`);
    return present(n, n.hospital.name);
  }

  // ── for MoI (gateway only) ──────────────────────────────────────────────
  /** A notice only for a parent named on it: anyone else gets the same answer as for a notice that does not exist. */
  private async noticeFor(where: { reference: string } | { motherNid: string; birthDate: string; hospitalId: string }, requesterNid: string) {
    const include = { hospital: true, corrections: { orderBy: { createdAt: 'desc' as const } } };
    let n;
    if ('reference' in where) {
      n = await this.db.birthNotification.findUnique({ where: { reference: where.reference }, include });
    } else {
      const day = new Date(`${where.birthDate}T00:00:00+07:00`);
      const rows = await this.db.birthNotification.findMany({
        where: { motherNid: where.motherNid, hospitalId: where.hospitalId, birthAt: { gte: day, lt: new Date(day.getTime() + 86_400_000) } },
        include,
      });
      n = rows.length === 1 ? rows[0] : null;
    }
    if (!n || (n.motherNid !== requesterNid && n.fatherNid !== requesterNid)) {
      throw apiError(404, NO_NOTICE, 'No hospital birth notice with this reference names you as mother or father');
    }
    return n;
  }

  private pulled(n: Awaited<ReturnType<MohService['noticeFor']>>) {
    const data = noticeData(n, n.hospital);
    return { ...data, hash: noticeHash(data), corrections: n.corrections.map(presentCorrection) };
  }

  async noticeByRef(ref: string, requesterNid: string) {
    return this.pulled(await this.noticeFor({ reference: ref }, requesterNid));
  }

  async noticeByMatch(q: MatchQuery) {
    return this.pulled(await this.noticeFor({ motherNid: q.motherNid, birthDate: q.birthDate, hospitalId: q.hospitalId }, q.requesterNid));
  }

  /** MoI tells MOH the notice was claimed (request submitted) or registered (KIDC issued). */
  async setStatus(ref: string, dto: NoticeStatusDto) {
    const n = await this.db.birthNotification.findUnique({ where: { reference: ref } });
    if (!n) throw apiError(404, ErrorCode.NOT_FOUND, `Notice ${ref} not found`);
    if (n.status === 'REGISTERED' && dto.status === 'CLAIMED') return { noticeRef: ref, status: n.status };
    const saved = await this.db.birthNotification.update({
      where: { id: n.id },
      data: { status: dto.status, ...(dto.rootRecordId ? { rootRecordId: dto.rootRecordId } : {}) },
    });
    return { noticeRef: ref, status: saved.status };
  }

  /**
   * The commune asks MOH to remind the mother of an unclaimed notice (MoI does not know who she is). With a portal
   * account she gets a portal notification (a kind and a link only); otherwise the commune contacts her via the
   * village chief.
   */
  async remind(ref: string) {
    const n = await this.db.birthNotification.findUnique({ where: { reference: ref } });
    if (!n) throw apiError(404, ErrorCode.NOT_FOUND, `Notice ${ref} not found`);
    if (n.status !== 'RECORDED') throw apiError(409, 'NOTICE_ALREADY_CLAIMED', `Notice ${ref} is already ${n.status}`);
    let delivered = 0;
    try {
      const res = await this.gateway.call<{ delivered: number }>({
        method: 'POST',
        member: MemberCode.PORTAL,
        service: ServiceCode.notifyCitizen,
        body: { nids: [n.motherNid], kind: 'BIRTH_NOTICE_REMINDER', link: `/portal?notice=${ref}` },
      });
      delivered = res.body.delivered;
    } catch (err) {
      this.log.warn(`reminder for ${ref} not delivered to the portal: ${String(err)}`);
    }
    const channel = delivered > 0 ? 'PORTAL' : 'VILLAGE_CHIEF';
    const sentAt = new Date();
    await this.db.birthNotification.update({ where: { id: n.id }, data: { reminderSentAt: sentAt, reminderChannel: channel } });
    return { noticeRef: ref, channel, sentAt: sentAt.toISOString() };
  }

  /** A parent reports a mistake in the hospital data (through the portal). Only the hospital can correct the notice. */
  async reportMistake(ref: string, dto: ReportMistakeDto) {
    const n = await this.noticeFor({ reference: ref }, dto.requesterNid);
    if (n.status === 'REGISTERED') throw apiError(409, 'NOTICE_ALREADY_REGISTERED', 'The birth is registered: the commune corrects the birth record now');
    const open = n.corrections.find((c) => c.status === 'OPEN' && c.field === dto.field);
    const c = open ?? (await this.db.noticeCorrectionRequest.create({ data: { notificationId: n.id, field: dto.field, note: dto.note.trim(), requestedByNid: dto.requesterNid } }));
    return presentCorrection(c);
  }

  // ── hospital panel: សំណើកែតម្រូវ ─────────────────────────────────────────
  async correctionRequests() {
    const rows = await this.db.noticeCorrectionRequest.findMany({ orderBy: { createdAt: 'desc' }, take: 50, include: { notification: true } });
    return rows.map((c) => ({
      ...presentCorrection(c),
      noticeRef: c.notification.reference,
      notificationId: c.notificationId,
      requestedByNid: c.requestedByNid,
      oldValue: c.oldValue,
      newValue: c.newValue,
      currentValue: fieldText(c.notification, c.field as MohNoticeField),
    }));
  }

  /** The hospital corrects its notice (version + 1: the portal preview shows the new value on its next pull), or rejects. */
  async resolveCorrection(id: string, dto: ResolveCorrectionDto) {
    const c = await this.db.noticeCorrectionRequest.findUnique({ where: { id }, include: { notification: true } });
    if (!c) throw apiError(404, ErrorCode.NOT_FOUND, `Correction request ${id} not found`);
    if (c.status !== 'OPEN') throw apiError(409, 'CORRECTION_CLOSED', `Correction request is already ${c.status}`);
    const n = c.notification;
    const field = c.field as MohNoticeField;
    if (dto.reject) {
      await this.db.noticeCorrectionRequest.update({ where: { id }, data: { status: 'REJECTED', resolvedAt: new Date(), oldValue: fieldText(n, field) } });
      return (await this.correctionRequests()).find((r) => r.id === id)!;
    }
    if (!dto.value) throw apiError(400, ErrorCode.VALIDATION_FAILED, 'Give the corrected value, or reject');
    const change = noticeCorrection(field, dto.value, n.version);
    if (!change.ok) throw apiError(422, ErrorCode.VALIDATION_FAILED, change.message);
    const data = { ...change.data };
    if (field === 'placeOfDelivery') {
      const h = await this.db.hospital.findUnique({ where: { id: dto.value.trim() } });
      if (!h) throw apiError(422, ErrorCode.VALIDATION_FAILED, `Unknown hospital ${dto.value}`);
      data['placeOfDeliveryCode'] = h.placeCode;
    }
    const updated = await this.db.birthNotification.update({ where: { id: n.id }, data });
    await this.db.noticeCorrectionRequest.update({
      where: { id },
      data: { status: 'CORRECTED', resolvedAt: new Date(), oldValue: fieldText(n, field), newValue: fieldText(updated, field) },
    });
    return (await this.correctionRequests()).find((r) => r.id === id)!;
  }
}

const onlyMoi = (req: GatewayRequest) => {
  if (!req.gateway?.client.includes('/MOI/')) throw apiError(403, ErrorCode.ACCESS_DENIED, 'Only the civil registry (MoI) may call this');
};

@ApiTags('moh')
@Controller('moh')
export class MohController {
  constructor(private readonly moh: MohService) {}

  @Get('hospitals')
  @ApiOperation({ summary: 'Hospitals' })
  @ApiOkResponse({ type: [HospitalDto] })
  hospitals() {
    return this.moh.hospitals();
  }

  @Get('notifications')
  @ApiOperation({ summary: 'Recent birth notices saved by this hospital system' })
  @ApiOkResponse({ type: [NotificationDto] })
  list() {
    return this.moh.list();
  }

  @Get('parents/:nid')
  @ApiOperation({ summary: 'Mother/father NID lookup via CamDX (MOI lookupParent: names + registered residence)' })
  @ApiOkResponse({ type: ParentLookupDto })
  lookup(@Param('nid') nid: string) {
    return this.moh.lookupParent(nid);
  }

  @Post('notifications')
  @ApiOperation({
    summary:
      'Save a birth notice in MOH DB. The mother gets a slip with the reference (+ QR); MoI gets only the birth signal { noticeRef, residenceCommuneCode, birthDate } over CamDX (sendBirthSignal)',
  })
  @ApiCreatedResponse({ type: CreateNotificationResultDto })
  create(@Body() dto: CreateNotificationDto) {
    return this.moh.create(dto);
  }

  @Get('notifications/:id')
  @ApiOperation({ summary: 'Get a birth notice' })
  @ApiOkResponse({ type: NotificationDto })
  get(@Param('id') id: string) {
    return this.moh.get(id);
  }

  @Get('correction-requests')
  @ApiOperation({ summary: 'សំណើកែតម្រូវ: mistakes parents reported in hospital data (only the hospital corrects its notice)' })
  @ApiOkResponse({ type: [CorrectionRequestDto] })
  correctionRequests() {
    return this.moh.correctionRequests();
  }

  @Post('correction-requests/:id/resolve')
  @HttpCode(200)
  @ApiOperation({ summary: 'The hospital corrects the field (notice version + 1; the portal preview shows it on its next pull) or rejects the request' })
  @ApiOkResponse({ type: CorrectionRequestDto })
  resolveCorrection(@Param('id') id: string, @Body() dto: ResolveCorrectionDto) {
    return this.moh.resolveCorrection(id, dto);
  }

  // Declared before 'notices/:ref' so 'match' is not read as a reference.
  @Get('notices/match')
  @UseGuards(GatewayRequestGuard)
  @ApiSecurity('gateway-signature')
  @ApiOperation({ summary: '[gateway only, MoI] getBirthNotice by fallback match: mother ID + birth date + hospital (exactly one notice, naming the requester)' })
  @ApiOkResponse({ type: PulledNoticeDto })
  noticeByMatch(@Query() q: MatchQuery, @Req() req: GatewayRequest) {
    onlyMoi(req);
    return this.moh.noticeByMatch(q);
  }

  @Get('notices/:ref')
  @UseGuards(GatewayRequestGuard)
  @ApiSecurity('gateway-signature')
  @ApiOperation({ summary: '[gateway only, MoI] getBirthNotice: the notice by its reference, for a parent named on it (anyone else → 404 NO_BIRTH_NOTICE)' })
  @ApiOkResponse({ type: PulledNoticeDto })
  noticeByRef(@Param('ref') ref: string, @Query() q: RequesterQuery, @Req() req: GatewayRequest) {
    onlyMoi(req);
    return this.moh.noticeByRef(ref, q.requesterNid);
  }

  @Post('notices/:ref/status')
  @HttpCode(200)
  @UseGuards(GatewayRequestGuard)
  @ApiSecurity('gateway-signature')
  @ApiOperation({ summary: '[gateway only, MoI] setBirthNoticeStatus: CLAIMED (request submitted) or REGISTERED (KIDC issued)' })
  @ApiOkResponse({ type: NoticeStatusResultDto })
  setStatus(@Param('ref') ref: string, @Body() dto: NoticeStatusDto, @Req() req: GatewayRequest) {
    onlyMoi(req);
    return this.moh.setStatus(ref, dto);
  }

  @Post('notices/:ref/reminder')
  @HttpCode(200)
  @UseGuards(GatewayRequestGuard)
  @ApiSecurity('gateway-signature')
  @ApiOperation({ summary: '[gateway only, MoI] remindBirthNotice: a portal notification to the mother, or "contact via the village chief" when she has no portal account' })
  @ApiOkResponse({ type: ReminderResultDto })
  remind(@Param('ref') ref: string, @Req() req: GatewayRequest) {
    onlyMoi(req);
    return this.moh.remind(ref);
  }

  @Post('notices/:ref/correction-requests')
  @UseGuards(GatewayRequestGuard)
  @ApiSecurity('gateway-signature')
  @ApiOperation({ summary: '[gateway only, citizen portal] reportBirthNoticeMistake: a parent named on the notice reports a mistake in hospital data (one open request per field)' })
  @ApiCreatedResponse({ type: OpenCorrectionDto })
  reportMistake(@Param('ref') ref: string, @Body() dto: ReportMistakeDto, @Req() req: GatewayRequest) {
    if (!req.gateway?.client.includes('/PORTAL/')) throw apiError(403, ErrorCode.ACCESS_DENIED, 'Parents report mistakes through the citizen portal');
    return this.moh.reportMistake(ref, dto);
  }
}

@Module({ controllers: [MohController], providers: [MohPrisma, MohService] })
export class MohModule {}
