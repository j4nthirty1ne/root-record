import { Body, Controller, Get, Headers, HttpCode, Module, Param, Post, Query, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiCreatedResponse, ApiOkResponse, ApiOperation, ApiProperty, ApiPropertyOptional, ApiSecurity, ApiTags } from '@nestjs/swagger';
import { ALL_RECORD_FIELDS, RecordField } from '@rr/shared';
import { ArrayNotEmpty, IsArray, IsIn, IsNotEmpty, IsOptional, IsString, Matches } from 'class-validator';
import { GatewayEventDto } from '../common/event.dto';
import { GatewayRequest, GatewayRequestGuard } from '../common/gateway-request.guard';
import { CamdigikeyPrisma, CamdigikeyService } from './camdigikey.service';

class LoginDto {
  @ApiPropertyOptional({ example: '100000004' }) @IsOptional() @Matches(/^\d{9}$/) nid?: string;
  @ApiPropertyOptional({ description: 'For a 15+ young person without an NID', example: 'KH-171001-2011-000001' })
  @IsOptional()
  @IsString()
  rootRecordId?: string;
  @ApiPropertyOptional({ description: 'Demo login picker', example: 'U-100000004' }) @IsOptional() @IsString() userId?: string;
}

class CreateConsentRequestDto {
  @ApiProperty({ example: 'SCHOOL_ENROLLMENT' }) @IsString() @IsNotEmpty() purpose!: string;
  @ApiProperty({ enum: ALL_RECORD_FIELDS, isArray: true })
  @IsArray()
  @ArrayNotEmpty()
  @IsIn(ALL_RECORD_FIELDS, { each: true })
  fields!: RecordField[];
  @ApiProperty({ example: 'KH-120101-2020-000001' }) @Matches(/^KH-\d{6}-\d{4}-\d{6}$/) subjectRootRecordId!: string;
}

class ListQuery {
  @ApiProperty({ example: 'KH-120101-2020-000001' }) @IsString() subject!: string;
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
  @ApiProperty({ enum: ['PENDING', 'APPROVED', 'REJECTED'] }) status!: string;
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
  @ApiProperty({ type: String, nullable: true, enum: ['ONLY_SUBJECT', 'NOT_A_GUARDIAN'] }) blockedReason!: string | null;
  @ApiProperty() validForMinutes!: number;
}

class ChildSummaryDto {
  @ApiProperty() nameKh!: string;
  @ApiProperty() nameLatin!: string;
  @ApiProperty() sex!: string;
  @ApiProperty() dateOfBirth!: string;
}

class InboxRegistrationDto {
  @ApiProperty() registrationId!: string;
  @ApiProperty({ enum: ['PENDING', 'CONFIRMED'] }) status!: string;
  @ApiProperty({ type: ChildSummaryDto }) child!: ChildSummaryDto;
  @ApiProperty({ type: String, nullable: true }) hospitalName!: string | null;
  @ApiProperty({ type: String, nullable: true }) rootRecordId!: string | null;
  @ApiProperty() createdAt!: string;
}

class InboxDto {
  @ApiProperty({ type: [InboxConsentDto] }) consents!: InboxConsentDto[];
  @ApiProperty({ type: [InboxConsentDto] }) recentDecisions!: InboxConsentDto[];
  @ApiProperty({ type: [InboxRegistrationDto] }) registrations!: InboxRegistrationDto[];
}

class FamilyChildDto {
  @ApiProperty() rootRecordId!: string;
  @ApiProperty() nameKh!: string;
  @ApiProperty() nameLatin!: string;
  @ApiProperty() sex!: string;
  @ApiProperty() dateOfBirth!: string;
  @ApiProperty() lunarDateOfBirth!: string;
  @ApiProperty() relationship!: string;
  @ApiProperty() issuedAt!: string;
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
  @ApiProperty() consentToken!: string;
  @ApiProperty() expiresAt!: string;
}

class ConfirmedDto {
  @ApiProperty() registrationId!: string;
  @ApiProperty() rootRecordId!: string;
  @ApiProperty() qrToken!: string;
  @ApiProperty() issuedAt!: string;
}

const memberOf = (req: GatewayRequest) => req.gateway?.client.split('/')[2] ?? 'UNKNOWN';

