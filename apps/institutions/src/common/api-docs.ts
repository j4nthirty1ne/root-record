import { ApiProperty, ApiPropertyOptional, OmitType } from '@nestjs/swagger';
import { ReceivingCommuneDto } from './admin-codes.dto';

/** Shared response shapes used in Swagger so the frontend client (openapi-typescript) is fully typed. */
export const OBJ = { type: 'object', additionalProperties: true } as const;

export class ErrorBodyDto {
  @ApiProperty({ example: 'CONSENT_REQUIRED' }) error!: string;
  @ApiProperty() message!: string;
  @ApiPropertyOptional(OBJ) details?: Record<string, unknown>;
  @ApiPropertyOptional() requestId?: string;
}

/** Place names as written on the certificate (Khmer). */
export class PlaceDto {
  @ApiProperty({ type: String, nullable: true, description: 'Village code (Ministry of Planning 2023); null for a place abroad' }) code!: string | null;
  @ApiProperty({ example: 'ភូមិ៣' }) village!: string;
  @ApiProperty({ example: 'សង្កាត់វត្តភ្នំ' }) commune!: string;
  @ApiProperty({ example: 'ខណ្ឌដូនពេញ' }) district!: string;
  @ApiProperty({ example: 'រាជធានីភ្នំពេញ' }) province!: string;
  @ApiProperty({ example: 'កម្ពុជា' }) country!: string;
}

export class ResidenceDto {
  @ApiProperty({ type: String, nullable: true, description: 'Village code (Ministry of Planning 2023)' }) code!: string | null;
  @ApiProperty({ example: 'ភូមិ៣' }) village!: string;
  @ApiProperty({ example: 'សង្កាត់ទន្លេបាសាក់' }) commune!: string;
  @ApiProperty({ example: 'ខណ្ឌចំការមន' }) district!: string;
  @ApiProperty({ example: 'រាជធានីភ្នំពេញ' }) province!: string;
}

export class ParentRecordDto {
  @ApiProperty({ example: 'សុខ' }) lastNameKh!: string;
  @ApiProperty({ example: 'ចន្ទនារី' }) firstNameKh!: string;
  @ApiProperty({ example: 'SOK' }) lastNameEn!: string;
  @ApiProperty({ example: 'CHANNARY' }) firstNameEn!: string;
  @ApiProperty({ example: 'KHM' }) nationality!: string;
  @ApiProperty({ example: '1995-03-12' }) dob!: string;
  @ApiProperty({ type: PlaceDto }) placeOfBirth!: PlaceDto;
  @ApiProperty({ type: String, nullable: true, example: '100000001' }) idNumber!: string | null;
}

/** A parent as released through CamDX: minimisation may keep only some keys (e.g. names). */
export class PartialParentDto {
  @ApiPropertyOptional() lastNameKh?: string;
  @ApiPropertyOptional() firstNameKh?: string;
  @ApiPropertyOptional() lastNameEn?: string;
  @ApiPropertyOptional() firstNameEn?: string;
  @ApiPropertyOptional() nationality?: string;
  @ApiPropertyOptional() dob?: string;
  @ApiPropertyOptional({ type: PlaceDto }) placeOfBirth?: PlaceDto;
  @ApiPropertyOptional({ type: String, nullable: true }) idNumber?: string | null;
}

/** A birth record as released through CamDX — every field optional because minimisation may strip it. */
export class PartialRecordDto {
  @ApiPropertyOptional({ description: 'KIDC (prototype)' }) kidc?: string;
  @ApiPropertyOptional() lastNameKh?: string;
  @ApiPropertyOptional() firstNameKh?: string;
  @ApiPropertyOptional() lastNameEn?: string;
  @ApiPropertyOptional() firstNameEn?: string;
  @ApiPropertyOptional({ enum: ['M', 'F'] }) gender?: 'M' | 'F';
  @ApiPropertyOptional({ example: '2020-10-11' }) dob?: string;
  @ApiPropertyOptional({ type: String, nullable: true }) lunarDob?: string | null;
  @ApiPropertyOptional() nationality?: string;
  @ApiPropertyOptional({ type: PlaceDto }) placeOfBirth?: PlaceDto;
  @ApiPropertyOptional({ type: PartialParentDto, nullable: true }) father?: PartialParentDto | null;
  @ApiPropertyOptional({ type: PartialParentDto, nullable: true }) mother?: PartialParentDto | null;
  @ApiPropertyOptional({ type: ResidenceDto }) residenceAtBirth?: ResidenceDto;
  @ApiPropertyOptional() registerBookNo?: string;
  @ApiPropertyOptional() certificateNo?: string;
  @ApiPropertyOptional() registeredAt?: string;
  @ApiPropertyOptional() issuedAtPlace?: string;
  @ApiPropertyOptional() registrarName?: string;
}

