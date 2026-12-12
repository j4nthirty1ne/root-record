import { Body, Controller, Get, Headers, HttpCode, Module, Param, Patch, Post, Query, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiCreatedResponse, ApiOkResponse, ApiOperation, ApiProperty, ApiPropertyOptional, ApiSecurity, ApiTags } from '@nestjs/swagger';
import { RECORD_PATHS } from '@rr/shared';
import { ArrayNotEmpty, IsArray, IsIn, IsJWT, IsNotEmpty, IsOptional, IsString } from 'class-validator';
import { BirthRequestDto, BirthRequestsDto, FamilyBookDto, FamilyBookOutcomeDto, MyIdCardDto } from '../common/api-docs';
import { GatewayEventDto } from '../common/event.dto';
import { GatewayRequest, GatewayRequestGuard } from '../common/gateway-request.guard';
import { IsKidc, KIDC_DESCRIPTION, KIDC_EXAMPLE } from '../common/is-kidc';
import { PortalPrisma, PortalService } from './portal.service';

class OpenSessionDto {
  @ApiProperty({ description: 'Identity assertion from Login with CamDigiKey (JWT signed by CamDigiKey, aud PORTAL, two minutes, single use)' })
  @IsJWT()
  assertion!: string;
}

class CreateConsentRequestDto {
  @ApiProperty({ example: 'SCHOOL_ENROLLMENT' }) @IsString() @IsNotEmpty() purpose!: string;
  @ApiProperty({
    enum: RECORD_PATHS,
    isArray: true,
    description: 'Record fields, or dotted paths into a parent such as father.lastNameKh',
    example: ['kidc', 'lastNameKh', 'firstNameKh', 'dob', 'mother.lastNameKh'],
  })
  @IsArray()
  @ArrayNotEmpty()
  @IsIn(RECORD_PATHS, { each: true })
  fields!: string[];
  @ApiProperty({ example: KIDC_EXAMPLE, description: KIDC_DESCRIPTION }) @IsKidc() subjectRootRecordId!: string;
}

class ListQuery {
  @ApiProperty({ example: KIDC_EXAMPLE }) @IsKidc() subject!: string;
}

class BirthRequestNamesInDto {
  @ApiPropertyOptional({ example: 'កែវ' }) @IsOptional() @IsString() @IsNotEmpty() lastNameKh?: string;
  @ApiPropertyOptional({ example: 'សុវណ្ណ' }) @IsOptional() @IsString() @IsNotEmpty() firstNameKh?: string;
  @ApiPropertyOptional({ example: 'KEO' }) @IsOptional() @IsString() @IsNotEmpty() lastNameEn?: string;
  @ApiPropertyOptional({ example: 'SOVANN' }) @IsOptional() @IsString() @IsNotEmpty() firstNameEn?: string;
}

// ── response shapes (for the typed frontend client) ─────────────────────────
class PortalUserDto {
  @ApiProperty({ description: 'The CamDigiKey user id' }) id!: string;
  @ApiProperty({ type: String, nullable: true }) nid!: string | null;
  @ApiProperty({ type: String, nullable: true }) rootRecordId!: string | null;
  @ApiProperty() nameKh!: string;
  @ApiProperty() nameLatin!: string;
  @ApiProperty() dateOfBirth!: string;
  @ApiProperty() age!: number;
  @ApiProperty({ enum: ['ADULT', 'YOUNG_PERSON'] }) kind!: string;
}

class PortalSessionDto {
  @ApiProperty({ description: 'Portal session (Bearer) — the portal’s own, not a CamDigiKey session' }) sessionToken!: string;
  @ApiProperty({ type: PortalUserDto }) user!: PortalUserDto;
}

class SignedOutDto {
  @ApiProperty() signedOut!: boolean;
}

class ConsentRequestDto {
  @ApiProperty() id!: string;
  @ApiProperty() requesterMember!: string;
  @ApiProperty() purpose!: string;
  @ApiProperty({ type: [String] }) fields!: string[];
  @ApiProperty() subjectRootRecordId!: string;
  @ApiProperty({ enum: ['PENDING', 'APPROVED', 'REJECTED', 'REVOKED'], description: 'REVOKED: approved, then withdrawn by the family' }) status!: string;
  @ApiProperty({ type: String, nullable: true }) approverRole!: string | null;
  @ApiProperty({ type: String, nullable: true, enum: ['GUARDIAN', 'SUBJECT'] }) approverRule!: string | null;
  @ApiProperty({ type: String, nullable: true }) decidedAt!: string | null;
  @ApiProperty() createdAt!: string;
}

