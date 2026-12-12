import { Body, Controller, Get, HttpCode, Injectable, Module, OnModuleDestroy, Param, Post, Req, UseGuards } from '@nestjs/common';
import { ApiCreatedResponse, ApiOkResponse, ApiOperation, ApiProperty, ApiPropertyOptional, ApiSecurity, ApiTags } from '@nestjs/swagger';
import { OBJ } from '../common/api-docs';
import { ErrorCode, EventType, MemberCode, ServiceCode } from '@rr/shared';
import { Type } from 'class-transformer';
import { IsIn, IsInt, IsISO8601, IsNotEmpty, IsOptional, IsString, Matches, Max, Min, ValidateNested } from 'class-validator';
import { AdminCodesDto } from '../common/admin-codes.dto';
import { apiError } from '../common/api-error';
import { GatewayEventDto } from '../common/event.dto';
import { GatewayClient } from '../common/gateway-client';
import { GatewayRequest, GatewayRequestGuard } from '../common/gateway-request.guard';
import { pgAdapter } from '../common/prisma-adapter';
import { PrismaClient, type BirthNotification } from './generated/prisma/client';
import { createDraftBody, parentsResidenceOf } from './notification-payload';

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
      'ទីលំនៅអចិន្ត្រៃយ៍របស់ឪពុកម្តាយ — the parents’ permanent residence. The notice goes to this commune/sangkat, and it becomes the child’s place of birth (MoI handbook).',
  })
  @ValidateNested()
  @Type(() => AdminCodesDto)
  parentsResidence!: AdminCodesDto;
  @ApiProperty({ example: 3200 }) @IsInt() @Min(300) @Max(7000) birthWeightGrams!: number;
  @ApiProperty({ example: 'កែវ', description: 'Family name (Khmer)' }) @IsString() @IsNotEmpty() proposedLastNameKh!: string;
  @ApiProperty({ example: 'សុវណ្ណ', description: 'Given name (Khmer)' }) @IsString() @IsNotEmpty() proposedFirstNameKh!: string;
  @ApiProperty({ example: 'KEO' }) @IsString() @IsNotEmpty() proposedLastNameEn!: string;
  @ApiProperty({ example: 'SOVANN' }) @IsString() @IsNotEmpty() proposedFirstNameEn!: string;
}

export class HospitalDto {
  @ApiProperty() id!: string;
  @ApiProperty() name!: string;
  @ApiProperty() nameKh!: string;
  @ApiProperty({ description: 'Village code of the hospital (= place of delivery of its births)' }) placeCode!: string;
}

export class PlaceOfDeliveryDto {
  @ApiProperty({ example: 'H-PP-001' }) hospitalId!: string;
  @ApiProperty({ example: '12020203', description: 'Village code of the hospital' }) villageCode!: string;
}

export class NotificationDto {
  @ApiProperty() id!: string;
  @ApiProperty() hospitalId!: string;
  @ApiProperty({ description: 'Hospital name: kept by MoH only, never sent to the civil registry' }) hospitalName!: string;
  @ApiProperty() motherNid!: string;
  @ApiProperty({ type: String, nullable: true }) fatherNid!: string | null;
  @ApiProperty() childGender!: string;
  @ApiProperty({ type: String, format: 'date-time' }) birthAt!: string;
  @ApiProperty({ description: 'ទីកន្លែងសម្រាល: village code of the hospital (MoH only — not the place of birth)' }) placeOfDeliveryCode!: string;
  @ApiProperty({ type: AdminCodesDto, description: 'ទីលំនៅអចិន្ត្រៃយ៍របស់ឪពុកម្តាយ (decides the receiving commune)' }) parentsResidence!: AdminCodesDto;
  @ApiProperty() birthWeightGrams!: number;
  @ApiProperty() proposedLastNameKh!: string;
  @ApiProperty() proposedFirstNameKh!: string;
  @ApiProperty() proposedLastNameEn!: string;
  @ApiProperty() proposedFirstNameEn!: string;
  @ApiProperty({ enum: ['RECORDED', 'PULLED_BY_MOI', 'REGISTERED'], description: 'RECORDED = kept at MoH; PULLED_BY_MOI = a parent asked and the commune fetched it' }) status!: string;
  @ApiProperty({ type: String, format: 'date-time', nullable: true }) pulledAt!: string | null;
  @ApiProperty({ type: String, nullable: true }) rootRecordId!: string | null;
  @ApiProperty({ type: String, format: 'date-time' }) createdAt!: string;
}

export class CreateNotificationResultDto {
  @ApiProperty({ type: NotificationDto }) notification!: NotificationDto;
  @ApiProperty({ example: 'BN-1A2B3C4D', description: 'Reference printed on the parents’ slip: they request the birth certificate in the citizen portal' }) reference!: string;
}

/** What MoI pulls when a parent asks: the draft body (no birth weight, no hospital name). */
export class NoticesForMoiDto {
  @ApiProperty({ type: 'array', items: OBJ, description: 'Unregistered notices where the ID number is the mother or father, as MoI creates its drafts from them' })
  notices!: Record<string, unknown>[];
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

/** The notification as MoH shows it (with the hospital name, which only MoH keeps). */
function present(n: BirthNotification & { hospital?: unknown }, hospitalName: string) {
  const {
    hospital: _hospital,
    parentsResidenceProvinceCode: _p,
    parentsResidenceDistrictCode: _d,
    parentsResidenceCommuneCode: _c,
    parentsResidenceVillageCode: _v,
    ...rest
  } = n;
  return { ...rest, parentsResidence: parentsResidenceOf(n), hospitalName };
}

/** The reference on the parents' slip. */
export const noticeReference = (id: string) => `BN-${id.replace(/-/g, '').slice(0, 8).toUpperCase()}`;

@Injectable()
export class MohService {
  private readonly gateway = new GatewayClient(MemberCode.MOH);