/** The full birth record (shape of the Cambodian birth certificate). */
export class RootRecordDto {
  @ApiProperty({ description: 'KIDC (prototype, NSPI 2017–2026)', example: '1760895687' }) kidc!: string;
  @ApiProperty({ example: 'ហេង' }) lastNameKh!: string;
  @ApiProperty({ example: 'ដាលីន' }) firstNameKh!: string;
  @ApiProperty({ example: 'HENG' }) lastNameEn!: string;
  @ApiProperty({ example: 'DALIN' }) firstNameEn!: string;
  @ApiProperty({ enum: ['M', 'F'] }) gender!: 'M' | 'F';
  @ApiProperty({ example: '2020-10-11' }) dob!: string;
  @ApiProperty({ type: String, nullable: true }) lunarDob!: string | null;
  @ApiProperty({ example: 'KHM' }) nationality!: string;
  @ApiProperty({ type: PlaceDto }) placeOfBirth!: PlaceDto;
  @ApiProperty({ type: ParentRecordDto, nullable: true }) father!: ParentRecordDto | null;
  @ApiProperty({ type: ParentRecordDto, nullable: true }) mother!: ParentRecordDto | null;
  @ApiProperty({ type: ResidenceDto }) residenceAtBirth!: ResidenceDto;
  @ApiProperty({ example: '01/2020' }) registerBookNo!: string;
  @ApiProperty({ example: '0001' }) certificateNo!: string;
  @ApiProperty({ format: 'date-time' }) registeredAt!: string;
  @ApiProperty({ example: 'សង្កាត់ទន្លេបាសាក់' }) issuedAtPlace!: string;
  @ApiProperty({ example: 'ជា សុខា' }) registrarName!: string;
}

/** A national ID card (អត្តសញ្ញាណប័ណ្ណ) as the register holds it: the printed fields and the machine-readable lines. */
export class NationalIdCardDto {
  @ApiProperty({ example: '100000001', description: '9-digit national ID number' }) nid!: string;
  @ApiProperty({ example: 'សុខ' }) lastNameKh!: string;
  @ApiProperty({ example: 'ចន្ទនារី' }) firstNameKh!: string;
  @ApiProperty({ example: 'SOK' }) lastNameEn!: string;
  @ApiProperty({ example: 'CHANNARY' }) firstNameEn!: string;
  @ApiProperty({ enum: ['M', 'F'] }) gender!: 'M' | 'F';
  @ApiProperty({ example: '1995-03-12' }) dob!: string;
  @ApiProperty({ example: 'KHM' }) nationality!: string;
  @ApiProperty({ type: Number, nullable: true, example: 158, description: 'កំពស់ (cm)' }) heightCm!: number | null;
  @ApiProperty({ type: PlaceDto, description: 'ទីកន្លែងកំណើត' }) placeOfBirth!: PlaceDto;
  @ApiProperty({ type: PlaceDto, description: 'អាសយដ្ឋាន: the registered residence' }) address!: PlaceDto;
  @ApiProperty({ type: String, nullable: true, example: 'ប្រជ្រុយ ០,៣ស.ម លើចិញ្ចើមស្តាំ', description: 'ភិនភាគ: visible marks' }) distinguishingMarks!: string | null;
  @ApiProperty({ example: '2022-04-18', description: 'សុពលភាព from' }) issuedDate!: string;
  @ApiProperty({ example: '2032-04-18', description: 'សុពលភាព to (10 years)' }) expiredDate!: string;
  @ApiProperty({ type: [String], minItems: 3, maxItems: 3, description: 'Machine-readable zone (ICAO 9303 TD1, 3 × 30 characters)', example: ['IDKHM1000000018<<<<<<<<<<<<<<<', '9503124F3204186KHM<<<<<<<<<<<0', 'SOK<<CHANNARY<<<<<<<<<<<<<<<<<'] })
  mrz!: string[];
  @ApiPropertyOptional({ type: [String], description: 'Printed fields a later birth-record correction changed: the card differs from the record (replacement needed)' })
  outdatedFields?: string[];
  @ApiPropertyOptional({ type: String, nullable: true, description: 'When the first such correction was made' }) outdatedSince?: string | null;
}

