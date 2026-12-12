import { Body, Controller, Get, HttpCode, Param, Patch, Post, Query, Req, UseGuards } from '@nestjs/common';
import { ApiCreatedResponse, ApiOkResponse, ApiOperation, ApiPropertyOptional, ApiQuery, ApiSecurity, ApiTags } from '@nestjs/swagger';
import { AREA_LEVELS, AREA_TYPES, ErrorCode } from '@rr/shared';
import { Type } from 'class-transformer';
import { IsInt, IsOptional, IsString, Matches, Min } from 'class-validator';
import { apiError } from '../common/api-error';
import { NationalIdCardDto, RootRecordDto } from '../common/api-docs';
import { GatewayRequest, GatewayRequestGuard } from '../common/gateway-request.guard';
import { BirthRequestBodyDto, BirthRequestNamesDto, CorrectionDto, CreateDeclarationDto, CreatePaperDraftDto, ParentConfirmDto, RegisterNationalIdDto, UpdateDraftDto, VerifyRegisterBookDto } from './dto';
import {
  AdminAreaDto,
  AdminAreaWithPathDto,
  BirthRequestDto,
  BirthRequestsDto,
  CertificateDto,
  ChildrenDto,
  CitizenSummaryDto,
  ClerkRecordDto,
  ConfirmResultDto,
  CorrectionResultDto,
  HistoryDto,
  RecordSummaryDto,
  RegistrationDto,
  ValidateResultDto,
  VerifyResultDto,
} from './moi.responses';
import { MoiService } from './moi.service';

class InboxQuery {
  @ApiPropertyOptional({ description: 'Comma-separated statuses', example: 'DRAFT,AWAITING_PARENT' })
  @IsOptional()
  @IsString()
  status?: string;

  @ApiPropertyOptional({ description: 'Only notices addressed to this commune/sangkat (the parents’ residence)', example: '120101' })
  @IsOptional()
  @Matches(/^\d{6}$/)
  commune?: string;
}

class SearchQuery {
  @ApiPropertyOptional({ description: 'KIDC or name fragment' }) @IsOptional() @IsString() q?: string;
}

/**
 * The parent's identity comes from the citizen portal, where they signed in with CamDigiKey (identity only), never
 * from the browser. CamDigiKey itself does not act for people any more.
 */
function onlyPortal(req: GatewayRequest, message = 'Only the citizen portal may ask on behalf of a parent') {
  if (!req.gateway?.client.includes('/PORTAL/')) throw apiError(403, ErrorCode.ACCESS_DENIED, message);
}

@ApiTags('moi-registry')
@Controller('moi/registrations')
export class RegistrationsController {
  constructor(private readonly moi: MoiService) {}

  @Get()
  @ApiOperation({ summary: '[clerk] Registrar inbox: hospital notifications, digitised paper certificates and births declared at the commune' })
  @ApiOkResponse({ type: [RegistrationDto] })
  inbox(@Query() q: InboxQuery) {
    return this.moi.listRegistrations((q.status ?? '').split(',').filter(Boolean), q.commune);
  }

  // Citizen portal requests. Declared before the ':id' routes so 'requests' is not read as an id.
  @Post('requests')
  @UseGuards(GatewayRequestGuard)
  @ApiSecurity('gateway-signature')
  @ApiOperation({
    summary:
      '[gateway only, citizen portal] A parent asks for the birth certificate in the citizen portal. MoI pulls the hospital notices naming them from MoH (findBirthNotices) and creates the draft for the commune of the parents’ residence. No notice → 404 NO_BIRTH_NOTICE; asking again returns the same drafts',
  })
  @ApiCreatedResponse({ type: BirthRequestsDto })
  requestBirthRegistration(@Body() dto: BirthRequestBodyDto, @Req() req: GatewayRequest) {
    onlyPortal(req);
    return this.moi.requestBirthRegistration(dto.requesterNid);
  }

  @Get('requests')
  @UseGuards(GatewayRequestGuard)
  @ApiSecurity('gateway-signature')
  @ApiOperation({ summary: '[gateway only, citizen portal] The portal requests for children of this parent, with their status' })
  @ApiQuery({ name: 'requesterNid', example: '100000004' })
  @ApiOkResponse({ type: BirthRequestsDto })
  listBirthRegistrationRequests(@Query('requesterNid') requesterNid: string, @Req() req: GatewayRequest) {
    onlyPortal(req);
    if (!/^\d{9}$/.test(requesterNid ?? '')) throw apiError(400, ErrorCode.VALIDATION_FAILED, 'requesterNid must be a 9-digit ID number');
    return this.moi.listBirthRegistrationRequests(requesterNid);
  }