class ConsentHistoryDto extends ConsentRequestDto {
  @ApiProperty({ type: String, nullable: true }) approverName!: string | null;
}

class SubjectDto {
  @ApiProperty() rootRecordId!: string;
  @ApiProperty({ type: String, nullable: true }) nameKh!: string | null;
  @ApiProperty({ type: String, nullable: true }) nameLatin!: string | null;
  @ApiProperty({ type: Number, nullable: true }) age!: number | null;
  @ApiProperty() isMe!: boolean;
}

class InboxConsentDto extends ConsentRequestDto {
  @ApiProperty({ type: SubjectDto }) subject!: SubjectDto;
  @ApiProperty() canApprove!: boolean;
  @ApiProperty({ description: 'An approved consent this user may withdraw (who approved it, or who decides for the person now)' }) canRevoke!: boolean;
  @ApiProperty({ type: String, nullable: true, enum: ['ONLY_SUBJECT', 'NOT_A_GUARDIAN'] }) blockedReason!: string | null;
  @ApiProperty() validForMinutes!: number;
}

class ChildSummaryDto {
  @ApiProperty({ description: 'Family + given name (Khmer)' }) nameKh!: string;
  @ApiProperty({ description: 'Family + given name (Latin)' }) nameEn!: string;
  @ApiProperty() gender!: string;
  @ApiProperty() dob!: string;
}

class InboxRegistrationDto {
  @ApiProperty() registrationId!: string;
  @ApiProperty({ enum: ['PENDING', 'CONFIRMED'] }) status!: string;
  @ApiProperty({ type: ChildSummaryDto }) child!: ChildSummaryDto;
  @ApiProperty({ type: String, nullable: true, description: 'Place of birth (the hospital name stays with MoH)' }) placeOfBirth!: string | null;
  @ApiProperty({ enum: ['PARENT', 'SUBJECT'], description: 'SUBJECT: the signed-in person confirms their own birth registration (15+)' })
  confirmerRole!: string;
  @ApiProperty({ type: String, nullable: true, description: 'KIDC once confirmed' }) kidc!: string | null;
  @ApiProperty() createdAt!: string;
}

class InboxDto {
  @ApiProperty({ type: [InboxConsentDto] }) consents!: InboxConsentDto[];
  @ApiProperty({ type: [InboxConsentDto], description: 'Decided requests (newest first): approved ones can be withdrawn' }) recentDecisions!: InboxConsentDto[];
  @ApiProperty({ type: [InboxRegistrationDto] }) registrations!: InboxRegistrationDto[];
}

class FamilyChildDto {
  @ApiProperty() kidc!: string;
  @ApiProperty() lastNameKh!: string;
  @ApiProperty() firstNameKh!: string;
  @ApiProperty() lastNameEn!: string;
  @ApiProperty() firstNameEn!: string;
  @ApiProperty() gender!: string;
  @ApiProperty() dob!: string;
  @ApiProperty({ type: String, nullable: true }) lunarDob!: string | null;
  @ApiProperty() relationship!: string;
  @ApiProperty() registeredAt!: string;
  @ApiProperty() qrToken!: string;
}

class SelfDto {
  @ApiProperty() rootRecordId!: string;
  @ApiProperty() nameKh!: string;
  @ApiProperty() nameLatin!: string;
  @ApiProperty() dateOfBirth!: string;
}

class FamilyDto {
  @ApiProperty({ type: SelfDto, nullable: true }) self!: SelfDto | null;
  @ApiProperty({ type: [FamilyChildDto] }) children!: FamilyChildDto[];
}

class ApproveResultDto {
  @ApiProperty() consentId!: string;
  @ApiProperty() expiresAt!: string;
  @ApiProperty() approverRole!: string;
  @ApiProperty() requesterMember!: string;
  @ApiProperty() purpose!: string;
  @ApiProperty({ type: [String] }) fields!: string[];
  @ApiProperty() subjectRootRecordId!: string;
}

class TokenDto {
  @ApiProperty() consentId!: string;
  @ApiProperty({ description: 'Consent JWT signed by the citizen portal (iss PORTAL)' }) consentToken!: string;
  @ApiProperty() expiresAt!: string;
}

class ConfirmedDto {
  @ApiProperty() registrationId!: string;
  @ApiProperty({ description: 'KIDC (prototype)' }) kidc!: string;
  @ApiProperty() qrToken!: string;
  @ApiProperty() registeredAt!: string;
  @ApiProperty({ type: FamilyBookOutcomeDto, nullable: true, description: 'The commune police added the child to the family book (or opened a task); null while FEATURE_FAMILY_BOOK is off' })
  familyBook!: FamilyBookOutcomeDto | null;
}