export class FieldChangeDto {
  @ApiProperty() field!: string;
  @ApiProperty({ nullable: true }) oldValue!: unknown;
  @ApiProperty({ nullable: true }) newValue!: unknown;
  @ApiProperty() correctionType!: string;
  @ApiProperty() sourceEventId!: string;
  @ApiPropertyOptional() at?: string;
  @ApiPropertyOptional() createdAt?: string;
}

/** The birth register entry a family book line was copied from. */
export class BirthRecordRefDto {
  @ApiProperty({ example: '120101' }) communeCode!: string;
  @ApiProperty({ example: '01/2026' }) registerBookNo!: string;
  @ApiProperty({ example: '0001' }) certificateNo!: string;
  @ApiProperty({ example: 1, description: 'Birth record version the line was copied from' }) version!: number;
}

/** Why a family book line can be trusted without the paper birth certificate. */
export class FamilyBookEvidenceDto {
  @ApiProperty({ example: 'family-book-member-add' }) service!: string;
  @ApiProperty({ example: 'CAMBODIA/GOV/MOI/CIVIL_REGISTRY' }) client!: string;
  @ApiProperty() gatewayRequestId!: string;
  @ApiProperty({ type: BirthRecordRefDto }) recordRef!: BirthRecordRefDto;
  @ApiProperty() receivedAt!: string;
}

/** One line in a family book (សៀវភៅគ្រួសារ). */
export class FamilyBookMemberDto {
  @ApiProperty({ example: 3 }) seq!: number;
  @ApiProperty({ example: 'កូន', description: 'មេគ្រួសារ, ប្រពន្ធ, ប្តី or កូន' }) relationship!: string;
  @ApiProperty({ type: String, nullable: true, example: '100000002' }) nid!: string | null;
  @ApiProperty({ type: String, nullable: true, description: 'KIDC (prototype)' }) kidc!: string | null;
  @ApiProperty({ example: 'កែវ' }) lastNameKh!: string;
  @ApiProperty({ example: 'សុវណ្ណ' }) firstNameKh!: string;
  @ApiProperty({ example: 'KEO' }) lastNameEn!: string;
  @ApiProperty({ example: 'SOVANN' }) firstNameEn!: string;
  @ApiProperty({ enum: ['M', 'F'] }) gender!: 'M' | 'F';
  @ApiProperty({ example: '2026-12-10' }) dob!: string;
  @ApiProperty({ enum: ['COUNTER', 'MOI'], description: 'COUNTER: written at the police post; MOI: added from a birth record over CamDX' }) source!: 'COUNTER' | 'MOI';
  @ApiProperty({ type: FamilyBookEvidenceDto, nullable: true }) evidence!: FamilyBookEvidenceDto | null;
  @ApiProperty() addedAt!: string;
}

export class HouseholdDto {
  @ApiProperty({ example: 'HH-120101-0035' }) id!: string;
  @ApiProperty({ example: '120101' }) communeCode!: string;
  @ApiProperty({ example: '12010103' }) villageCode!: string;
  @ApiProperty({ example: 'ផ្ទះលេខ ១២ ផ្លូវ ៣០៨ ភូមិ៣ សង្កាត់ទន្លេបាសាក់ ខណ្ឌចំការមន រាជធានីភ្នំពេញ' }) addressKh!: string;
}

