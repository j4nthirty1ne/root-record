import { Body, Controller, Get, Headers, HttpCode, Module, Param, Patch, Post, Query, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiCreatedResponse, ApiOkResponse, ApiOperation, ApiProperty, ApiPropertyOptional, ApiSecurity, ApiTags } from '@nestjs/swagger';
import { RECORD_PATHS } from '@rr/shared';
import { ArrayNotEmpty, IsArray, IsIn, IsNotEmpty, IsOptional, IsString, Matches } from 'class-validator';
import { BirthRequestDto, BirthRequestsDto, FamilyBookDto, FamilyBookOutcomeDto, NationalIdCardDto } from '../common/api-docs';
import { GatewayEventDto } from '../common/event.dto';
import { GatewayRequest, GatewayRequestGuard } from '../common/gateway-request.guard';
import { CamdigikeyPrisma, CamdigikeyService } from './camdigikey.service';
import { KycController, KycRequestDto, KycService } from './kyc';
import { LoginRequestController, LoginRequestService } from './login-request';
import { IsKidc, KIDC_DESCRIPTION, KIDC_EXAMPLE } from '../common/is-kidc';

class LoginDto {
  @ApiPropertyOptional({ description: 'National ID number (every CamDigiKey account is opened with an ID card)', example: '100000004' })
  @IsOptional()
  @Matches(/^\d{9}$/)
  nid?: string;
  @ApiPropertyOptional({ description: 'Demo login picker', example: 'U-100000004' }) @IsOptional() @IsString() userId?: string;
}

/** The details printed on the ID card, as the KYC API takes them. */
class RegisterDto extends KycRequestDto {}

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

// ── response shapes (for the typed frontend client) ─────────────────────────
class UserDto {
  @ApiProperty() id!: string;
  @ApiProperty({ type: String, nullable: true }) nid!: string | null;
  @ApiProperty({ type: String, nullable: true }) rootRecordId!: string | null;
  @ApiProperty() nameKh!: string;
  @ApiProperty() nameLatin!: string;
  @ApiProperty() dateOfBirth!: string;
  @ApiProperty() age!: number;
  @ApiProperty({ enum: ['ADULT', 'YOUNG_PERSON'] }) kind!: string;
}

class LoginResultDto {
  @ApiProperty() sessionToken!: string;
  @ApiProperty({ type: UserDto }) user!: UserDto;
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
  @ApiProperty({ type: [InboxConsentDto] }) recentDecisions!: InboxConsentDto[];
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

class MyIdCardDto {
  @ApiProperty({ type: NationalIdCardDto, nullable: true }) card!: NationalIdCardDto | null;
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
  @ApiProperty() consentToken!: string;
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

class BirthRequestNamesInDto {
  @ApiPropertyOptional({ example: 'កែវ' }) @IsOptional() @IsString() @IsNotEmpty() lastNameKh?: string;
  @ApiPropertyOptional({ example: 'សុវណ្ណ' }) @IsOptional() @IsString() @IsNotEmpty() firstNameKh?: string;
  @ApiPropertyOptional({ example: 'KEO' }) @IsOptional() @IsString() @IsNotEmpty() lastNameEn?: string;
  @ApiPropertyOptional({ example: 'SOVANN' }) @IsOptional() @IsString() @IsNotEmpty() firstNameEn?: string;
}

class MyFamilyBookDto {
  @ApiProperty({ type: FamilyBookDto, nullable: true }) book!: FamilyBookDto | null;
}

const memberOf = (req: GatewayRequest) => req.gateway?.client.split('/')[2] ?? 'UNKNOWN';

/** Tag names; buildOpenApi() describes both as Root Record extensions (not part of the real CamDigiKey API). */
export const TAG_APP = 'camdigikey-app';
export const TAG_CONSENT = 'camdigikey-consent';
const EXT = '[Root Record extension, not part of the real CamDigiKey API] ';

@Controller('camdigikey')
export class CamdigikeyController {
  constructor(private readonly cdk: CamdigikeyService) {}

  @Post('login')
  @ApiTags(TAG_APP)
  @HttpCode(200)
  @ApiOperation({ summary: EXT + 'Mock login → session token (no real authentication in this prototype)' })
  @ApiOkResponse({ type: LoginResultDto })
  login(@Body() dto: LoginDto) {
    return this.cdk.login(dto);
  }