class MyFamilyBookDto {
  @ApiProperty({ type: FamilyBookDto, nullable: true }) book!: FamilyBookDto | null;
}

const memberOf = (req: GatewayRequest) => req.gateway?.client.split('/')[2] ?? 'UNKNOWN';

export const TAG_PORTAL = 'portal';
export const TAG_PORTAL_CONSENT = 'portal-consent';
const EXT = '[Root Record assumption] ';

@Controller('portal')
export class PortalController {
  constructor(private readonly portal: PortalService) {}

  @Post('sessions')
  @ApiTags(TAG_PORTAL)
  @ApiOperation({
    summary:
      EXT +
      'Sign in with CamDigiKey: exchange the identity assertion (from the login request poll, or POST /camdigikey/me/identity-assertion) for a portal session. Bad, expired or reused assertion → 401',
  })
  @ApiCreatedResponse({ type: PortalSessionDto })
  openSession(@Body() dto: OpenSessionDto) {
    return this.portal.openSession(dto.assertion);
  }

  @Get('me')
  @ApiTags(TAG_PORTAL)
  @ApiBearerAuth()
  @ApiOkResponse({ type: PortalUserDto })
  me(@Headers('authorization') auth?: string) {
    return this.portal.me(auth);
  }

  @Post('me/sign-out')
  @ApiTags(TAG_PORTAL)
  @HttpCode(200)
  @ApiBearerAuth()
  @ApiOkResponse({ type: SignedOutDto })
  signOut(@Headers('authorization') auth?: string) {
    return this.portal.signOut(auth);
  }

  @Get('me/inbox')
  @ApiTags(TAG_PORTAL)
  @ApiBearerAuth()
  @ApiOperation({ summary: EXT + 'Consent requests waiting for my decision (with who may approve), my decisions, and birth registrations to confirm' })
  @ApiOkResponse({ type: InboxDto })
  inbox(@Headers('authorization') auth?: string) {
    return this.portal.inbox(auth);
  }

  @Get('me/family')
  @ApiTags(TAG_PORTAL)
  @ApiBearerAuth()
  @ApiOperation({ summary: EXT + 'My children (from MOI via CamDX) or, for a young person, my own record id' })
  @ApiOkResponse({ type: FamilyDto })
  family(@Headers('authorization') auth?: string) {
    return this.portal.family(auth);
  }

  @Get('me/id-card')
  @ApiTags(TAG_PORTAL)
  @ApiBearerAuth()
  @ApiOperation({ summary: EXT + 'My national ID card, from the national ID register (MOI getIdCard via CamDX); null before a first card' })
  @ApiOkResponse({ type: MyIdCardDto })
  idCard(@Headers('authorization') auth?: string) {
    return this.portal.idCard(auth);
  }

  @Get('me/family-book')
  @ApiTags(TAG_PORTAL)
  @ApiBearerAuth()
  @ApiOperation({ summary: EXT + 'The family book I hold (head of family or spouse), from the commune police (family-book-get via CamDX); null if none' })
  @ApiOkResponse({ type: MyFamilyBookDto })
  familyBook(@Headers('authorization') auth?: string) {
    return this.portal.familyBook(auth);
  }

