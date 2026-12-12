import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { AREA_LEVELS, AREA_TYPES, CORRECTION_REQUEST_STATUS } from '@rr/shared';
import { AdminCodesDto, ReceivingCommuneDto } from '../common/admin-codes.dto';
import { AutoCheckDto, ChildNameDto, ConfirmationViewDto, FamilyBookOutcomeDto, OBJ, ParentRecordDto, PlaceDto, ResidenceDto, RootRecordDto, ValidationIssueDto, ValueChangeDto } from '../common/api-docs';
export { AutoCheckDto, BirthRequestDto, BirthRequestsDto, ConfirmationListDto } from '../common/api-docs';

export { ValidationIssueDto };

export class DraftFieldsDto {
  @ApiProperty() lastNameKh!: string;
  @ApiProperty() firstNameKh!: string;
  @ApiProperty() lastNameEn!: string;
  @ApiProperty() firstNameEn!: string;
  @ApiProperty({ enum: ['M', 'F'] }) gender!: string;
  @ApiProperty() dob!: string;
  @ApiProperty({ type: String, nullable: true }) lunarDob!: string | null;
  @ApiProperty() nationality!: string;
  @ApiProperty({ description: 'Village code of the place of birth' }) placeOfBirthCode!: string;
  @ApiProperty() provinceCode!: string;
  @ApiProperty() districtCode!: string;
  @ApiProperty() communeCode!: string;
  @ApiProperty({ description: 'Village code of the residence at birth' }) residenceVillageCode!: string;
  @ApiProperty({ type: ParentRecordDto }) mother!: ParentRecordDto;
  @ApiProperty({ type: ParentRecordDto, nullable: true }) father!: ParentRecordDto | null;
}

export class NotifiedDto {
  @ApiProperty() gender!: string;
  @ApiProperty() birthDate!: string;
  @ApiProperty({ description: 'ទីកន្លែងសម្រាល: village code of the hospital (shown to the clerk; never on the birth record)' }) placeOfDeliveryCode!: string;
}

/** The entry printed on a digitised paper certificate; the record keeps it on confirmation. */
export class PaperEntryViewDto {
  @ApiProperty({ enum: ['BIRTH_CERTIFICATE', 'BIRTH_CONFIRMATION'] }) legacyType!: string;
  @ApiProperty({ example: '03/2019' }) registerBookNo!: string;
  @ApiProperty({ example: '0157' }) certificateNo!: string;
  @ApiProperty({ example: '2019-05-20' }) registeredAt!: string;
  @ApiProperty({ example: 'ហេង សុខា' }) registrarName!: string;
}

export class WitnessViewDto {
  @ApiProperty({ example: '100000005' }) nid!: string;
  @ApiProperty({ enum: ['THUMBPRINT', 'CAMDIGIKEY'] }) confirmedBy!: string;
  @ApiProperty({ type: String, nullable: true, description: 'From the national ID register; null when not found' }) nameKh!: string | null;
  @ApiProperty({ type: String, nullable: true }) nameEn!: string | null;
}

export class VillageChiefViewDto {
  @ApiProperty() name!: string;
  @ApiProperty({ example: '2026-12-08' }) statementDate!: string;
}

export class ActualBirthPlaceViewDto {
  @ApiProperty({ type: String, nullable: true }) villageCode!: string | null;
  @ApiProperty({ type: String, nullable: true }) detail!: string | null;
}

/** A birth declared at the commune (no hospital notice): when, how late, and the evidence. */
export class DeclarationViewDto {
  @ApiProperty({ example: '2026-12-11' }) declaredAt!: string;
  @ApiProperty({ enum: ['ON_TIME', 'LATE'], nullable: true, description: 'Declared within 30 days, or later (late registration)' })
  tier!: 'ON_TIME' | 'LATE' | null;
  @ApiProperty({ enum: ['HOME', 'HEALTH_FACILITY', 'OTHER'], description: 'Shown to the clerk only, never on the record' }) birthSetting!: string;
  @ApiProperty({ type: [WitnessViewDto] }) witnesses!: WitnessViewDto[];
  @ApiProperty({ type: VillageChiefViewDto, nullable: true }) villageChief!: VillageChiefViewDto | null;
  @ApiProperty({ type: String, nullable: true, description: 'Reason for a late registration' }) lateReason!: string | null;
  @ApiProperty({ type: ActualBirthPlaceViewDto, nullable: true, description: 'Where the child was actually born (evidence only, never on the record)' })
  birthPlace!: ActualBirthPlaceViewDto | null;
}

