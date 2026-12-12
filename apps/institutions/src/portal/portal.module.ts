import { Body, Controller, Get, Headers, HttpCode, Module, Param, Patch, Post, Query, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiCreatedResponse, ApiOkResponse, ApiOperation, ApiProperty, ApiPropertyOptional, ApiSecurity, ApiTags } from '@nestjs/swagger';
import { CORRECTION_REQUEST_STATUS, ErrorCode, MOH_NOTICE_FIELDS, NOTIFICATION_KINDS, PORTAL_CORRECTION_TYPES, RECORD_PATHS } from '@rr/shared';
import { Type } from 'class-transformer';
import { apiError } from '../common/api-error';
import { BirthRequestFillDto } from '../common/birth-request.dto';
import { ArrayMaxSize, ArrayNotEmpty, IsArray, IsIn, IsInt, IsJWT, IsNotEmpty, IsObject, IsOptional, IsString, Matches, Max, MaxLength, Min, ValidateNested } from 'class-validator';
import { BirthRequestDto, BirthRequestsDto, FamilyBookDto, FamilyBookOutcomeDto, MyIdCardDto, NationalIdCardDto, NoticeCorrectionViewDto, OBJ, PlaceDto } from '../common/api-docs';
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

class NoticeMatchInDto {
  @ApiProperty({ example: '100000001', description: 'The mother’s ID number' }) @Matches(/^\d{9}$/) motherNid!: string;
  @ApiProperty({ example: '2026-12-10' }) @Matches(/^\d{4}-\d{2}-\d{2}$/) birthDate!: string;
  @ApiProperty({ example: 'H-PP-001' }) @IsString() @IsNotEmpty() hospitalId!: string;
}

class StartRequestInDto {
  @ApiPropertyOptional({ example: 'BN-1A2B3C4D', description: 'The reference on the slip the hospital gave the mother' }) @IsOptional() @IsString() @IsNotEmpty() noticeRef?: string;
  @ApiPropertyOptional({ type: NoticeMatchInDto, description: 'No slip: the mother’s ID number + birth date + hospital' })
  @IsOptional()
  @ValidateNested()
  @Type(() => NoticeMatchInDto)
  match?: NoticeMatchInDto;
}

class CamDigiKeyConfirmInDto {
  @ApiProperty({ description: 'A fresh CamDigiKey identity assertion for the signed-in person (two minutes, single use): the informant’s confirmation' })
  @IsJWT()
  assertion!: string;
}

class ReportMistakeInDto {
  @ApiProperty({ enum: MOH_NOTICE_FIELDS }) @IsIn([...MOH_NOTICE_FIELDS]) field!: string;
  @ApiProperty({ example: 'The baby was born at 13:15, not 03:15' }) @IsString() @IsNotEmpty() @MaxLength(300) note!: string;
}

class NotifyInDto {
  @ApiPropertyOptional({ type: [String], description: 'ID numbers (MOH, MOI)' }) @IsOptional() @IsArray() @Matches(/^\d{9}$/, { each: true }) nids?: string[];
  @ApiPropertyOptional({ type: [String], description: "The children concerned (KIDC): their parents are notified, as on the birth record at MoI (MoEYS: it never learns the parents' ID numbers)" })
  @IsOptional()
  @IsArray()
  @IsKidc({ each: true })
  subjects?: string[];
  @ApiProperty({ enum: NOTIFICATION_KINDS }) @IsString() kind!: string;
  @ApiProperty({ example: '/portal?notice=BN-1A2B3C4D', description: 'A portal page with at most one reference: never personal data' }) @IsString() link!: string;
}

// ── Flow 2: enrolling at school from the school's QR form ──
class PortalSchoolDto {
  @ApiProperty() id!: string;
  @ApiProperty() name!: string;
  @ApiProperty() nameKh!: string;
  @ApiProperty() level!: string;
  @ApiProperty() communeCode!: string;
}