  @Post('me/birth-requests')
  @ApiTags(TAG_PORTAL)
  @HttpCode(200)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      EXT +
      'Ask for the birth certificate of my newborn. The portal sends my ID number (from my session) to MOI (requestBirthRegistration via CamDX); MOI pulls the hospital notice from MoH and creates the commune’s draft. No notice → 404 NO_BIRTH_NOTICE',
  })
  @ApiOkResponse({ type: BirthRequestsDto })
  requestBirthCertificate(@Headers('authorization') auth?: string) {
    return this.portal.requestBirthCertificate(auth);
  }

  @Get('me/birth-requests')
  @ApiTags(TAG_PORTAL)
  @ApiBearerAuth()
  @ApiOperation({ summary: EXT + 'My birth certificate requests and where they are (MOI listBirthRegistrationRequests via CamDX)' })
  @ApiOkResponse({ type: BirthRequestsDto })
  birthCertificateRequests(@Headers('authorization') auth?: string) {
    return this.portal.birthCertificateRequests(auth);
  }

  @Patch('me/birth-requests/:id')
  @ApiTags(TAG_PORTAL)
  @ApiBearerAuth()
  @ApiOperation({ summary: EXT + 'Fix the child’s names while the commune has not sent it yet (MOI updateBirthRegistrationRequest via CamDX). Any ERROR → 422, nothing saved' })
  @ApiOkResponse({ type: BirthRequestDto })
  updateBirthCertificateRequest(@Param('id') id: string, @Body() dto: BirthRequestNamesInDto, @Headers('authorization') auth?: string) {
    const { lastNameKh, firstNameKh, lastNameEn, firstNameEn } = dto;
    return this.portal.updateBirthCertificateRequest(id, { lastNameKh, firstNameKh, lastNameEn, firstNameEn }, auth);
  }

  @Post('me/registrations/:id/confirm')
  @ApiTags(TAG_PORTAL)
  @HttpCode(200)
  @ApiBearerAuth()
  @ApiOperation({ summary: EXT + 'A parent (or the person themself, 15+) confirms a birth registration → MOI issues the root record (confirmRegistration via CamDX)' })
  @ApiOkResponse({ type: ConfirmedDto })
  confirm(@Param('id') id: string, @Headers('authorization') auth?: string) {
    return this.portal.confirmRegistration(id, auth);
  }

  @Post('consent-requests')
  @ApiTags(TAG_PORTAL_CONSENT)
  @UseGuards(GatewayRequestGuard)
  @ApiSecurity('gateway-signature')
  @ApiOperation({ summary: EXT + '[gateway only] An institution asks for consent; the requester is the calling CamDX member. The family decides in the portal' })
  @ApiCreatedResponse({ type: ConsentRequestDto })
  create(@Body() dto: CreateConsentRequestDto, @Req() req: GatewayRequest) {
    return this.portal.createRequest(memberOf(req), dto);
  }

  @Get('consent-requests/:id')
  @ApiTags(TAG_PORTAL_CONSENT)
  @ApiOkResponse({ type: ConsentRequestDto })
  get(@Param('id') id: string) {
    return this.portal.getRequestPublic(id);
  }

  @Get('consent-requests/:id/token')
  @ApiTags(TAG_PORTAL_CONSENT)
  @UseGuards(GatewayRequestGuard)
  @ApiSecurity('gateway-signature')
  @ApiOperation({ summary: EXT + '[gateway only] Requester collects the approved consent token, signed by the portal (once)' })
  @ApiOkResponse({ type: TokenDto })
  token(@Param('id') id: string, @Req() req: GatewayRequest) {
    return this.portal.collectToken(id, memberOf(req));
  }

  @Post('consent-requests/:id/approve')
  @ApiTags(TAG_PORTAL_CONSENT)
  @HttpCode(200)
  @ApiBearerAuth()
  @ApiOperation({
    summary: EXT + 'Approve. Under 15 (or 15+ not yet signed in to the portal): a guardian on the birth record; 15+ with a portal account: only the subject. The token goes to the requester, not the browser',
  })
  @ApiOkResponse({ type: ApproveResultDto })
  approve(@Param('id') id: string, @Headers('authorization') auth?: string) {
    return this.portal.approve(id, auth);
  }

  @Post('consent-requests/:id/reject')
  @ApiTags(TAG_PORTAL_CONSENT)
  @HttpCode(200)
  @ApiBearerAuth()
  @ApiOkResponse({ type: ConsentRequestDto })
  reject(@Param('id') id: string, @Headers('authorization') auth?: string) {
    return this.portal.reject(id, auth);
  }

  @Post('consent-requests/:id/revoke')
  @ApiTags(TAG_PORTAL_CONSENT)
  @HttpCode(200)
  @ApiBearerAuth()
  @ApiOperation({ summary: EXT + 'Withdraw an approved consent. CamDX refuses its token from then on (consent.revoked), even before it expires; the requester is told' })
  @ApiOkResponse({ type: ConsentRequestDto })
  revoke(@Param('id') id: string, @Headers('authorization') auth?: string) {
    return this.portal.revoke(id, auth);
  }

  @Get('consents')
  @ApiTags(TAG_PORTAL_CONSENT)
  @ApiOperation({ summary: EXT + 'Family view: consent requests and decisions for a subject (no tokens)' })
  @ApiOkResponse({ type: [ConsentHistoryDto] })
  list(@Query() q: ListQuery) {
    return this.portal.list(q.subject);
  }

  @Post('events')
  @ApiTags(TAG_PORTAL)
  @HttpCode(200)
  @UseGuards(GatewayRequestGuard)
  @ApiOperation({ summary: EXT + '[gateway only] Event delivery (registration.awaiting_parent)' })
  onEvent(@Body() ev: GatewayEventDto) {
    return this.portal.onEvent(ev);
  }
}

@Module({ controllers: [PortalController], providers: [PortalPrisma, PortalService] })
export class PortalModule {}