export class RegisterBookCheckViewDto {
  @ApiProperty() checked!: boolean;
  @ApiProperty({ type: String, nullable: true }) entryNo!: string | null;
  @ApiProperty({ type: String, nullable: true }) note!: string | null;
  @ApiProperty({ example: '120101' }) byCommuneCode!: string;
  @ApiProperty() at!: string;
}

/** Paper certificate: the issuing commune's register-book check. */
export class VerificationViewDto {
  @ApiProperty({ enum: ['VERIFIED', 'NEEDS_VERIFICATION'] }) status!: string;
  @ApiProperty({ enum: ['NOT_CHECKED', 'OTHER_COMMUNE', 'NO_MATCH'], nullable: true }) reason!: string | null;
  @ApiProperty({ type: ReceivingCommuneDto }) issuingCommune!: ReceivingCommuneDto;
  @ApiProperty({ type: ReceivingCommuneDto, nullable: true }) createdByCommune!: ReceivingCommuneDto | null;
  @ApiProperty({ type: RegisterBookCheckViewDto, nullable: true }) check!: RegisterBookCheckViewDto | null;
}

/** The parent asked for the birth certificate in the citizen portal; MoI pulled the hospital notice only then. */
export class PortalRequestViewDto {
  @ApiProperty({ enum: ['MOTHER', 'FATHER'], description: 'Which parent asked (in the portal, signed in with CamDigiKey; or in the CamDX sandbox)' }) requestedBy!: 'MOTHER' | 'FATHER';
  @ApiProperty() requestedByNid!: string;
  @ApiProperty() requestedAt!: string;
  @ApiProperty({ enum: ['PORTAL', 'COMMUNE_OFFICE', 'CAMDX_SANDBOX'], description: 'The citizen portal, the commune office (clerk opened the form for the family), or a request imported from the CamDX Hackathon sandbox' })
  channel!: string;
  @ApiProperty({ type: String, nullable: true, description: 'The parent last changed the child’s names in the portal' }) parentEditedAt!: string | null;
}

/** The parent's one re-confirmation of the clerk's changes. */
export class ReconfirmationViewDto {
  @ApiProperty({ enum: ['CAMDIGIKEY', 'THUMBPRINT'] }) method!: string;
  @ApiProperty() at!: string;
}