export class FamilyBookDto {
  @ApiProperty({ example: 'FB-120101-0035' }) bookNo!: string;
  @ApiProperty({ example: '2021-11-15' }) issuedAt!: string;
  @ApiProperty({ example: 'ប៉ុស្តិ៍នគរបាលរដ្ឋបាលសង្កាត់ទន្លេបាសាក់' }) issuedBy!: string;
  @ApiProperty() updatedAt!: string;
  @ApiProperty({ type: HouseholdDto }) household!: HouseholdDto;
  @ApiProperty({ type: String, nullable: true, example: 'RB-120101-0035', description: 'Residence book (សៀវភៅស្នាក់នៅ) of the same household' }) residenceBookNo!: string | null;
  @ApiProperty({ type: [FamilyBookMemberDto] }) members!: FamilyBookMemberDto[];
}

export class FamilyBookTaskRefDto {
  @ApiProperty() id!: string;
  @ApiProperty({ enum: ['CREATE_FAMILY_BOOK', 'CHOOSE_FAMILY_BOOK'] }) type!: string;
  @ApiProperty({ example: 'ត្រូវបង្កើតសៀវភៅគ្រួសារ' }) titleKh!: string;
}

/** What family-book-member-add did. */
export class FamilyBookAddResultDto {
  @ApiProperty({ enum: ['ADDED', 'ALREADY_MEMBER', 'PENDING_TASK'] }) status!: 'ADDED' | 'ALREADY_MEMBER' | 'PENDING_TASK';
  @ApiProperty({ type: String, nullable: true, example: 'FB-120101-0035' }) familyBookNo!: string | null;
  @ApiProperty({ type: Number, nullable: true, example: 3 }) seq!: number | null;
  @ApiProperty({ type: String, nullable: true, example: 'កូន' }) relationship!: string | null;
  @ApiProperty({ type: FamilyBookTaskRefDto, nullable: true }) task!: FamilyBookTaskRefDto | null;
}

/** What the commune police did with the new child; FAILED when the police post could not be reached. */
export class FamilyBookOutcomeDto extends OmitType(FamilyBookAddResultDto, ['status'] as const) {
  @ApiProperty({ enum: ['ADDED', 'ALREADY_MEMBER', 'PENDING_TASK', 'FAILED'] }) status!: 'ADDED' | 'ALREADY_MEMBER' | 'PENDING_TASK' | 'FAILED';
  @ApiProperty({ type: String, nullable: true, description: 'CamDX request id of the call' }) gatewayRequestId!: string | null;
}

export class ValidationIssueDto {
  @ApiProperty({ example: 'GENDER_MISMATCH_HOSPITAL' }) code!: string;
  @ApiProperty({ enum: ['ERROR', 'WARNING'] }) severity!: 'ERROR' | 'WARNING';
  @ApiProperty({ example: 'gender', description: 'Field path, e.g. firstNameEn or mother.dob' }) field!: string;
  @ApiProperty({ example: 'GENDER' }) errorType!: string;
  @ApiProperty() message!: string;
  @ApiPropertyOptional({ nullable: true }) details?: unknown;
}

/** One changed field, old → new. */
export class ValueChangeDto {
  @ApiProperty({ example: 'firstNameEn' }) field!: string;
  @ApiProperty({ type: String, nullable: true, description: 'Value the parent confirmed' }) old!: string | null;
  @ApiProperty({ type: String, nullable: true, description: 'Value after the clerk’s change' }) new!: string | null;
}

export class NoticeCorrectionViewDto {
  @ApiProperty() id!: string;
  @ApiProperty({ enum: ['childGender', 'birthAt', 'birthWeightGrams', 'placeOfDelivery'] }) field!: string;
  @ApiProperty() note!: string;
  @ApiProperty({ enum: ['OPEN', 'CORRECTED', 'REJECTED'] }) status!: string;
  @ApiProperty() createdAt!: string;
  @ApiProperty({ type: String, nullable: true }) resolvedAt!: string | null;
}

export class DeliveryPlaceDto {
  @ApiProperty() hospitalId!: string;
  @ApiProperty() hospitalName!: string;
  @ApiProperty() hospitalNameKh!: string;
  @ApiProperty({ description: 'Village code of the hospital' }) villageCode!: string;
}