class PortalSchoolFormDto {
  @ApiProperty({ example: 'EF-S-PP-001-2026' }) id!: string;
  @ApiProperty({ type: PortalSchoolDto }) school!: PortalSchoolDto;
  @ApiProperty({ example: '2026-2027' }) schoolYear!: string;
  @ApiProperty({ type: [Number] }) grades!: number[];
  @ApiProperty({ type: [String], description: 'Birth-record fields the school asks for' }) fields!: string[];
  @ApiProperty({ type: [String], description: 'What the parent types, e.g. contactPhone' }) extraFields!: string[];
  @ApiProperty({ enum: ['OPEN', 'CLOSED'] }) status!: string;
}

class PortalParentNamesDto {
  @ApiProperty() lastNameKh!: string;
  @ApiProperty() firstNameKh!: string;
  @ApiProperty() lastNameEn!: string;
  @ApiProperty() firstNameEn!: string;
}

class PortalEnrolmentEligibilityDto {
  @ApiProperty() selectable!: boolean;
  @ApiProperty({ type: String, nullable: true, enum: ['ALREADY_APPLIED', 'SUBJECT_MUST_APPROVE'] }) reason!: string | null;
  @ApiProperty({ type: String, nullable: true, enum: ['YOUNGER_THAN_USUAL'] }) warning!: string | null;
  @ApiProperty() suggestedGrade!: number;
}

class PortalEnrolmentChildDto extends PortalParentNamesDto {
  @ApiProperty({ example: KIDC_EXAMPLE }) kidc!: string;
  @ApiProperty() gender!: string;
  @ApiProperty() dob!: string;
  @ApiProperty() age!: number;
  @ApiProperty({ type: PortalParentNamesDto, nullable: true }) mother!: PortalParentNamesDto | null;
  @ApiProperty({ type: PortalParentNamesDto, nullable: true }) father!: PortalParentNamesDto | null;
  @ApiProperty({ type: String, nullable: true, description: 'An application or a place at this school already' }) existing!: string | null;
  @ApiProperty({ type: PortalEnrolmentEligibilityDto }) eligibility!: PortalEnrolmentEligibilityDto;
}

class PortalEnrolmentDto {
  @ApiProperty({ type: PortalSchoolFormDto }) form!: PortalSchoolFormDto;
  @ApiProperty({ type: [PortalEnrolmentChildDto], description: 'Your children, from MoI (pulled for this view, never stored)' }) children!: PortalEnrolmentChildDto[];
}

class ApplyChildInDto {
  @ApiProperty({ example: KIDC_EXAMPLE, description: KIDC_DESCRIPTION }) @IsKidc() kidc!: string;
  @ApiProperty({ example: 1 }) @IsInt() @Min(1) @Max(12) grade!: number;
}

class ApplyToSchoolInDto {
  @ApiProperty({ type: [ApplyChildInDto] })
  @IsArray()
  @ArrayNotEmpty()
  @ArrayMaxSize(10)
  @ValidateNested({ each: true })
  @Type(() => ApplyChildInDto)
  children!: ApplyChildInDto[];
  @ApiPropertyOptional({ example: '012345678', description: 'Goes straight to the school; the portal does not keep it' })
  @IsOptional()
  @Matches(/^0\d{8,9}$/)
  contactPhone?: string;
}

class PortalSchoolApplicationDto {
  @ApiProperty() id!: string;
  @ApiProperty() formId!: string;
  @ApiProperty({ type: PortalSchoolDto }) school!: PortalSchoolDto;
  @ApiProperty() schoolYear!: string;
  @ApiProperty() rootRecordId!: string;
  @ApiProperty() grade!: number;
  @ApiProperty({ enum: ['SENT', 'RECEIVED', 'ACCEPTED', 'REFUSED', 'FAILED', 'WITHDRAWN'] }) status!: string;
  @ApiProperty({ type: String, nullable: true }) className!: string | null;
  @ApiProperty({ type: String, nullable: true }) refusedReason!: string | null;
  @ApiProperty() createdAt!: string;
  @ApiProperty({ type: String, nullable: true }) decidedAt!: string | null;
  @ApiProperty({ type: PortalParentNamesDto, nullable: true, description: "The child's names (from MoI)" }) child!: PortalParentNamesDto | null;
}