export class RegistrationDto {
  @ApiProperty() registrationId!: string;
  @ApiProperty({ enum: ['SUBMITTED', 'AWAITING_RECONFIRMATION', 'DRAFT', 'NEEDS_VERIFICATION', 'AWAITING_PARENT', 'CONFIRMED'] }) status!: string;
  @ApiProperty({ type: String, nullable: true, description: 'Hospital notice reference (BN-…), or SBX-… for a CamDX sandbox import' }) notificationRef!: string | null;
  @ApiProperty({
    enum: ['HOSPITAL_NOTICE', 'PAPER_CERTIFICATE', 'BIRTH_DECLARATION'],
    description: 'A hospital birth notice, a paper certificate the clerk digitised, or a birth declared at the commune',
  })
  source!: string;
  @ApiProperty({ type: PaperEntryViewDto, nullable: true, description: 'Only for a digitised paper certificate' }) paper!: PaperEntryViewDto | null;
  @ApiProperty({ type: VerificationViewDto, nullable: true, description: 'Only for a digitised paper certificate' }) verification!: VerificationViewDto | null;
  @ApiProperty({ type: DeclarationViewDto, nullable: true, description: 'Only for a birth declared at the commune' }) declaration!: DeclarationViewDto | null;
  @ApiProperty({ type: String, nullable: true, description: 'The person’s own ID card number (clerk-started drafts)' }) subjectIdNumber!: string | null;
  @ApiProperty({ enum: ['PARENT', 'SUBJECT'], description: 'Who confirms in the citizen portal: a parent, or the person themself (15+, with an ID card)' })
  confirmerRole!: string;
  @ApiProperty({ type: ReceivingCommuneDto, description: 'Commune/sangkat of the parents’ residence: receives the notice and issues the record' }) commune!: ReceivingCommuneDto;
  @ApiProperty({ type: DraftFieldsDto }) fields!: DraftFieldsDto;
  @ApiProperty({ type: PlaceDto, description: 'Place of birth resolved to names' }) placeOfBirth!: PlaceDto;
  @ApiProperty({ type: ResidenceDto, description: 'Residence at birth resolved to names' }) residenceAtBirth!: ResidenceDto;
  @ApiProperty({ type: NotifiedDto, nullable: true }) notified!: NotifiedDto | null;
  @ApiProperty({ type: PortalRequestViewDto, nullable: true, description: 'Only when a parent asked (portal, commune office or sandbox)' }) request!: PortalRequestViewDto | null;
  @ApiProperty({ type: ConfirmationViewDto, nullable: true, description: 'The informant’s confirmation at submission (CamDigiKey or thumbprint)' }) confirmation!: ConfirmationViewDto | null;
  @ApiProperty({ type: [ValueChangeDto], description: 'The clerk’s changes waiting for the parent’s one re-confirmation (old → new)' }) clerkChanges!: ValueChangeDto[];
  @ApiProperty({ type: ReconfirmationViewDto, nullable: true, description: 'The re-confirmation after a clerk change' }) reconfirmation!: ReconfirmationViewDto | null;
  @ApiProperty({ type: Number, nullable: true, description: 'Version of the hospital notice the parent confirmed' }) noticeVersion!: number | null;
  @ApiProperty({ type: [String], description: 'Fields the clerk cannot change: hospital data (gender, dob, birthAt) and register-backed parents (mother, father)' })
  lockedFields!: string[];
  @ApiProperty({ type: [ValidationIssueDto] }) issues!: ValidationIssueDto[];
  @ApiProperty({ type: String, nullable: true, description: 'KIDC, once confirmed' }) kidc!: string | null;
  @ApiProperty() createdAt!: string;
  @ApiProperty() updatedAt!: string;
}

export class ValidateResultDto {
  @ApiProperty() valid!: boolean;
  @ApiProperty() saved!: boolean;
  @ApiProperty({ type: [ValidationIssueDto] }) issues!: ValidationIssueDto[];
}

export class ConfirmResultDto {
  @ApiProperty({ description: 'KIDC (prototype)' }) kidc!: string;
  @ApiProperty() status!: string;
  @ApiProperty() registeredAt!: string;
  @ApiProperty() qrToken!: string;
  @ApiProperty() verifyUrl!: string;
  @ApiProperty({ type: [ValidationIssueDto] }) warnings!: ValidationIssueDto[];
  @ApiProperty({ type: RootRecordDto }) record!: RootRecordDto;
  @ApiProperty({
    type: FamilyBookOutcomeDto,
    nullable: true,
    description: 'family-book-member-add (commune police, via CamDX): the child added to the parents’ family book, or a pending task. null while FEATURE_FAMILY_BOOK is off (future plan).',
  })
  familyBook!: FamilyBookOutcomeDto | null;
}

export class RecordSummaryDto {
  @ApiProperty() kidc!: string;
  @ApiProperty() lastNameKh!: string;
  @ApiProperty() firstNameKh!: string;
  @ApiProperty() lastNameEn!: string;
  @ApiProperty() firstNameEn!: string;
  @ApiProperty() gender!: string;
  @ApiProperty() dob!: string;
  @ApiProperty() status!: string;
  @ApiProperty() version!: number;
  @ApiProperty() updatedAt!: string;
}