  constructor(private readonly db: MohPrisma) {}

  hospitals() {
    return this.db.hospital.findMany({ orderBy: { id: 'asc' } });
  }

  async create(dto: CreateNotificationDto) {
    const hospital = await this.db.hospital.findUnique({ where: { id: dto.hospitalId } });
    if (!hospital) throw apiError(404, ErrorCode.NOT_FOUND, `Unknown hospital ${dto.hospitalId}`);
    const n = await this.db.birthNotification.create({
      data: {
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
        proposedLastNameKh: dto.proposedLastNameKh,
        proposedFirstNameKh: dto.proposedFirstNameKh,
        proposedLastNameEn: dto.proposedLastNameEn,
        proposedFirstNameEn: dto.proposedFirstNameEn,
      },
    });
    // Kept at MoH: nothing is sent. The commune pulls it over CamDX when a parent asks for the birth certificate.
    return { notification: present(n, hospital.name), reference: noticeReference(n.id) };
  }

  /**
   * MoI pulls a parent's unregistered notices (findBirthNotices over CamDX) after the parent asked in the citizen
   * portal. Only the draft body leaves MoH: no birth weight, no hospital name.
   */
  async noticesForParent(nid: string) {
    const rows = await this.db.birthNotification.findMany({
      where: { status: { in: ['RECORDED', 'PULLED_BY_MOI'] }, OR: [{ motherNid: nid }, { fatherNid: nid }] },
      orderBy: { birthAt: 'desc' },
    });
    const fresh = rows.filter((n) => n.status === 'RECORDED').map((n) => n.id);
    if (fresh.length) await this.db.birthNotification.updateMany({ where: { id: { in: fresh } }, data: { status: 'PULLED_BY_MOI', pulledAt: new Date() } });
    return { notices: rows.map(createDraftBody) };
  }

  async list() {
    const rows = await this.db.birthNotification.findMany({ orderBy: { createdAt: 'desc' }, take: 30, include: { hospital: true } });
    return rows.map((n) => present(n, n.hospital.name));
  }

  /** Look up a parent in the national ID register through CamDX (names only — ACL-filtered). */
  async lookupParent(nid: string) {
    const res = await this.gateway.call<ParentLookupDto>({ method: 'GET', member: MemberCode.MOI, service: ServiceCode.lookupParent, path: nid });
    return res.body;
  }

  async get(id: string) {
    const n = await this.db.birthNotification.findUnique({ where: { id }, include: { hospital: true } });
    if (!n) throw apiError(404, ErrorCode.NOT_FOUND, `Notification ${id} not found`);
    return present(n, n.hospital.name);
  }

  /** record.created: link the notification to the new root record. */
  async onEvent(ev: GatewayEventDto) {
    if (ev.eventType !== EventType.RecordCreated) return { ignored: true };
    const ref = ev.data['notificationRef'];
    // record.created carries { kidc, notificationRef }
    if (typeof ref !== 'string') return { ignored: true };
    const res = await this.db.birthNotification.updateMany({
      where: { id: ref },
      data: { status: 'REGISTERED', rootRecordId: ev.subjectRootRecordId },
    });
    return { updated: res.count };
  }
}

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
  @ApiOperation({ summary: 'Recent birth notifications sent by this hospital system' })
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
  @ApiOperation({ summary: 'Hospital birth notification, kept at MoH (nothing is sent). The parents request the birth certificate in the citizen portal; the commune then pulls the notice over CamDX' })
  @ApiCreatedResponse({ type: CreateNotificationResultDto })
  create(@Body() dto: CreateNotificationDto) {
    return this.moh.create(dto);
  }

  @Get('notifications/:id')
  @ApiOperation({ summary: 'Get a birth notification' })
  @ApiOkResponse({ type: NotificationDto })
  get(@Param('id') id: string) {
    return this.moh.get(id);
  }

  @Get('notices/by-parent/:nid')
  @UseGuards(GatewayRequestGuard)
  @ApiSecurity('gateway-signature')
  @ApiOperation({ summary: "[gateway only, MoI] findBirthNotices: a parent's unregistered birth notices, pulled when the parent asks for the certificate (no birth weight, no hospital name)" })
  @ApiOkResponse({ type: NoticesForMoiDto })
  noticesForParent(@Param('nid') nid: string, @Req() req: GatewayRequest) {
    if (!req.gateway?.client.includes('/MOI/')) throw apiError(403, ErrorCode.ACCESS_DENIED, 'Only the civil registry (MoI) may pull birth notices');
    if (!/^\d{9}$/.test(nid)) throw apiError(400, ErrorCode.VALIDATION_FAILED, 'A 9-digit ID number is required');
    return this.moh.noticesForParent(nid);
  }

  @Post('events')
  @HttpCode(200)
  @UseGuards(GatewayRequestGuard)
  @ApiOperation({ summary: '[gateway only] Event delivery (record.created)' })
  onEvent(@Body() ev: GatewayEventDto) {
    return this.moh.onEvent(ev);
  }
}

@Module({ controllers: [MohController], providers: [MohPrisma, MohService] })
export class MohModule {}