class PortalSchoolApplicationsDto {
  @ApiProperty({ type: [PortalSchoolApplicationDto] }) applications!: PortalSchoolApplicationDto[];
}

// ── Flow 3: first national ID card ──
class PortalIdOfficeDto {
  @ApiProperty() id!: string;
  @ApiProperty() name!: string;
  @ApiProperty() nameKh!: string;
  @ApiProperty() provinceCode!: string;
}

class PortalIdFormDto {
  @ApiProperty({ type: [PortalIdOfficeDto] }) offices!: PortalIdOfficeDto[];
  @ApiProperty({ type: [String] }) fields!: string[];
  @ApiProperty() minAge!: number;
}

class PortalIdEligibilityDto {
  @ApiProperty() selectable!: boolean;
  @ApiProperty({ type: String, nullable: true, enum: ['TOO_YOUNG', 'ALREADY_APPLIED', 'HAS_CARD', 'SUBJECT_MUST_APPROVE'] }) reason!: string | null;
}

class PortalIdChildDto extends PortalParentNamesDto {
  @ApiProperty() kidc!: string;
  @ApiProperty() gender!: string;
  @ApiProperty() dob!: string;
  @ApiProperty() age!: number;
  @ApiProperty({ type: PortalParentNamesDto, nullable: true }) mother!: PortalParentNamesDto | null;
  @ApiProperty({ type: PortalParentNamesDto, nullable: true }) father!: PortalParentNamesDto | null;
  @ApiProperty({ type: PortalIdEligibilityDto }) eligibility!: PortalIdEligibilityDto;
}

class PortalIdApplicationDto {
  @ApiProperty() id!: string;
  @ApiProperty() rootRecordId!: string;
  @ApiProperty({ type: PortalIdOfficeDto, nullable: true }) office!: PortalIdOfficeDto | null;
  @ApiProperty({ enum: ['OFFICE', 'PORTAL'] }) origin!: string;
  @ApiProperty({ enum: ['SENT', 'READY_FOR_COUNTER', 'ISSUED', 'FAILED', 'WITHDRAWN'] }) status!: string;
  @ApiProperty({ type: String, nullable: true }) nid!: string | null;
  @ApiProperty({ type: String, nullable: true }) issuedAt!: string | null;
  @ApiProperty() createdAt!: string;
  @ApiProperty({ type: PortalParentNamesDto, nullable: true, description: "The child's names (from MoI)" }) child!: PortalParentNamesDto | null;
}

class PortalIdCardsDto {
  @ApiProperty({ type: PortalIdFormDto }) form!: PortalIdFormDto;
  @ApiProperty({ type: [PortalIdChildDto], description: 'Your children, from MoI (pulled for this view, never stored)' }) children!: PortalIdChildDto[];
  @ApiProperty({ type: [PortalIdApplicationDto] }) applications!: PortalIdApplicationDto[];
}

class ApplyForIdCardInDto {
  @ApiProperty({ example: '1582736499', description: KIDC_DESCRIPTION }) @IsKidc() kidc!: string;
  @ApiProperty({ example: 'GDI-PP-CKM' }) @IsString() @IsNotEmpty() officeId!: string;
  @ApiProperty({ example: '12010103', description: 'The current address (village code); the ID office checks it at the counter' }) @Matches(/^\d{8}$/) residenceVillageCode!: string;
}

// ── Flow 4: passport ──
class PortalPassportOfficeDto {
  @ApiProperty() id!: string;
  @ApiProperty() name!: string;
  @ApiProperty() nameKh!: string;
}