/** The hospital part of the preview: read-only, badge "ពី MOH ✓". */
export class NoticePreviewDto {
  @ApiProperty({ enum: ['MOH'] }) source!: 'MOH';
  @ApiProperty({ description: 'true: pulled from MOH for this view; false: the evidence MoI kept when the parent submitted' }) live!: boolean;
  @ApiProperty() noticeRef!: string;
  @ApiProperty() version!: number;
  @ApiProperty() hash!: string;
  @ApiProperty({ enum: ['M', 'F'] }) childGender!: string;
  @ApiProperty({ description: 'Date and time of birth (ISO)' }) birthAt!: string;
  @ApiProperty() birthDate!: string;
  @ApiProperty() birthWeightGrams!: number;
  @ApiProperty({ type: DeliveryPlaceDto }) placeOfDelivery!: DeliveryPlaceDto;
  @ApiProperty({ type: [NoticeCorrectionViewDto], description: 'Mistakes reported to the hospital (រាយការណ៍កំហុស) and what it did' }) corrections!: NoticeCorrectionViewDto[];
}

/** A parent as the national ID register (GDI) holds them: read-only, badge "ពី GDI ✓". */
export class ParentIdentityDto {
  @ApiProperty({ enum: ['GDI'] }) source!: 'GDI';
  @ApiProperty({ type: String, nullable: true }) idNumber!: string | null;
  @ApiProperty({ description: 'Found in the national ID register' }) found!: boolean;
  @ApiProperty() lastNameKh!: string;
  @ApiProperty() firstNameKh!: string;
  @ApiProperty() lastNameEn!: string;
  @ApiProperty() firstNameEn!: string;
  @ApiProperty() dob!: string;
  @ApiProperty() nationality!: string;
  @ApiProperty({ type: PlaceDto }) placeOfBirth!: PlaceDto;
  @ApiProperty({ type: ResidenceDto, nullable: true }) residence!: ResidenceDto | null;
}

export class RequestParentsDto {
  @ApiProperty({ type: ParentIdentityDto }) mother!: ParentIdentityDto;
  @ApiProperty({ type: ParentIdentityDto, nullable: true }) father!: ParentIdentityDto | null;
  @ApiProperty({ description: 'The father’s ID number came with the hospital notice (otherwise the parent may type it)' }) fatherFromNotice!: boolean;
}

export class ChildNameDto {
  @ApiProperty() lastNameKh!: string;
  @ApiProperty() firstNameKh!: string;
  @ApiProperty() lastNameEn!: string;
  @ApiProperty() firstNameEn!: string;
}

export class ConfirmationViewDto {
  @ApiProperty({ enum: ['CAMDIGIKEY', 'THUMBPRINT'] }) method!: string;
  @ApiProperty() confirmedAt!: string;
}

/** A birth certificate request (confirmed Flow 1), with its full preview. */
export class BirthRequestDto {
  @ApiProperty() registrationId!: string;
  @ApiProperty({
    enum: ['DRAFT_UNSUBMITTED', 'SUBMITTED', 'AWAITING_RECONFIRMATION', 'CONFIRMED'],
    description: 'DRAFT_UNSUBMITTED: yours to fill in; SUBMITTED: the commune checks it; AWAITING_RECONFIRMATION: the clerk changed something, confirm once; CONFIRMED: registered',
  })
  status!: string;
  @ApiProperty({ enum: ['PORTAL', 'COMMUNE_OFFICE'] }) channel!: string;
  @ApiProperty() noticeRef!: string;
  @ApiProperty({ description: 'This person started it (only they may fill it in and submit)' }) requestedByYou!: boolean;
  @ApiProperty({ description: 'The child’s name can still be changed (unsubmitted, and this person started it)' }) canEdit!: boolean;
  @ApiProperty({ description: 'Ready to confirm and submit: names valid, no open hospital correction' }) canSubmit!: boolean;
  @ApiProperty({ enum: ['ONLINE_REQUEST', 'LATE_REGISTRATION'] }) route!: string;
  @ApiProperty() daysSinceBirth!: number;
  @ApiProperty({ type: NoticePreviewDto, nullable: true }) notice!: NoticePreviewDto | null;
  @ApiProperty({ type: String, nullable: true, description: 'Why the hospital notice could not be pulled' }) noticeError!: string | null;
  @ApiProperty({ type: RequestParentsDto }) parents!: RequestParentsDto;
  @ApiProperty({ type: ChildNameDto }) child!: ChildNameDto;
  @ApiProperty({ type: ReceivingCommuneDto, description: 'The commune/sangkat of the parents’ residence: it registers the birth' }) commune!: ReceivingCommuneDto;
  @ApiProperty({ type: ResidenceDto }) residenceAtBirth!: ResidenceDto;
  @ApiProperty({ type: PlaceDto, description: 'Place of birth on the certificate (= the parents’ residence)' }) placeOfBirth!: PlaceDto;
  @ApiProperty({ type: [ValidationIssueDto] }) issues!: ValidationIssueDto[];
  @ApiProperty({ type: ConfirmationViewDto, nullable: true, description: 'The informant’s confirmation, given at submission' }) confirmation!: ConfirmationViewDto | null;
  @ApiProperty({ type: [ValueChangeDto], description: 'The clerk’s changes waiting for your one re-confirmation' }) clerkChanges!: ValueChangeDto[];
  @ApiProperty({ type: ConfirmationViewDto, nullable: true }) reconfirmation!: ConfirmationViewDto | null;
  @ApiProperty() requestedAt!: string;
  @ApiProperty({ type: String, nullable: true }) submittedAt!: string | null;
  @ApiProperty({ type: String, nullable: true, description: 'KIDC, once registered' }) kidc!: string | null;
  @ApiProperty({ type: String, nullable: true, description: 'Signed QR of the certificate, once registered' }) qrToken!: string | null;
  @ApiProperty({ type: String, nullable: true }) registeredAt!: string | null;
}