@ApiTags('camdigikey')
@Controller('camdigikey')
export class CamdigikeyController {
  constructor(private readonly cdk: CamdigikeyService) {}

  @Post('login')
  @HttpCode(200)
  @ApiOperation({ summary: 'Mock login → session token (no real authentication in this prototype)' })
  @ApiOkResponse({ type: LoginResultDto })
  login(@Body() dto: LoginDto) {
    return this.cdk.login(dto);
  }

  @Get('demo-users')
  @ApiOperation({ summary: '[demo] Seeded accounts for the login picker' })
  @ApiOkResponse({ type: [UserDto] })
  demoUsers() {
    return this.cdk.demoUsers();
  }

  @Get('me')
  @ApiBearerAuth()
  @ApiOkResponse({ type: UserDto })
  me(@Headers('authorization') auth?: string) {
    return this.cdk.me(auth);
  }

  @Get('me/inbox')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Pending consent requests (with who may approve) and birth registrations to confirm' })
  @ApiOkResponse({ type: InboxDto })
  inbox(@Headers('authorization') auth?: string) {
    return this.cdk.inbox(auth);
  }

  @Get('me/family')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'My children (from MOI via CamDX) or, for a young person, my own record id' })
  @ApiOkResponse({ type: FamilyDto })
  family(@Headers('authorization') auth?: string) {
    return this.cdk.family(auth);
  }

  @Post('me/registrations/:id/confirm')
  @HttpCode(200)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Parent confirms a birth registration → MOI issues the root record (via CamDX)' })
  @ApiOkResponse({ type: ConfirmedDto })
  confirm(@Param('id') id: string, @Headers('authorization') auth?: string) {
    return this.cdk.confirmRegistration(id, auth);
  }

  @Post('consent-requests')
  @UseGuards(GatewayRequestGuard)
  @ApiSecurity('gateway-signature')
  @ApiOperation({ summary: '[gateway only] An institution asks for consent; the requester is the calling CamDX member' })
  @ApiCreatedResponse({ type: ConsentRequestDto })
  create(@Body() dto: CreateConsentRequestDto, @Req() req: GatewayRequest) {
    return this.cdk.createRequest(memberOf(req), dto);
  }

  @Get('consent-requests/:id')
  @ApiOkResponse({ type: ConsentRequestDto })
  get(@Param('id') id: string) {
    return this.cdk.getRequestPublic(id);
  }

  @Get('consent-requests/:id/token')
  @UseGuards(GatewayRequestGuard)
  @ApiSecurity('gateway-signature')
  @ApiOperation({ summary: '[gateway only] Requester collects the approved consent token (once)' })
  @ApiOkResponse({ type: TokenDto })
  token(@Param('id') id: string, @Req() req: GatewayRequest) {
    return this.cdk.collectToken(id, memberOf(req));
  }

  @Post('consent-requests/:id/approve')
  @HttpCode(200)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Approve. Under 15: a guardian on the birth record; 15+: only the subject. Token goes to the requester, not the phone' })
  @ApiOkResponse({ type: ApproveResultDto })
  approve(@Param('id') id: string, @Headers('authorization') auth?: string) {
    return this.cdk.approve(id, auth);
  }

  @Post('consent-requests/:id/reject')
  @HttpCode(200)
  @ApiBearerAuth()
  @ApiOkResponse({ type: ConsentRequestDto })
  reject(@Param('id') id: string, @Headers('authorization') auth?: string) {
    return this.cdk.reject(id, auth);
  }

  @Get('consents')
  @ApiOperation({ summary: 'Family view: consent requests and decisions for a subject (no tokens)' })
  @ApiOkResponse({ type: [ConsentHistoryDto] })
  list(@Query() q: ListQuery) {
    return this.cdk.list(q.subject);
  }

  @Post('events')
  @HttpCode(200)
  @UseGuards(GatewayRequestGuard)
  @ApiOperation({ summary: '[gateway only] Event delivery (registration.awaiting_parent)' })
  onEvent(@Body() ev: GatewayEventDto) {
    return this.cdk.onEvent(ev);
  }
}

@Module({ controllers: [CamdigikeyController], providers: [CamdigikeyPrisma, CamdigikeyService] })
export class CamdigikeyModule {}