class PortalPassportFormDto {
  @ApiProperty({ type: [PortalPassportOfficeDto] }) offices!: PortalPassportOfficeDto[];
  @ApiProperty({ type: [String] }) fields!: string[];
  @ApiProperty() minAge!: number;
}

class PortalPassportMeDto {
  @ApiProperty({ type: String, nullable: true, description: 'Verified by CamDigiKey at sign-in' }) nid!: string | null;
  @ApiProperty({ type: String, nullable: true }) rootRecordId!: string | null;
  @ApiProperty() age!: number;
  @ApiProperty({ type: NationalIdCardDto, nullable: true, description: 'The person’s own ID card, from the register at MoI' }) card!: NationalIdCardDto | null;
}

class PortalPassportEligibilityDto {
  @ApiProperty() selectable!: boolean;
  @ApiProperty({ type: String, nullable: true, enum: ['TOO_YOUNG', 'NO_BIRTH_RECORD', 'ALREADY_APPLIED', 'HAS_PASSPORT'] }) reason!: string | null;
}

class PortalPassportApplicationDto {
  @ApiProperty() id!: string;
  @ApiProperty() rootRecordId!: string;
  @ApiProperty({ type: PortalPassportOfficeDto, nullable: true }) office!: PortalPassportOfficeDto | null;
  @ApiProperty({ enum: ['OFFICE', 'PORTAL'] }) origin!: string;
  @ApiProperty({ enum: ['SENT', 'READY_FOR_COUNTER', 'ISSUED', 'FAILED', 'WITHDRAWN'] }) status!: string;
  @ApiProperty({ type: String, nullable: true }) passportNumber!: string | null;
  @ApiProperty({ type: String, nullable: true }) issuedAt!: string | null;
  @ApiProperty({ type: String, nullable: true }) expiresAt!: string | null;
  @ApiProperty({ type: [String], description: 'Printed fields a later birth-record correction changed (replacement needed)' }) outdatedFields!: string[];
  @ApiProperty() createdAt!: string;
}

class PortalPassportDto {
  @ApiProperty({ type: PortalPassportFormDto }) form!: PortalPassportFormDto;
  @ApiProperty({ type: PortalPassportMeDto }) me!: PortalPassportMeDto;
  @ApiProperty({ type: PortalPassportEligibilityDto }) eligibility!: PortalPassportEligibilityDto;
  @ApiProperty({ type: [PortalPassportApplicationDto] }) applications!: PortalPassportApplicationDto[];
}

class ApplyForPassportInDto {
  @ApiProperty({ example: 'PP-PNH' }) @IsString() @IsNotEmpty() officeId!: string;
}

// ── Flow 5: a correction requested in the portal ──
class PortalCorrectableDto {
  @ApiProperty() lastNameKh!: string;
  @ApiProperty() firstNameKh!: string;
  @ApiProperty() lastNameEn!: string;
  @ApiProperty() firstNameEn!: string;
  @ApiProperty() dob!: string;
  @ApiProperty({ description: 'Village code of the place of birth' }) placeOfBirthCode!: string;
  @ApiProperty({ type: PlaceDto }) placeOfBirth!: PlaceDto;
}

class PortalCorrectionEligibilityDto {
  @ApiProperty() selectable!: boolean;
  @ApiProperty({ type: String, nullable: true, enum: ['SUBJECT_MUST_APPROVE', 'NOT_A_GUARDIAN', 'ALREADY_REQUESTED'] }) reason!: string | null;
}

class PortalCorrectionPersonDto {
  @ApiProperty({ example: KIDC_EXAMPLE }) kidc!: string;
  @ApiProperty({ description: 'The signed-in person’s own record' }) self!: boolean;
  @ApiProperty() age!: number;
  @ApiProperty() version!: number;
  @ApiProperty({ type: PortalCorrectableDto, description: 'The details a family may ask to correct, as on the record now (from MoI)' }) current!: PortalCorrectableDto;
  @ApiProperty({ type: String, nullable: true, enum: ['GUARDIAN', 'SUBJECT'], description: 'How this person decides for the record (null: they do not)' }) role!: string | null;
  @ApiProperty({ type: PortalCorrectionEligibilityDto }) eligibility!: PortalCorrectionEligibilityDto;
}