  @Post('register')
  @ApiTags(TAG_APP)
  @ApiOperation({
    summary:
      EXT +
      'Open an account with a national ID card: the card details are checked against the ID card table (face match not modelled); a young person’s account is linked to their root record. Wrong details → 422 IDENTITY_NOT_VERIFIED (details.incorrectFields); card already registered → 409',
  })
  @ApiCreatedResponse({ type: LoginResultDto })
  register(@Body() dto: RegisterDto) {
    return this.cdk.register(dto);
  }

  @Get('demo-users')
  @ApiTags(TAG_APP)
  @ApiOperation({ summary: EXT + '[demo] Seeded accounts for the login picker' })
  @ApiOkResponse({ type: [UserDto] })
  demoUsers() {
    return this.cdk.demoUsers();
  }

  @Get('me')
  @ApiTags(TAG_APP)
  @ApiBearerAuth()
  @ApiOkResponse({ type: UserDto })
  me(@Headers('authorization') auth?: string) {
    return this.cdk.me(auth);
  }

  @Get('me/inbox')
  @ApiTags(TAG_APP)
  @ApiBearerAuth()
  @ApiOperation({ summary: EXT + 'Pending consent requests (with who may approve) and birth registrations to confirm' })
  @ApiOkResponse({ type: InboxDto })
  inbox(@Headers('authorization') auth?: string) {
    return this.cdk.inbox(auth);
  }

  @Get('me/family')
  @ApiTags(TAG_APP)
  @ApiBearerAuth()
  @ApiOperation({ summary: EXT + 'My children (from MOI via CamDX) or, for a young person, my own record id' })
  @ApiOkResponse({ type: FamilyDto })
  family(@Headers('authorization') auth?: string) {
    return this.cdk.family(auth);
  }

  @Get('me/id-card')
  @ApiTags(TAG_APP)
  @ApiBearerAuth()
  @ApiOperation({ summary: EXT + 'My national ID card, read from the national ID register (MOI getIdCard via CamDX); null before a first card' })
  @ApiOkResponse({ type: MyIdCardDto })
  idCard(@Headers('authorization') auth?: string) {
    return this.cdk.idCard(auth);
  }

  @Get('me/family-book')
  @ApiTags(TAG_APP)
  @ApiBearerAuth()
  @ApiOperation({ summary: EXT + 'The family book I hold (head of family or spouse), from the commune police (family-book-get via CamDX); null if none' })
  @ApiOkResponse({ type: MyFamilyBookDto })
  familyBook(@Headers('authorization') auth?: string) {
    return this.cdk.familyBook(auth);
  }

  @Post('me/birth-requests')
  @ApiTags(TAG_APP)
  @HttpCode(200)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      EXT +
      'Citizen portal: ask for the birth certificate of my newborn. CamDigiKey sends my ID number (from my session) to MOI (requestBirthRegistration via CamDX); MOI pulls the hospital notice from MoH and creates the commune’s draft. No notice → 404 NO_BIRTH_NOTICE',
  })
  @ApiOkResponse({ type: BirthRequestsDto })
  requestBirthCertificate(@Headers('authorization') auth?: string) {
    return this.cdk.requestBirthCertificate(auth);
  }

  @Get('me/birth-requests')
  @ApiTags(TAG_APP)
  @ApiBearerAuth()
  @ApiOperation({ summary: EXT + 'Citizen portal: my birth certificate requests and where they are (MOI listBirthRegistrationRequests via CamDX)' })
  @ApiOkResponse({ type: BirthRequestsDto })
  birthCertificateRequests(@Headers('authorization') auth?: string) {
    return this.cdk.birthCertificateRequests(auth);
  }

  @Patch('me/birth-requests/:id')
  @ApiTags(TAG_APP)
  @ApiBearerAuth()
  @ApiOperation({
    summary: EXT + 'Citizen portal: fix the child’s names while the commune has not sent it yet (MOI updateBirthRegistrationRequest via CamDX). Any ERROR → 422, nothing saved',
  })
  @ApiOkResponse({ type: BirthRequestDto })
  updateBirthCertificateRequest(@Param('id') id: string, @Body() dto: BirthRequestNamesInDto, @Headers('authorization') auth?: string) {
    const { lastNameKh, firstNameKh, lastNameEn, firstNameEn } = dto;
    return this.cdk.updateBirthCertificateRequest(id, { lastNameKh, firstNameKh, lastNameEn, firstNameEn }, auth);
  }