export class BirthRequestSummaryDto {
  @ApiProperty() registrationId!: string;
  @ApiProperty({ enum: ['DRAFT_UNSUBMITTED', 'SUBMITTED', 'AWAITING_RECONFIRMATION', 'CONFIRMED'] }) status!: string;
  @ApiProperty({ enum: ['PORTAL', 'COMMUNE_OFFICE'] }) channel!: string;
  @ApiProperty() noticeRef!: string;
  @ApiProperty() birthDate!: string;
  @ApiProperty({ type: ChildNameDto }) child!: ChildNameDto;
  @ApiProperty({ type: ReceivingCommuneDto }) commune!: ReceivingCommuneDto;
  @ApiProperty() requestedByYou!: boolean;
  @ApiProperty({ type: String, nullable: true }) kidc!: string | null;
  @ApiProperty() requestedAt!: string;
  @ApiProperty() updatedAt!: string;
}

export class BirthRequestsDto {
  @ApiProperty({ type: [BirthRequestSummaryDto] }) requests!: BirthRequestSummaryDto[];
}

export class AutoCheckDto {
  @ApiProperty({ enum: ['NOTICE_VALID_AT_MOH', 'IDS_VALID_AT_GDI', 'WITHIN_30_DAYS', 'NO_DUPLICATE', 'MARRIAGE_RECORD'] }) code!: string;
  @ApiProperty({ enum: ['PASS', 'FAIL', 'SKIPPED'] }) status!: string;
  @ApiProperty() detail!: string;
}

/** A birth waiting for this person's confirmation (paper certificates and declarations). */
export class ConfirmationItemDto {
  @ApiProperty() registrationId!: string;
  @ApiProperty({ enum: ['PENDING', 'CONFIRMED'] }) status!: string;
  @ApiProperty() childNameKh!: string;
  @ApiProperty() childNameEn!: string;
  @ApiProperty() gender!: string;
  @ApiProperty() dob!: string;
  @ApiProperty({ type: String, nullable: true }) placeOfBirth!: string | null;
  @ApiProperty({ enum: ['PARENT', 'SUBJECT'] }) confirmerRole!: string;
  @ApiProperty({ type: String, nullable: true }) kidc!: string | null;
  @ApiProperty() createdAt!: string;
}

export class ConfirmationListDto {
  @ApiProperty({ type: [ConfirmationItemDto] }) confirmations!: ConfirmationItemDto[];
}

/** The signed-in person's own card (CamDigiKey app and citizen portal); null before a first card. */
export class MyIdCardDto {
  @ApiProperty({ type: NationalIdCardDto, nullable: true }) card!: NationalIdCardDto | null;
}
