import { Body, Controller, Get, HttpCode, Param, Patch, Post, Query, Req, UseGuards } from '@nestjs/common';
import { ApiCreatedResponse, ApiOkResponse, ApiOperation, ApiPropertyOptional, ApiQuery, ApiSecurity, ApiTags } from '@nestjs/swagger';
import { AREA_LEVELS, AREA_TYPES, ErrorCode } from '@rr/shared';
import { Type } from 'class-transformer';
import { IsInt, IsOptional, IsString, Matches, Min } from 'class-validator';
import { apiError } from '../common/api-error';
import { NationalIdCardDto, RootRecordDto } from '../common/api-docs';
import { GatewayRequest, GatewayRequestGuard } from '../common/gateway-request.guard';
import {
  BirthRequestFillDto,
  BirthSignalInDto,
  ClerkCorrectionDecisionDto,
  ClerkCorrectionNoteDto,
  ConfirmBirthRequestDto,
  ConsentCollectDto,
  ConsentCreateDto,
  ConsentDecisionDto,
  ConsentRevokeDto,
  CorrectionDto,
  CorrectionRequestInDto,
  CreateDeclarationDto,
  CreatePaperDraftDto,
  OfficeStartDto,
  ParentConfirmDto,
  RegisterNationalIdDto,
  StartBirthRequestDto,
  ThumbprintDto,
  UpdateBirthRequestDto,
  UpdateDraftDto,
  VerifyRegisterBookDto,
} from './dto';
import { BirthRequestService } from './birth-requests.service';
import { CorrectionRequestService } from './correction-requests.service';
import { ConsentStoreService } from './consent-store.service';
import {
  AdminAreaDto,
  AdminAreaWithPathDto,
  ApproveResultDto,
  BirthRequestDto,
  BirthRequestsDto,
  CertificateDto,
  ClerkRegistrationDto,
  CollectedTokenDto,
  ConfirmationListDto,
  GdiIdentityDto,
  ReminderDto,
  SignalAckDto,
  StoredConsentDto,
  StoredConsentsForPersonDto,
  UnclaimedNoticeDto,
  ChildrenDto,
  CitizenSummaryDto,
  ClerkCorrectionRequestsDto,
  ClerkRecordDto,
  ConfirmResultDto,
  RecordCorrectionAppliedDto,
  RecordCorrectionRequestDto,
  RecordCorrectionRequestsDto,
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
  constructor(
    private readonly moi: MoiService,
    private readonly requests: BirthRequestService,
  ) {}

  @Get()
  @ApiOperation({ summary: '[clerk] Registrar inbox: hospital notifications, digitised paper certificates and births declared at the commune' })
  @ApiOkResponse({ type: [RegistrationDto] })
  inbox(@Query() q: InboxQuery) {
    return this.moi.listRegistrations((q.status ?? '').split(',').filter(Boolean), q.commune);
  }

  // The commune office: the clerk opens the same request form for the family. Declared before the ':id' routes.
  @Post('office-requests')
  @ApiOperation({ summary: '[clerk] Commune office: open the request form for the parent at the counter (notice reference, or mother ID + birth date + hospital)' })
  @ApiCreatedResponse({ type: BirthRequestDto })
  officeStart(@Body() dto: OfficeStartDto) {
    return this.requests.start({ requesterNid: dto.informantNid, channel: 'COMMUNE_OFFICE', noticeRef: dto.noticeRef, match: dto.match });
  }

  @Get('office-requests/:id')
  @ApiOperation({ summary: '[clerk] Commune office: the request with its full preview (MOH and GDI data pulled for this view)' })
  @ApiOkResponse({ type: BirthRequestDto })
  officeView(@Param('id') id: string) {
    return this.requests.officeView(id);
  }

  @Patch('office-requests/:id')
  @ApiOperation({ summary: '[clerk] Commune office: enter the child’s name the family gives (hospital and identity data are refused)' })
  @ApiOkResponse({ type: BirthRequestDto })
  officeUpdate(@Param('id') id: string, @Body() dto: BirthRequestFillDto) {
    return this.requests.officeUpdate(id, { ...dto });
  }

  @Post('office-requests/:id/submit')
  @HttpCode(200)
  @ApiOperation({ summary: '[clerk] Commune office: the informant confirms with a thumbprint on the printed form (method THUMBPRINT) → SUBMITTED' })
  @ApiOkResponse({ type: BirthRequestDto })
  officeSubmit(@Param('id') id: string, @Body() _dto: ThumbprintDto) {
    return this.requests.officeSubmit(id);
  }

  @Post('office-requests/:id/reconfirm')
  @HttpCode(200)
  @ApiOperation({ summary: '[clerk] Commune office: the informant re-confirms the clerk’s changes with a thumbprint → registered' })
  @ApiOkResponse({ type: BirthRequestDto })
  officeReconfirm(@Param('id') id: string, @Body() _dto: ThumbprintDto) {
    return this.requests.officeReconfirm(id);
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
  @ApiOperation({ summary: '[clerk] A registration with its validation issues, and the automatic checks of a submitted hospital request' })
  @ApiQuery({ name: 'checks', required: false, enum: ['true', 'false'], description: 'false: skip the automatic checks (they call MOH and GDI over CamDX); a screen that refreshes on every CamDX message asks for them only when the registration changed' })
  @ApiOkResponse({ type: ClerkRegistrationDto })
  get(@Param('id') id: string, @Query('checks') checks?: string) {
    return this.requests.clerkView(id, checks !== 'false');
  }

  @Post(':id/approve')
  @HttpCode(200)
  @ApiOperation({
    summary:
      '[clerk] Approve a submitted request: the automatic checks run again, then it is registered directly (KIDC, register entry, certificate, QR; MOH told). Clerk changes waiting for the parent → 409 AWAITING_RECONFIRMATION',
  })
  @ApiOkResponse({ type: ApproveResultDto })
  approve(@Param('id') id: string) {
    return this.requests.approve(id);
  }

  @Patch(':id')
  @ApiOperation({
    summary:
      '[clerk] Edit a draft or a submitted request. Validation runs first; any ERROR → 422 and nothing is saved. Hospital data → 422 FIELD_OWNED_BY_MOH; register-backed parents → 422 FIELD_OWNED_BY_GDI. A change to a submitted request → AWAITING_RECONFIRMATION (old → new)',
  })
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
  @ApiOperation({ summary: '[clerk] Paper certificate or declaration: validate, set AWAITING_PARENT and ask for confirmation in the citizen portal (event): a parent, or the person themself from 15 with an ID card. NEEDS_VERIFICATION → 409' })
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
  constructor(
    private readonly moi: MoiService,
    private readonly requests: BirthRequestService,
  ) {}

  @Get('id-register/:nid')
  @UseGuards(GatewayRequestGuard)
  @ApiSecurity('gateway-signature')
  @ApiOperation({
    summary:
      '[gateway only, GDI getParentIdentity, MoI as client] A parent from the national ID register (GDI, a department of MoI): names, date of birth, nationality, place of birth, residence',
  })
  @ApiOkResponse({ type: GdiIdentityDto })
  idRegister(@Param('nid') nid: string, @Req() req: GatewayRequest) {
    if (!req.gateway?.client.includes('/MOI/')) throw apiError(403, ErrorCode.ACCESS_DENIED, 'Only the civil registry (MoI) reads parents from the ID register here');
    return this.requests.idRegisterIdentity(nid);
  }

  @Get('confirmations')
  @UseGuards(GatewayRequestGuard)
  @ApiSecurity('gateway-signature')
  @ApiOperation({ summary: '[gateway only, citizen portal] Births waiting for this person’s confirmation (paper certificates and declarations), and the ones they confirmed' })
  @ApiQuery({ name: 'nid', example: '100000004' })
  @ApiOkResponse({ type: ConfirmationListDto })
  confirmations(@Query('nid') nid: string, @Req() req: GatewayRequest) {
    onlyPortal(req);
    if (!/^\d{9}$/.test(nid ?? '')) throw apiError(400, ErrorCode.VALIDATION_FAILED, 'nid must be a 9-digit ID number');
    return this.requests.confirmations(nid);
  }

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

const nidQuery = (nid: string | undefined) => {
  if (!/^\d{9}$/.test(nid ?? '')) throw apiError(400, ErrorCode.VALIDATION_FAILED, 'requesterNid must be a 9-digit ID number');
  return nid!;
};

/** Confirmed Flow 1, for the citizen portal (gateway only). The requester's ID number comes from the portal session. */
@ApiTags('moi-registry')
@Controller('moi/birth-requests')
@UseGuards(GatewayRequestGuard)
@ApiSecurity('gateway-signature')
export class BirthRequestsController {
  constructor(private readonly requests: BirthRequestService) {}

  @Post()
  @ApiOperation({
    summary:
      '[gateway only, citizen portal] startBirthRequest: with the notice reference (or mother ID + birth date + hospital). MoI pulls the notice from MOH; not named on it → 404 NO_BIRTH_NOTICE; over 30 days → 409 LATE_REGISTRATION. A DRAFT_UNSUBMITTED request in MOI DB, owned by the parent',
  })
  @ApiCreatedResponse({ type: BirthRequestDto })
  start(@Body() dto: StartBirthRequestDto, @Req() req: GatewayRequest) {
    onlyPortal(req);
    return this.requests.start({ requesterNid: dto.requesterNid, channel: 'PORTAL', noticeRef: dto.noticeRef, match: dto.match });
  }

  @Get()
  @ApiOperation({ summary: '[gateway only, citizen portal] listBirthRequests: the requests for children of this parent' })
  @ApiQuery({ name: 'requesterNid', example: '100000004' })
  @ApiOkResponse({ type: BirthRequestsDto })
  list(@Query('requesterNid') requesterNid: string, @Req() req: GatewayRequest) {
    onlyPortal(req);
    return this.requests.list(nidQuery(requesterNid));
  }

  @Get(':id')
  @ApiOperation({ summary: '[gateway only, citizen portal] getBirthRequest: the full preview; while unsubmitted, MOH and GDI data are pulled again for this view' })
  @ApiQuery({ name: 'requesterNid', example: '100000004' })
  @ApiOkResponse({ type: BirthRequestDto })
  view(@Param('id') id: string, @Query('requesterNid') requesterNid: string, @Req() req: GatewayRequest) {
    onlyPortal(req);
    return this.requests.view(id, nidQuery(requesterNid));
  }

  @Patch(':id')
  @ApiOperation({
    summary:
      '[gateway only, citizen portal] updateBirthRequest: the child’s name (and a missing father ID number). Hospital data → 422 FIELD_OWNED_BY_MOH; identity data → 422 FIELD_OWNED_BY_GDI; a name that breaks a rule → 422',
  })
  @ApiOkResponse({ type: BirthRequestDto })
  update(@Param('id') id: string, @Body() dto: UpdateBirthRequestDto, @Req() req: GatewayRequest) {
    onlyPortal(req);
    const { requesterNid, ...patch } = dto;
    return this.requests.update(id, requesterNid, patch);
  }

  @Post(':id/submit')
  @HttpCode(200)
  @ApiOperation({
    summary:
      '[gateway only, citizen portal] submitBirthRequest: confirm and submit with CamDigiKey (the informant’s confirmation). MoI stores the notice fields it used + version/hash, routes it to the residence commune, marks the notice claimed and tells MOH',
  })
  @ApiOkResponse({ type: BirthRequestDto })
  submit(@Param('id') id: string, @Body() dto: ConfirmBirthRequestDto, @Req() req: GatewayRequest) {
    onlyPortal(req);
    return this.requests.submit(id, dto.requesterNid, dto.confirmation);
  }

  @Post(':id/reconfirm')
  @HttpCode(200)
  @ApiOperation({ summary: '[gateway only, citizen portal] reconfirmBirthRequest: re-confirm the clerk’s changes once (old → new) with CamDigiKey → registered' })
  @ApiOkResponse({ type: BirthRequestDto })
  reconfirm(@Param('id') id: string, @Body() dto: ConfirmBirthRequestDto, @Req() req: GatewayRequest) {
    onlyPortal(req);
    return this.requests.reconfirm(id, dto.requesterNid, dto.confirmation);
  }
}

/** Birth signals from MOH, kept as "unclaimed notices" for the commune. */
@ApiTags('moi-registry')
@Controller('moi/birth-signals')
export class BirthSignalsController {
  constructor(private readonly requests: BirthRequestService) {}

  @Post()
  @UseGuards(GatewayRequestGuard)
  @ApiSecurity('gateway-signature')
  @ApiOperation({ summary: '[gateway only, MOH] sendBirthSignal: { noticeRef, residenceCommuneCode, birthDate } — no names, no ID numbers (any other field → 400)' })
  @ApiCreatedResponse({ type: SignalAckDto })
  receive(@Body() dto: BirthSignalInDto, @Req() req: GatewayRequest) {
    if (!req.gateway?.client.includes('/MOH/')) throw apiError(403, ErrorCode.ACCESS_DENIED, 'Only MOH sends birth signals');
    return this.requests.receiveSignal({ ...dto });
  }

  @Get()
  @ApiOperation({ summary: '[clerk] Unclaimed notices (oldest birth first): 20+ days → highlighted with “រំលឹក”; 30+ days → late registration' })
  @ApiQuery({ name: 'commune', required: false, example: '120101' })
  @ApiOkResponse({ type: [UnclaimedNoticeDto] })
  unclaimed(@Query('commune') commune?: string) {
    return this.requests.unclaimed(commune || undefined);
  }

  @Post(':ref/remind')
  @HttpCode(200)
  @ApiOperation({ summary: '[clerk] រំលឹក: MoI asks MOH (remindBirthNotice) to remind the mother: a portal notification, or “contact via the village chief”' })
  @ApiOkResponse({ type: ReminderDto })
  remind(@Param('ref') ref: string) {
    return this.requests.remind(ref);
  }
}

/** Consent requests and decisions: captured in the citizen portal, stored here (gateway only, the portal). */
@ApiTags('moi-registry')
@Controller('moi/consents')
@UseGuards(GatewayRequestGuard)
@ApiSecurity('gateway-signature')
export class ConsentStoreController {
  constructor(private readonly store: ConsentStoreService) {}

  @Post('requests')
  @ApiOperation({ summary: '[gateway only, citizen portal] storeConsentRequest: store a consent request (subject and guardians from the root record)' })
  @ApiCreatedResponse({ type: StoredConsentDto })
  create(@Body() dto: ConsentCreateDto, @Req() req: GatewayRequest) {
    onlyPortal(req);
    return this.store.create(dto);
  }

  @Get('requests')
  @ApiOperation({ summary: '[gateway only, citizen portal] listStoredConsents: for a person (?nid & ?rootRecordId: pending + decided) or a subject (?subject)' })
  @ApiQuery({ name: 'nid', required: false })
  @ApiQuery({ name: 'rootRecordId', required: false })
  @ApiQuery({ name: 'subject', required: false })
  @ApiOkResponse({ type: StoredConsentsForPersonDto, description: 'With ?subject: StoredConsentsDto' })
  list(@Req() req: GatewayRequest, @Query('nid') nid?: string, @Query('rootRecordId') rootRecordId?: string, @Query('subject') subject?: string) {
    onlyPortal(req);
    if (subject) return this.store.forSubject(subject);
    return this.store.forPerson(nid || null, rootRecordId || null);
  }

  @Get('requests/:id')
  @ApiOkResponse({ type: StoredConsentDto })
  get(@Param('id') id: string, @Req() req: GatewayRequest) {
    onlyPortal(req);
    return this.store.get(id);
  }

  @Post('requests/:id/decision')
  @HttpCode(200)
  @ApiOkResponse({ type: StoredConsentDto })
  decide(@Param('id') id: string, @Body() dto: ConsentDecisionDto, @Req() req: GatewayRequest) {
    onlyPortal(req);
    return this.store.decide(id, dto);
  }

  @Post('requests/:id/revoke')
  @HttpCode(200)
  @ApiOkResponse({ type: StoredConsentDto })
  revoke(@Param('id') id: string, @Body() dto: ConsentRevokeDto, @Req() req: GatewayRequest) {
    onlyPortal(req);
    return this.store.revoke(id, dto.revokedAt);
  }

  @Post('requests/:id/collect')
  @HttpCode(200)
  @ApiOkResponse({ type: CollectedTokenDto })
  collect(@Param('id') id: string, @Body() dto: ConsentCollectDto, @Req() req: GatewayRequest) {
    onlyPortal(req);
    return this.store.collect(id, dto.requesterMember);
  }
}


/**
 * Flow 5, for the citizen portal (gateway only): a correction asked for by whoever decides for the person. The portal
 * sends who asks (their ID number from the portal session) and in which role; MoI checks it against the record.
 */
@ApiTags('moi-registry')
@Controller('moi/correction-requests')
@UseGuards(GatewayRequestGuard)
@ApiSecurity('gateway-signature')
export class CorrectionRequestsController {
  constructor(private readonly corrections: CorrectionRequestService) {}

  @Post('preview')
  @HttpCode(200)
  @ApiOperation({
    summary:
      '[gateway only, citizen portal] previewCorrectionRequest: old → new with the commune’s own rules, nothing stored. Not a portal type → 422 NOT_IN_PORTAL; beyond a clerical fix → 422 COURT_ORDER_REQUIRED; not a parent on the record or the person → 403',
  })
  @ApiOkResponse({ type: CorrectionResultDto })
  preview(@Body() dto: CorrectionRequestInDto, @Req() req: GatewayRequest) {
    onlyPortal(req);
    return this.corrections.preview(dto);
  }

  @Post()
  @ApiOperation({ summary: '[gateway only, citizen portal] requestCorrection: the same checks, then kept for a commune clerk (one open request per record → 409 ALREADY_REQUESTED)' })
  @ApiCreatedResponse({ type: RecordCorrectionRequestDto })
  request(@Body() dto: CorrectionRequestInDto, @Req() req: GatewayRequest) {
    onlyPortal(req);
    return this.corrections.request(dto);
  }

  @Get()
  @ApiOperation({ summary: '[gateway only, citizen portal] listCorrectionRequests: the correctable details now and the requests of these records' })
  @ApiQuery({ name: 'kidcs', example: '1938472610,1938472611', description: 'Comma-separated KIDCs (the person’s own and their children’s)' })
  @ApiOkResponse({ type: RecordCorrectionRequestsDto })
  list(@Query('kidcs') kidcs: string | undefined, @Req() req: GatewayRequest) {
    onlyPortal(req);
    const list = (kidcs ?? '').split(',').map((k) => k.trim()).filter(Boolean);
    if (list.length > 20) throw apiError(400, ErrorCode.VALIDATION_FAILED, 'At most 20 records at a time');
    return this.corrections.list(list);
  }
}

class CorrectionRequestQuery {
  @ApiPropertyOptional({ description: 'Comma-separated statuses (default: the open ones)', example: 'PENDING,DOCUMENTS_REQUESTED' })
  @IsOptional()
  @IsString()
  status?: string;
}

/** Flow 5, for the commune clerk: the requests from the portal; the clerk always decides. */
@ApiTags('moi-registry')
@Controller('moi/clerk/correction-requests')
export class ClerkCorrectionRequestsController {
  constructor(private readonly corrections: CorrectionRequestService) {}

  @Get()
  @ApiOperation({ summary: '[clerk] Correction requests from the citizen portal: who asked, old → new, the family’s reason' })
  @ApiOkResponse({ type: ClerkCorrectionRequestsDto })
  list(@Query() q: CorrectionRequestQuery) {
    return this.corrections.clerkList(q.status);
  }

  @Post(':id/approve')
  @HttpCode(200)
  @ApiOperation({ summary: '[clerk] Apply it: an ordinary correction (new version, holders told by field name, an issued ID card flagged); the family is told' })
  @ApiOkResponse({ type: RecordCorrectionAppliedDto })
  approve(@Param('id') id: string, @Body() dto: ClerkCorrectionDecisionDto) {
    return this.corrections.approve(id, dto.clerk);
  }

  @Post(':id/ask-documents')
  @HttpCode(200)
  @ApiOperation({ summary: '[clerk] Ask the family to bring documents to the commune office (uploading them is a future plan); the family is told' })
  @ApiOkResponse({ type: RecordCorrectionRequestDto })
  askForDocuments(@Param('id') id: string, @Body() dto: ClerkCorrectionNoteDto) {
    return this.corrections.askForDocuments(id, dto.clerk, dto.note);
  }

  @Post(':id/refuse')
  @HttpCode(200)
  @ApiOperation({ summary: '[clerk] Refuse it, with the reason; the family is told' })
  @ApiOkResponse({ type: RecordCorrectionRequestDto })
  refuse(@Param('id') id: string, @Body() dto: ClerkCorrectionNoteDto) {
    return this.corrections.refuse(id, dto.clerk, dto.note);
  }
}