export class ClerkRecordDto {
  @ApiProperty({ type: RootRecordDto }) record!: RootRecordDto;
  @ApiProperty() version!: number;
  @ApiProperty() status!: string;
  @ApiProperty({ type: DraftFieldsDto }) internal!: DraftFieldsDto;
}

export class IssuingCommuneDto {
  @ApiProperty() code!: string;
  @ApiProperty() nameKh!: string;
  @ApiProperty() nameEn!: string;
  @ApiProperty() districtKh!: string;
  @ApiProperty() districtEn!: string;
  @ApiProperty() provinceKh!: string;
  @ApiProperty() provinceEn!: string;
}

export class CertificateSignerDto {
  @ApiProperty({ example: 'ជា សុខា', description: 'Name of the chief who signs ("" when none is on file)' }) name!: string;
  @ApiProperty({ example: 'ចៅសង្កាត់', description: 'From the issuing commune type: ឃុំ → មេឃុំ, សង្កាត់ → ចៅសង្កាត់; + ស្តីទី when acting' }) titleKh!: string;
  @ApiProperty({ example: 'Commune/Sangkat chief' }) titleEn!: string;
  @ApiProperty() acting!: boolean;
}

export class CertificateDto {
  @ApiProperty({ type: RootRecordDto }) record!: RootRecordDto;
  @ApiProperty() version!: number;
  @ApiProperty() issueDate!: string;
  @ApiProperty({ example: 'ថ្ងៃសុក្រ ទី២៣ ខែតុលា ឆ្នាំ២០២០', description: 'Date of birth as printed: solar date in Khmer, Khmer numerals (no lunar date)' })
  dobKh!: string;
  @ApiProperty({ type: CertificateSignerDto }) registrar!: CertificateSignerDto;
  @ApiProperty({ type: IssuingCommuneDto }) issuingCommune!: IssuingCommuneDto;
  @ApiProperty() qrToken!: string;
  @ApiProperty() verifyUrl!: string;
}

export class CorrectionResultDto {
  @ApiProperty() dryRun!: boolean;
  @ApiProperty() kidc!: string;
  @ApiProperty() version!: number;
  @ApiProperty() correctionType!: string;
  @ApiProperty({ type: [String] }) changedFields!: string[];
  @ApiProperty({ enum: ['ADMINISTRATIVE', 'COURT_DECISION'], description: 'COURT_DECISION: a change only a court may order, applied with its decision number' })
  legalBasis!: 'ADMINISTRATIVE' | 'COURT_DECISION';
  @ApiProperty({ type: String, nullable: true, example: '១២៣/២០២៦' }) courtDecisionNo!: string | null;
  @ApiProperty(OBJ) before!: Record<string, unknown>;
  @ApiProperty(OBJ) after!: Record<string, unknown>;
  @ApiProperty({ ...OBJ, description: 'field → [before, after] including internal (non-released) fields' }) internalChanges!: Record<string, unknown>;
  @ApiProperty({ type: [ValidationIssueDto] }) warnings!: ValidationIssueDto[];
  @ApiProperty({ type: String, nullable: true }) eventId!: string | null;
}

export class RevisionDto {
  @ApiProperty() id!: string;
  @ApiProperty() version!: number;
  @ApiProperty() correctionType!: string;
  @ApiProperty({ type: [String] }) changedFields!: string[];
  @ApiProperty(OBJ) before!: Record<string, unknown>;
  @ApiProperty(OBJ) after!: Record<string, unknown>;
  @ApiProperty() reason!: string;
  @ApiProperty() requestedBy!: string;
  @ApiProperty({ type: String, nullable: true, description: 'The court decision that ordered this change, if any' }) courtDecisionNo!: string | null;
  @ApiProperty({ type: String, nullable: true }) eventId!: string | null;
  @ApiProperty() createdAt!: string;
}

export class HistoryDto {
  @ApiProperty() kidc!: string;
  @ApiProperty() currentVersion!: number;
  @ApiProperty() status!: string;
  @ApiProperty({ type: [RevisionDto] }) revisions!: RevisionDto[];
}