class PortalCorrectionRequestDto {
  @ApiProperty() id!: string;
  @ApiProperty() rootRecordId!: string;
  @ApiProperty() correctionType!: string;
  @ApiProperty(OBJ) changes!: Record<string, unknown>;
  @ApiProperty() reason!: string;
  @ApiProperty({ enum: ['GUARDIAN', 'SUBJECT'] }) requesterRole!: string;
  @ApiProperty() baseVersion!: number;
  @ApiProperty({ type: [String] }) changedFields!: string[];
  @ApiProperty(OBJ) before!: Record<string, unknown>;
  @ApiProperty(OBJ) after!: Record<string, unknown>;
  @ApiProperty({ enum: Object.values(CORRECTION_REQUEST_STATUS) }) status!: string;
  @ApiProperty({ type: String, nullable: true, description: 'The commune clerk’s note: which documents to bring, or why it was refused' }) clerkNote!: string | null;
  @ApiProperty({ type: String, nullable: true }) decidedAt!: string | null;
  @ApiProperty({ type: Number, nullable: true }) appliedVersion!: number | null;
  @ApiProperty() createdAt!: string;
}

class PortalCorrectionsDto {
  @ApiProperty({ type: [String], enum: PORTAL_CORRECTION_TYPES, description: 'What a family may ask for in the portal' }) types!: string[];
  @ApiProperty({ type: [PortalCorrectionPersonDto] }) people!: PortalCorrectionPersonDto[];
  @ApiProperty({ type: [PortalCorrectionRequestDto] }) requests!: PortalCorrectionRequestDto[];
}

class PortalCorrectionInDto {
  @ApiProperty({ description: KIDC_DESCRIPTION, example: KIDC_EXAMPLE }) @IsKidc() kidc!: string;
  @ApiProperty({ enum: PORTAL_CORRECTION_TYPES, example: 'NAME_LATIN_SPELLING' }) @IsIn([...PORTAL_CORRECTION_TYPES]) type!: string;
  @ApiProperty({ type: 'object', additionalProperties: { type: 'string' }, example: { firstNameEn: 'CHANMONY' } }) @IsObject() changes!: Record<string, unknown>;
  @ApiProperty({ example: 'The Latin spelling on the certificate is wrong', maxLength: 300 }) @IsString() @IsNotEmpty() @MaxLength(300) reason!: string;
}

class PortalCorrectionPreviewDto {
  @ApiProperty({ description: 'The record version the correction would create' }) version!: number;
  @ApiProperty() correctionType!: string;
  @ApiProperty({ type: [String] }) changedFields!: string[];
  @ApiProperty(OBJ) before!: Record<string, unknown>;
  @ApiProperty(OBJ) after!: Record<string, unknown>;
}

class NotifyResultDto {
  @ApiProperty({ description: 'People with a portal account who got it' }) delivered!: number;
}

class PortalNotificationDto {
  @ApiProperty() id!: string;
  @ApiProperty({ enum: ['BIRTH_NOTICE_REMINDER', 'BIRTH_REQUEST_RECONFIRM', 'BIRTH_REGISTERED', 'REGISTRATION_TO_CONFIRM'] }) kind!: string;
  @ApiProperty() link!: string;
  @ApiProperty() createdAt!: string;
  @ApiProperty() read!: boolean;
}