  @Patch('requests/:id')
  @UseGuards(GatewayRequestGuard)
  @ApiSecurity('gateway-signature')
  @ApiOperation({
    summary:
      '[gateway only, citizen portal] The parent who asked fixes the child’s names while it is a draft. Same rules as the clerk: any ERROR → 422, nothing saved. Another person → 403 NOT_THE_REQUESTER; already sent → 409 NOT_A_DRAFT',
  })
  @ApiOkResponse({ type: BirthRequestDto })
  updateBirthRegistrationRequest(@Param('id') id: string, @Body() dto: BirthRequestNamesDto, @Req() req: GatewayRequest) {
    onlyPortal(req);
    return this.moi.updateBirthRegistrationRequest(id, dto);
  }

  @Post('paper')
  @ApiOperation({
    summary:
      '[clerk] Digitise an existing paper birth certificate or birth confirmation certificate (a child born before the system). Without a matching register-book check by the issuing commune it is NEEDS_VERIFICATION and cannot be sent. On confirmation the record keeps the certificate’s book, number and date. Any ERROR → 422, nothing saved; the same issuing commune + book + number twice → 409',
  })
  @ApiCreatedResponse({ type: RegistrationDto })
  createPaperDraft(@Body() dto: CreatePaperDraftDto) {
    return this.moi.createPaperDraft(dto);
  }

  @Post('declaration')
  @ApiOperation({
    summary:
      '[clerk] Declare a birth with no hospital notice (born at home, or never registered). Evidence: within 30 days a village chief statement or 2 witnesses; later 2 witnesses, a village chief statement and the reason for the late registration (no court decision). The place of birth on the record is the parents’ residence. Any ERROR → 422, nothing saved',
  })
  @ApiCreatedResponse({ type: RegistrationDto })
  createDeclaration(@Body() dto: CreateDeclarationDto) {
    return this.moi.createDeclaration(dto);
  }

  @Get(':id')
  @ApiOperation({ summary: '[clerk] Get a draft/confirmed registration with validation issues' })
  @ApiOkResponse({ type: RegistrationDto })
  get(@Param('id') id: string) {
    return this.moi.getDraft(id);
  }

  @Patch(':id')
  @ApiOperation({ summary: '[clerk] Edit a draft. Validation runs first; any ERROR → 422 and nothing is saved' })
  @ApiOkResponse({ type: RegistrationDto })
  update(@Param('id') id: string, @Body() dto: UpdateDraftDto) {
    return this.moi.updateDraft(id, dto, false);
  }

  @Post(':id/validate')
  @HttpCode(200)
  @ApiOperation({ summary: '[clerk] Dry-run validation of proposed edits (never saves)' })
  @ApiOkResponse({ type: ValidateResultDto })
  validate(@Param('id') id: string, @Body() dto: UpdateDraftDto) {
    return this.moi.updateDraft(id, dto, true);
  }

  @Post(':id/register-book-check')
  @HttpCode(200)
  @ApiOperation({
    summary:
      '[clerk] Paper certificate: the issuing commune checks its register book. Another commune → 403 NOT_ISSUING_COMMUNE. A matching entry → DRAFT (can be sent); otherwise NEEDS_VERIFICATION',
  })
  @ApiOkResponse({ type: RegistrationDto })
  verifyRegisterBook(@Param('id') id: string, @Body() dto: VerifyRegisterBookDto) {
    return this.moi.verifyRegisterBook(id, dto);
  }

  @Post(':id/send-to-parents')
  @HttpCode(200)
  @ApiOperation({ summary: '[clerk] Validate, set AWAITING_PARENT and ask for confirmation in the citizen portal (event): a parent, or the person themself from 15 with an ID card. NEEDS_VERIFICATION → 409' })
  @ApiOkResponse({ type: RegistrationDto })
  sendToParents(@Param('id') id: string) {
    return this.moi.sendToParents(id);
  }

  @Post(':id/parent-confirm')
  @UseGuards(GatewayRequestGuard)
  @ApiSecurity('gateway-signature')
  @ApiOperation({ summary: '[gateway only, citizen portal] Parent confirms → CONFIRMED, KIDC + register entry assigned, signed QR issued' })
  @ApiCreatedResponse({ type: ConfirmResultDto })
  confirm(@Param('id') id: string, @Body() dto: ParentConfirmDto, @Req() req: GatewayRequest) {
    // The parent's identity comes from the portal session (signed in with CamDigiKey), never from the browser.
    onlyPortal(req, 'Only the citizen portal may confirm on behalf of a parent');
    return this.moi.parentConfirm(id, dto.confirmedByNid);
  }
}