export class VerifyCommuneDto {
  @ApiProperty() code!: string;
  @ApiProperty({ type: String, nullable: true }) nameKh!: string | null;
  @ApiProperty({ type: String, nullable: true }) nameEn!: string | null;
}

/** Public QR check: only these fields — never the parents or the KIDC. */
export class VerifyResultDto {
  @ApiProperty({
    enum: ['valid', 'revoked', 'superseded', 'invalid'],
    description: 'valid; revoked = record cancelled; superseded = corrected after this copy was printed; invalid = forged or unknown code',
  })
  status!: 'valid' | 'revoked' | 'superseded' | 'invalid';
  @ApiPropertyOptional({ example: 'SIGNATURE_INVALID', description: 'Only when invalid' }) reason?: string;
  @ApiPropertyOptional({ example: '0001' }) certificateNo?: string;
  @ApiPropertyOptional({ example: 'កែវ សុវណ្ណ' }) childNameKh?: string;
  @ApiPropertyOptional({ example: 'KEO SOVANN' }) childNameEn?: string;
  @ApiPropertyOptional({ example: '2026-12-07' }) issueDate?: string;
  @ApiPropertyOptional({ type: VerifyCommuneDto }) issuingCommune?: VerifyCommuneDto;
}

export class AdminAreaDto {
  @ApiProperty() code!: string;
  @ApiProperty({ enum: AREA_TYPES, description: 'Specific type: a district can be a KHAN or KRONG, a commune a SANGKAT' }) type!: string;
  @ApiProperty({ enum: AREA_LEVELS }) level!: string;
  @ApiProperty({ description: 'Khmer name ("" when the source list has none)' }) nameKh!: string;
  @ApiProperty({ description: 'Latin name ("" when the source list has none)' }) nameEn!: string;
  @ApiProperty({ type: String, nullable: true }) parentCode!: string | null;
  @ApiProperty({ type: String, nullable: true }) registrarName!: string | null;
  @ApiProperty() registrarActing!: boolean;
}

export class AdminAreaWithPathDto extends AdminAreaDto {
  @ApiProperty({ type: [AdminAreaDto], description: 'The area and its parents, province first' }) path!: AdminAreaDto[];
}

export class CitizenSummaryDto {
  @ApiProperty() nid!: string;
  @ApiProperty() lastNameKh!: string;
  @ApiProperty() firstNameKh!: string;
  @ApiProperty() lastNameEn!: string;
  @ApiProperty() firstNameEn!: string;
  @ApiProperty({ type: AdminCodesDto, nullable: true, description: 'Registered residence (null when not in the admin-area list)' }) residence!: AdminCodesDto | null;
}

/** A parent's four name parts (no ID number, no date of birth). */
export class ParentNamesDto {
  @ApiProperty() lastNameKh!: string;
  @ApiProperty() firstNameKh!: string;
  @ApiProperty() lastNameEn!: string;
  @ApiProperty() firstNameEn!: string;
}

export class ChildDto {
  @ApiProperty() kidc!: string;
  @ApiProperty() lastNameKh!: string;
  @ApiProperty() firstNameKh!: string;
  @ApiProperty() lastNameEn!: string;
  @ApiProperty() firstNameEn!: string;
  @ApiProperty() gender!: string;
  @ApiProperty() dob!: string;
  @ApiProperty({ type: String, nullable: true }) lunarDob!: string | null;
  @ApiProperty({ enum: ['MOTHER', 'FATHER'] }) relationship!: string;
  @ApiProperty() registeredAt!: string;
  @ApiProperty() qrToken!: string;
  @ApiProperty({ type: ParentNamesDto, nullable: true, description: 'Names only, as on the child’s record' }) mother!: ParentNamesDto | null;
  @ApiProperty({ type: ParentNamesDto, nullable: true, description: 'Names only, as on the child’s record' }) father!: ParentNamesDto | null;
}

export class ChildrenDto {
  @ApiProperty() parentNid!: string;
  @ApiProperty({ type: [ChildDto] }) children!: ChildDto[];
}