class PortalNotificationsDto {
  @ApiProperty({ type: [PortalNotificationDto] }) notifications!: PortalNotificationDto[];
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

class ConsentApprovedDto {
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
      'Request a birth certificate with the notice reference (or mother ID + birth date + hospital). The portal sends my ID number (from my session) to MOI (startBirthRequest via CamDX); MOI pulls the notice from MOH. Not named on it → 404 NO_BIRTH_NOTICE; over 30 days → 409 LATE_REGISTRATION',
  })
  @ApiOkResponse({ type: BirthRequestDto })
  startBirthRequest(@Body() dto: StartRequestInDto, @Headers('authorization') auth?: string) {
    return this.portal.startBirthRequest({ noticeRef: dto.noticeRef, match: dto.match }, auth);
  }

  @Get('me/birth-requests')
  @ApiTags(TAG_PORTAL)
  @ApiBearerAuth()
  @ApiOperation({ summary: EXT + 'My birth certificate requests (MOI listBirthRequests via CamDX)' })
  @ApiOkResponse({ type: BirthRequestsDto })
  birthRequests(@Headers('authorization') auth?: string) {
    return this.portal.birthRequests(auth);
  }

  @Get('me/birth-requests/:id')
  @ApiTags(TAG_PORTAL)
  @ApiBearerAuth()
  @ApiOperation({ summary: EXT + 'One request with its full preview: hospital data (MOH ✓) and parents (GDI ✓) pulled for this view, never kept by the portal' })
  @ApiOkResponse({ type: BirthRequestDto })
  birthRequest(@Param('id') id: string, @Headers('authorization') auth?: string) {
    return this.portal.birthRequest(id, auth);
  }

  @Patch('me/birth-requests/:id')
  @ApiTags(TAG_PORTAL)
  @ApiBearerAuth()
  @ApiOperation({ summary: EXT + 'Enter the child’s name (and the father’s ID number if the notice has none). Hospital data → 422 FIELD_OWNED_BY_MOH; identity data → 422 FIELD_OWNED_BY_GDI' })
  @ApiOkResponse({ type: BirthRequestDto })
  updateBirthRequest(@Param('id') id: string, @Body() dto: BirthRequestFillDto, @Headers('authorization') auth?: string) {
    return this.portal.updateBirthRequest(id, { ...dto }, auth);
  }

  @Post('me/birth-requests/:id/report-mistake')
  @ApiTags(TAG_PORTAL)
  @ApiBearerAuth()
  @ApiOperation({ summary: EXT + 'រាយការណ៍កំហុស: hospital data is wrong → a correction request at the hospital (MOH reportBirthNoticeMistake via CamDX); the preview shows the corrected notice' })
  @ApiCreatedResponse({ type: NoticeCorrectionViewDto })
  reportMistake(@Param('id') id: string, @Body() dto: ReportMistakeInDto, @Headers('authorization') auth?: string) {
    return this.portal.reportMistake(id, dto, auth);
  }

  @Post('me/birth-requests/:id/submit')
  @ApiTags(TAG_PORTAL)
  @HttpCode(200)
  @ApiBearerAuth()
  @ApiOperation({ summary: EXT + 'Confirm and submit with CamDigiKey: the informant’s confirmation (method CAMDIGIKEY). MOI keeps the draft and routes it to the commune of the parents’ residence' })
  @ApiOkResponse({ type: BirthRequestDto })
  submitBirthRequest(@Param('id') id: string, @Body() dto: CamDigiKeyConfirmInDto, @Headers('authorization') auth?: string) {
    return this.portal.submitBirthRequest(id, dto.assertion, auth);
  }

  @Post('me/birth-requests/:id/reconfirm')
  @ApiTags(TAG_PORTAL)
  @HttpCode(200)
  @ApiBearerAuth()
  @ApiOperation({ summary: EXT + 'The clerk changed a field: re-confirm once with CamDigiKey (old → new shown) → registered' })
  @ApiOkResponse({ type: BirthRequestDto })
  reconfirmBirthRequest(@Param('id') id: string, @Body() dto: CamDigiKeyConfirmInDto, @Headers('authorization') auth?: string) {
    return this.portal.reconfirmBirthRequest(id, dto.assertion, auth);
  }

  @Get('me/notifications')
  @ApiTags(TAG_PORTAL)
  @ApiBearerAuth()
  @ApiOperation({ summary: EXT + 'My notifications: a kind and a link only' })
  @ApiOkResponse({ type: PortalNotificationsDto })
  notifications(@Headers('authorization') auth?: string) {
    return this.portal.notifications(auth);
  }

  @Post('me/notifications/:id/read')
  @ApiTags(TAG_PORTAL)
  @HttpCode(200)
  @ApiBearerAuth()
  @ApiOkResponse({ type: PortalNotificationsDto })
  readNotification(@Param('id') id: string, @Headers('authorization') auth?: string) {
    return this.portal.readNotification(id, auth);
  }

  @Post('notifications')
  @ApiTags(TAG_PORTAL)
  @HttpCode(200)
  @UseGuards(GatewayRequestGuard)
  @ApiSecurity('gateway-signature')
  @ApiOperation({ summary: EXT + '[gateway only, MOH, MOI, MOEYS, GDI or PASSPORT] notifyCitizen: notify these people if they have a portal account (a kind and a link: never personal data)' })
  @ApiOkResponse({ type: NotifyResultDto })
  notify(@Body() dto: NotifyInDto, @Req() req: GatewayRequest) {
    const m = memberOf(req);
    if (!['MOH', 'MOI', 'MOEYS', 'GDI', 'PASSPORT'].includes(m)) throw apiError(403, ErrorCode.ACCESS_DENIED, 'Only MOH, MOI, MOEYS, GDI and PASSPORT notify citizens');
    // A school, the ID office or the passport office names the person (KIDC) only: never an ID number.
    if ((m === 'MOEYS' || m === 'GDI' || m === 'PASSPORT') && dto.nids?.length) throw apiError(403, ErrorCode.ACCESS_DENIED, 'Notify by person (subjects), never by ID number');
    if (!dto.nids?.length && !dto.subjects?.length) throw apiError(400, ErrorCode.VALIDATION_FAILED, 'Name the people (nids) or the children (subjects)');
    return this.portal.notify(dto);
  }

  @Get('me/passport')
  @ApiTags(TAG_PORTAL)
  @ApiBearerAuth()
  @ApiOperation({ summary: EXT + 'Flow 4: passport: the passport offices, my own details (my ID card), whether I may apply now (18+, a birth record, once) and my applications' })
  @ApiOkResponse({ type: PortalPassportDto })
  passport(@Headers('authorization') auth?: string) {
    return this.portal.passport(auth);
  }

  @Post('me/passport')
  @ApiTags(TAG_PORTAL)
  @ApiBearerAuth()
  @ApiOperation({ summary: EXT + 'Flow 4: apply for my passport. Confirm = my consent (requester PASSPORT); my ID number (verified by CamDigiKey) goes with it; the office pulls the record from MoI' })
  @ApiCreatedResponse({ type: PortalPassportApplicationDto })
  applyForPassport(@Body() dto: ApplyForPassportInDto, @Headers('authorization') auth?: string) {
    return this.portal.applyForPassport(dto, auth);
  }

  @Get('me/corrections')
  @ApiTags(TAG_PORTAL)
  @ApiBearerAuth()
  @ApiOperation({ summary: EXT + 'Flow 5: my record and my children’s, with the details I may ask to correct (MoI), whether I decide for each, and my correction requests' })
  @ApiOkResponse({ type: PortalCorrectionsDto })
  corrections(@Headers('authorization') auth?: string) {
    return this.portal.corrections(auth);
  }

  @Post('me/corrections/preview')
  @ApiTags(TAG_PORTAL)
  @HttpCode(200)
  @ApiBearerAuth()
  @ApiOperation({ summary: EXT + 'Flow 5: check a correction first (old → new, with the commune’s rules; MoI previewCorrectionRequest). Beyond a clerical fix → 422 COURT_ORDER_REQUIRED' })
  @ApiOkResponse({ type: PortalCorrectionPreviewDto })
  previewCorrection(@Body() dto: PortalCorrectionInDto, @Headers('authorization') auth?: string) {
    return this.portal.previewCorrection(dto, auth);
  }

  @Post('me/corrections')
  @ApiTags(TAG_PORTAL)
  @ApiBearerAuth()
  @ApiOperation({ summary: EXT + 'Flow 5: send it to the commune (MoI requestCorrection with my ID number from my session); a clerk decides and I am told' })
  @ApiCreatedResponse({ type: PortalCorrectionRequestDto })
  requestCorrection(@Body() dto: PortalCorrectionInDto, @Headers('authorization') auth?: string) {
    return this.portal.requestCorrection(dto, auth);
  }

  @Get('me/id-cards')
  @ApiTags(TAG_PORTAL)
  @ApiBearerAuth()
  @ApiOperation({ summary: EXT + 'Flow 3: first national ID card: the ID offices (GDI), my children (MoI) with whether a card can be applied for now, and their applications (GDI)' })
  @ApiOkResponse({ type: PortalIdCardsDto })
  idCards(@Headers('authorization') auth?: string) {
    return this.portal.idCards(auth);
  }

  @Post('me/id-cards')
  @ApiTags(TAG_PORTAL)
  @ApiBearerAuth()
  @ApiOperation({ summary: EXT + 'Flow 3: apply for a child’s first card. Confirm = the consent (requester GDI); GDI pulls the record from MoI; the teen goes to the office for the photo' })
  @ApiCreatedResponse({ type: PortalIdApplicationDto })
  applyForIdCard(@Body() dto: ApplyForIdCardInDto, @Headers('authorization') auth?: string) {
    return this.portal.applyForIdCard(dto, auth);
  }

  @Get('me/school-forms/:formId')
  @ApiTags(TAG_PORTAL)
  @ApiBearerAuth()
  @ApiOperation({ summary: EXT + "Flow 2: the school's enrolment form behind its QR (getEnrollmentForm from MoEYS), with my children from MoI and whether each may be picked" })
  @ApiOkResponse({ type: PortalEnrolmentDto })
  schoolEnrolment(@Param('formId') formId: string, @Headers('authorization') auth?: string) {
    return this.portal.schoolEnrolment(formId, auth);
  }

  @Post('me/school-forms/:formId/apply')
  @ApiTags(TAG_PORTAL)
  @ApiBearerAuth()
  @ApiOperation({ summary: EXT + 'Flow 2: confirm = the consent (one per child, for this school, these fields). MoEYS gets the application and pulls each record from MoI' })
  @ApiCreatedResponse({ type: PortalSchoolApplicationsDto })
  applyToSchool(@Param('formId') formId: string, @Body() dto: ApplyToSchoolInDto, @Headers('authorization') auth?: string) {
    return this.portal.applyToSchool(formId, dto, auth);
  }

  @Get('me/school-applications')
  @ApiTags(TAG_PORTAL)
  @ApiBearerAuth()
  @ApiOperation({ summary: EXT + "Flow 2: my children's school applications with the school's answer (listEnrollmentApplications from MoEYS, never stored)" })
  @ApiOkResponse({ type: PortalSchoolApplicationsDto })
  schoolApplications(@Headers('authorization') auth?: string) {
    return this.portal.schoolApplications(auth);
  }

  @Post('me/registrations/:id/confirm')
  @ApiTags(TAG_PORTAL)
  @HttpCode(200)
  @ApiBearerAuth()
  @ApiOperation({ summary: EXT + 'A parent (or the person themself, 15+) confirms a paper-certificate or declaration registration → MOI issues the root record (confirmRegistration via CamDX)' })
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
  @ApiOkResponse({ type: ConsentApprovedDto })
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
  @ApiOperation({ summary: EXT + '[gateway only] Event delivery (registration.awaiting_parent → a notification with a link)' })
  onEvent(@Body() ev: GatewayEventDto) {
    return this.portal.onEvent(ev);
  }
}

@Module({ controllers: [PortalController], providers: [PortalPrisma, PortalService] })
export class PortalModule {}