class UpdateQuery {
  @ApiPropertyOptional({ default: 0, description: 'The version the holder has: fields changed in later versions are returned' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  since?: number;
}

@ApiTags('moi-registry')
@Controller('moi/records')
export class RecordsController {
  constructor(private readonly moi: MoiService) {}

  @Get(':rootRecordId')
  @UseGuards(GatewayRequestGuard)
  @ApiSecurity('gateway-signature')
  @ApiOperation({ summary: '[gateway only] Full birth record — the gateway filters fields (dotted paths for parents) per ACL ∩ consent' })
  @ApiOkResponse({ type: RootRecordDto })
  get(@Param('rootRecordId') id: string) {
    return this.moi.getRecord(id);
  }

  @Get(':rootRecordId/update')
  @UseGuards(GatewayRequestGuard)
  @ApiSecurity('gateway-signature')
  @ApiOperation({
    summary: '[gateway only] getRecordUpdate: after a record.corrected notice, a holder pulls the current values of the fields changed since a version',
    description: 'No consent token: the gateway lets only a member that already holds this record call it, and releases only the fields it holds.',
  })
  @ApiOkResponse({ type: RootRecordDto, description: 'kidc + only the fields changed since `since` (filtered again by the gateway)' })
  update(@Param('rootRecordId') id: string, @Query() q: UpdateQuery) {
    return this.moi.recordUpdate(id, q.since ?? 0);
  }

  @Get(':rootRecordId/guardians')
  @UseGuards(GatewayRequestGuard)
  @ApiSecurity('gateway-signature')
  @ApiOperation({ summary: '[gateway only] Guardian ID numbers, name + date of birth (used by the citizen portal approval rules)' })
  guardians(@Param('rootRecordId') id: string) {
    return this.moi.guardians(id);
  }

  @Post(':rootRecordId/national-id')
  @UseGuards(GatewayRequestGuard)
  @ApiSecurity('gateway-signature')
  @ApiOperation({
    summary: '[gateway only, GDI] Enter a first national ID card in the register; the register assigns the 9-digit number',
    description:
      'Names, sex, date and place of birth come from this root record and the address from the registered residence; GDI sends only ' +
      'height and visible marks. 15+ only (SUBJECT_TOO_YOUNG), one card per KIDC (ALREADY_EXISTS). Publishes national_id.issued (CamDigiKey eKYC learns the card).',
  })
  @ApiCreatedResponse({ type: NationalIdCardDto })
  registerNationalId(@Param('rootRecordId') id: string, @Body() dto: RegisterNationalIdDto, @Req() req: GatewayRequest) {
    if (!req.gateway?.client.includes('/GDI/')) {
      throw apiError(403, ErrorCode.ACCESS_DENIED, 'Only the ID office (GDI) may issue national ID cards');
    }
    return this.moi.registerNationalId(id, dto);
  }

  @Post(':rootRecordId/corrections')
  @ApiOperation({
    summary: '[clerk] Apply one of the 9 administrative corrections, or a court-ordered change with its court decision number; tells holders (field names only)',
  })
  @ApiCreatedResponse({ type: CorrectionResultDto })
  correct(@Param('rootRecordId') id: string, @Body() dto: CorrectionDto) {
    return this.moi.correct(id, dto, false);
  }

  @Post(':rootRecordId/corrections/preview')
  @HttpCode(200)
  @ApiOperation({ summary: '[clerk] Dry run: before/after diff, or COURT_ORDER_REQUIRED — nothing is saved' })
  @ApiOkResponse({ type: CorrectionResultDto })
  preview(@Param('rootRecordId') id: string, @Body() dto: CorrectionDto) {
    return this.moi.correct(id, dto, true);
  }

  @Get(':rootRecordId/corrections')
  @ApiOperation({ summary: '[clerk] Full correction history (before/after per version)' })
  @ApiOkResponse({ type: HistoryDto })
  history(@Param('rootRecordId') id: string) {
    return this.moi.history(id);
  }
}

@ApiTags('moi-registry')
@Controller('moi/clerk/records')
export class ClerkRecordsController {
  constructor(private readonly moi: MoiService) {}

  @Get()
  @ApiOperation({ summary: '[clerk] Search root records by id or name' })
  @ApiOkResponse({ type: [RecordSummaryDto] })
  search(@Query() q: SearchQuery) {
    return this.moi.searchRecords(q.q);
  }

  @Get(':rootRecordId')
  @ApiOkResponse({ type: ClerkRecordDto })
  get(@Param('rootRecordId') id: string) {
    return this.moi.clerkRecord(id);
  }

  @Get(':rootRecordId/certificate')
  @ApiOperation({ summary: '[clerk] Data for the printable certificate copy (សេចក្តីចម្លងសំបុត្រកំណើត) incl. signed QR' })
  @ApiOkResponse({ type: CertificateDto })
  certificate(@Param('rootRecordId') id: string) {
    return this.moi.certificate(id);
  }
}

@ApiTags('moi-registry')
@Controller('moi')
export class MoiPeopleController {
  constructor(private readonly moi: MoiService) {}

  @Get('citizens/:nid/summary')
  @UseGuards(GatewayRequestGuard)
  @ApiSecurity('gateway-signature')
  @ApiOperation({ summary: '[gateway only] Parent lookup for the hospital — names and registered residence' })
  @ApiOkResponse({ type: CitizenSummaryDto })
  citizen(@Param('nid') nid: string) {
    return this.moi.citizenSummary(nid);
  }

  @Get('citizens/:nid/id-card')
  @UseGuards(GatewayRequestGuard)
  @ApiSecurity('gateway-signature')
  @ApiOperation({ summary: '[gateway only, CamDigiKey or citizen portal] The holder’s own national ID card (printed fields + machine-readable lines)' })
  @ApiOkResponse({ type: NationalIdCardDto })
  idCard(@Param('nid') nid: string, @Req() req: GatewayRequest) {
    if (!req.gateway?.client.includes('/CAMDIGIKEY/') && !req.gateway?.client.includes('/PORTAL/')) {
      throw apiError(403, ErrorCode.ACCESS_DENIED, 'Only CamDigiKey or the citizen portal may show a card to its holder');
    }
    return this.moi.idCard(nid);
  }

  @Get('parents/:nid/children')
  @UseGuards(GatewayRequestGuard)
  @ApiSecurity('gateway-signature')
  @ApiOperation({ summary: '[gateway only] Children of a parent (citizen portal family view)' })
  @ApiOkResponse({ type: ChildrenDto })
  children(@Param('nid') nid: string) {
    return this.moi.children(nid);
  }
}

@Controller('moi')
export class MoiPublicController {
  constructor(private readonly moi: MoiService) {}

  @Get('verify/:qrToken')
  @ApiTags('verify')
  @ApiOperation({
    summary:
      '[public] Verify a birth-certificate QR: status (valid / revoked / superseded / invalid), certificate no., child name (Khmer + Latin), issue date, issuing commune — no parents, no KIDC',
  })
  @ApiOkResponse({ type: VerifyResultDto })
  verify(@Param('qrToken') token: string) {
    return this.moi.verify(token);
  }

  @Get('admin-areas')
  @ApiTags('moi-registry')
  @ApiOperation({
    summary: '[public] Admin areas for cascading dropdowns (Ministry of Planning 2023)',
    description:
      'No parameters: the provinces. `parent`: the children of that area. `type`: a level (PROVINCE, DISTRICT, COMMUNE, VILLAGE) ' +
      'or a specific type (KHAN, KRONG, SANGKAT…); without `parent` it lists every area of that type.',
  })
  @ApiQuery({ name: 'parent', required: false, example: '12' })
  @ApiQuery({ name: 'type', required: false, enum: [...AREA_LEVELS, ...AREA_TYPES.filter((t) => !(AREA_LEVELS as readonly string[]).includes(t))] })
  @ApiOkResponse({ type: [AdminAreaDto] })
  areas(@Query('parent') parent?: string, @Query('type') type?: string) {
    if (type && !(AREA_LEVELS as readonly string[]).includes(type) && !AREA_TYPES.includes(type)) {
      throw apiError(400, ErrorCode.VALIDATION_FAILED, `type must be one of ${[...new Set([...AREA_LEVELS, ...AREA_TYPES])].join(', ')}`);
    }
    return this.moi.listAreas(parent || undefined, type || undefined);
  }

  @Get('admin-areas/:code')
  @ApiTags('moi-registry')
  @ApiOperation({ summary: '[public] One admin area with its parents (to pre-fill cascading dropdowns from a village code)' })
  @ApiOkResponse({ type: AdminAreaWithPathDto })
  area(@Param('code') code: string) {
    return this.moi.getArea(code);
  }
}