/** One registration for the clerk, with the automatic checks of a submitted hospital request. */
export class ClerkRegistrationDto extends RegistrationDto {
  @ApiProperty({ type: [AutoCheckDto], nullable: true, description: 'Step 8: notice valid at MOH, IDs valid at GDI, 30-day rule, duplicates, marriage record' })
  autoChecks!: AutoCheckDto[] | null;
}

export class ApproveResultDto extends ConfirmResultDto {
  @ApiProperty({ type: [AutoCheckDto], nullable: true }) autoChecks!: AutoCheckDto[] | null;
}

export class SignalAckDto {
  @ApiProperty() noticeRef!: string;
  @ApiProperty() receivedAt!: string;
}

/** An unclaimed notice (birth signal only: no names, no ID numbers). */
export class UnclaimedNoticeDto {
  @ApiProperty() noticeRef!: string;
  @ApiProperty({ type: ReceivingCommuneDto }) commune!: ReceivingCommuneDto;
  @ApiProperty() birthDate!: string;
  @ApiProperty() receivedAt!: string;
  @ApiProperty() daysSinceBirth!: number;
  @ApiProperty({ description: '20 days or more since the birth: highlighted, with “រំលឹក”' }) remind!: boolean;
  @ApiProperty({ description: 'More than 30 days: the late-registration rules apply' }) late!: boolean;
  @ApiProperty({ type: String, nullable: true }) reminderSentAt!: string | null;
  @ApiProperty({ type: String, nullable: true, enum: ['PORTAL', 'VILLAGE_CHIEF'] }) reminderChannel!: string | null;
}

export class ReminderDto {
  @ApiProperty() noticeRef!: string;
  @ApiProperty({ enum: ['PORTAL', 'VILLAGE_CHIEF'], description: 'PORTAL: notified in the portal; VILLAGE_CHIEF: she has no portal account, contact her via the village chief' })
  channel!: string;
  @ApiProperty() sentAt!: string;
}

export class GdiIdentityDto {
  @ApiProperty() nid!: string;
  @ApiProperty() lastNameKh!: string;
  @ApiProperty() firstNameKh!: string;
  @ApiProperty() lastNameEn!: string;
  @ApiProperty() firstNameEn!: string;
  @ApiProperty() gender!: string;
  @ApiProperty() dob!: string;
  @ApiProperty() nationality!: string;
  @ApiProperty({ type: PlaceDto }) placeOfBirth!: PlaceDto;
  @ApiProperty({ type: ResidenceDto, nullable: true }) residence!: ResidenceDto | null;
}

export class StoredConsentDto {
  @ApiProperty() id!: string;
  @ApiProperty() requesterMember!: string;
  @ApiProperty() purpose!: string;
  @ApiProperty({ type: [String] }) fields!: string[];
  @ApiProperty() subjectRootRecordId!: string;
  @ApiProperty({ type: String, nullable: true }) subjectNameKh!: string | null;
  @ApiProperty({ type: String, nullable: true }) subjectNameLatin!: string | null;
  @ApiProperty({ type: String, nullable: true }) subjectDateOfBirth!: string | null;
  @ApiProperty({ type: String, nullable: true }) approverRule!: string | null;
  @ApiProperty({ type: [String] }) guardianNids!: string[];
  @ApiProperty({ enum: ['PENDING', 'APPROVED', 'REJECTED', 'REVOKED'] }) status!: string;
  @ApiProperty({ type: String, nullable: true }) approverAccountId!: string | null;
  @ApiProperty({ type: String, nullable: true }) approverName!: string | null;
  @ApiProperty({ type: String, nullable: true }) approverRole!: string | null;
  @ApiProperty({ type: String, nullable: true }) decidedAt!: string | null;
  @ApiProperty() createdAt!: string;
  @ApiProperty({ type: String, nullable: true }) consentId!: string | null;
  @ApiProperty({ type: String, nullable: true }) consentExpiresAt!: string | null;
}