  @Post('me/registrations/:id/confirm')
  @ApiTags(TAG_APP)
  @HttpCode(200)
  @ApiBearerAuth()
  @ApiOperation({ summary: EXT + 'Parent confirms a birth registration → MOI issues the root record (via CamDX)' })
  @ApiOkResponse({ type: ConfirmedDto })
  confirm(@Param('id') id: string, @Headers('authorization') auth?: string) {
    return this.cdk.confirmRegistration(id, auth);
  }

  @Post('consent-requests')
  @ApiTags(TAG_CONSENT)
  @UseGuards(GatewayRequestGuard)
  @ApiSecurity('gateway-signature')
  @ApiOperation({ summary: EXT + '[gateway only] An institution asks for consent; the requester is the calling CamDX member' })
  @ApiCreatedResponse({ type: ConsentRequestDto })
  create(@Body() dto: CreateConsentRequestDto, @Req() req: GatewayRequest) {
    return this.cdk.createRequest(memberOf(req), dto);
  }

  @Get('consent-requests/:id')
  @ApiTags(TAG_CONSENT)
  @ApiOkResponse({ type: ConsentRequestDto })
  get(@Param('id') id: string) {
    return this.cdk.getRequestPublic(id);
  }

  @Get('consent-requests/:id/token')
  @ApiTags(TAG_CONSENT)
  @UseGuards(GatewayRequestGuard)
  @ApiSecurity('gateway-signature')
  @ApiOperation({ summary: EXT + '[gateway only] Requester collects the approved consent token (once)' })
  @ApiOkResponse({ type: TokenDto })
  token(@Param('id') id: string, @Req() req: GatewayRequest) {
    return this.cdk.collectToken(id, memberOf(req));
  }

  @Post('consent-requests/:id/approve')
  @ApiTags(TAG_CONSENT)
  @HttpCode(200)
  @ApiBearerAuth()
  @ApiOperation({ summary: EXT + 'Approve. Under 15: a guardian on the birth record; 15+: only the subject. Token goes to the requester, not the phone' })
  @ApiOkResponse({ type: ApproveResultDto })
  approve(@Param('id') id: string, @Headers('authorization') auth?: string) {
    return this.cdk.approve(id, auth);
  }

  @Post('consent-requests/:id/reject')
  @ApiTags(TAG_CONSENT)
  @HttpCode(200)
  @ApiBearerAuth()
  @ApiOkResponse({ type: ConsentRequestDto })
  reject(@Param('id') id: string, @Headers('authorization') auth?: string) {
    return this.cdk.reject(id, auth);
  }

  @Post('consent-requests/:id/revoke')
  @ApiTags(TAG_CONSENT)
  @HttpCode(200)
  @ApiBearerAuth()
  @ApiOperation({
    summary: EXT + 'Withdraw an approved consent. CamDX refuses its token from then on (consent.revoked), even before it expires; the requester is told',
  })
  @ApiOkResponse({ type: ConsentRequestDto })
  revoke(@Param('id') id: string, @Headers('authorization') auth?: string) {
    return this.cdk.revoke(id, auth);
  }

  @Get('consents')
  @ApiTags(TAG_CONSENT)
  @ApiOperation({ summary: EXT + 'Family view: consent requests and decisions for a subject (no tokens)' })
  @ApiOkResponse({ type: [ConsentHistoryDto] })
  list(@Query() q: ListQuery) {
    return this.cdk.list(q.subject);
  }

  @Post('events')
  @ApiTags(TAG_APP)
  @HttpCode(200)
  @UseGuards(GatewayRequestGuard)
  @ApiOperation({ summary: EXT + '[gateway only] Event delivery (registration.awaiting_parent, national_id.issued)' })
  onEvent(@Body() ev: GatewayEventDto) {
    return this.cdk.onEvent(ev);
  }
}

@Module({ controllers: [CamdigikeyController, KycController, LoginRequestController], providers: [CamdigikeyPrisma, CamdigikeyService, KycService, LoginRequestService] })
export class CamdigikeyModule {}