export class StoredConsentsForPersonDto {
  @ApiProperty({ type: [StoredConsentDto] }) pending!: StoredConsentDto[];
  @ApiProperty({ type: [StoredConsentDto] }) decided!: StoredConsentDto[];
}

export class StoredConsentsDto {
  @ApiProperty({ type: [StoredConsentDto] }) requests!: StoredConsentDto[];
}

export class CollectedTokenDto {
  @ApiProperty() consentId!: string;
  @ApiProperty() consentToken!: string;
  @ApiProperty() expiresAt!: string;
}

// ── Flow 5: a correction requested in the citizen portal ─────────────────────
export class RecordCorrectionRequestDto {
  @ApiProperty() id!: string;
  @ApiProperty() rootRecordId!: string;
  @ApiProperty({ example: 'NAME_LATIN_SPELLING' }) correctionType!: string;
  @ApiProperty(OBJ) changes!: Record<string, unknown>;
  @ApiProperty({ description: 'What the family wrote' }) reason!: string;
  @ApiProperty({ enum: ['GUARDIAN', 'SUBJECT'] }) requesterRole!: 'GUARDIAN' | 'SUBJECT';
  @ApiProperty({ description: 'The record version the request was checked against' }) baseVersion!: number;
  @ApiProperty({ type: [String] }) changedFields!: string[];
  @ApiProperty(OBJ) before!: Record<string, unknown>;
  @ApiProperty(OBJ) after!: Record<string, unknown>;
  @ApiProperty({ enum: Object.values(CORRECTION_REQUEST_STATUS) }) status!: string;
  @ApiProperty({ type: String, nullable: true, description: 'The clerk’s note: which documents to bring, or why it was refused' }) clerkNote!: string | null;
  @ApiProperty({ type: String, nullable: true }) decidedAt!: string | null;
  @ApiProperty({ type: Number, nullable: true, description: 'The record version the applied correction created' }) appliedVersion!: number | null;
  @ApiProperty() createdAt!: string;
}

export class CorrectableDetailsDto extends ChildNameDto {
  @ApiProperty({ example: '2010-05-04' }) dob!: string;
  @ApiProperty({ description: 'Village code of the place of birth' }) placeOfBirthCode!: string;
  @ApiProperty({ type: PlaceDto }) placeOfBirth!: PlaceDto;
}

export class CorrectableRecordDto {
  @ApiProperty() kidc!: string;
  @ApiProperty() version!: number;
  @ApiProperty({ type: CorrectableDetailsDto }) current!: CorrectableDetailsDto;
}

export class RecordCorrectionRequestsDto {
  @ApiProperty({ type: [CorrectableRecordDto] }) records!: CorrectableRecordDto[];
  @ApiProperty({ type: [RecordCorrectionRequestDto] }) requests!: RecordCorrectionRequestDto[];
}

export class CorrectionRequesterDto {
  @ApiProperty() nid!: string;
  @ApiProperty({ enum: ['GUARDIAN', 'SUBJECT'] }) role!: string;
  @ApiProperty({ type: String, nullable: true }) nameKh!: string | null;
  @ApiProperty({ type: String, nullable: true }) nameEn!: string | null;
}

export class ClerkCorrectionRequestDto extends RecordCorrectionRequestDto {
  @ApiProperty({ type: ChildNameDto, description: 'The person on the record' }) person!: ChildNameDto;
  @ApiProperty({ type: CorrectionRequesterDto }) requester!: CorrectionRequesterDto;
  @ApiProperty({ description: 'The record version now (a later correction makes the clerk check again)' }) currentVersion!: number;
}

export class ClerkCorrectionRequestsDto {
  @ApiProperty({ type: [ClerkCorrectionRequestDto] }) requests!: ClerkCorrectionRequestDto[];
}

export class RecordCorrectionAppliedDto {
  @ApiProperty({ type: RecordCorrectionRequestDto }) request!: RecordCorrectionRequestDto;
  @ApiProperty({ type: CorrectionResultDto }) result!: CorrectionResultDto;
}
