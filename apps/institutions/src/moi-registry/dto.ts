import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { ALL_CORRECTION_TYPES, COURT_ONLY_CORRECTION_TYPES, HEIGHT_CM_RANGE } from '@rr/shared';
import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsInt, IsISO8601, IsNotEmpty, IsObject, IsOptional, IsString, Matches, Max, MaxLength, Min, ValidateNested } from 'class-validator';
import { AdminCodesDto } from '../common/admin-codes.dto';

const NID = /^\d{9}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
/** Admin-area code (Ministry of Planning 2023 list); whether it exists is checked by validation. */
const AREA = /^\d{1,12}$/;

/** ទីកន្លែងសម្រាល: where the baby was delivered. Shown to the clerk only — never copied into the birth record. */
export class PlaceOfDeliveryInDto {
  @ApiProperty({ example: 'H-PP-001' }) @IsString() @IsNotEmpty() hospitalId!: string;
  @ApiProperty({ example: '12020203', description: 'Village code of the hospital' }) @Matches(AREA) villageCode!: string;
}

/** A hospital birth notice as MoI pulls it from MoH (findBirthNotices) when a parent asks. The hospital name is not sent. */
export class CreateDraftDto {
  @ApiProperty({ description: 'MOH notification id' }) @IsString() @IsNotEmpty() notificationId!: string;
  @ApiProperty({ example: '100000001' }) @Matches(NID) motherIdNumber!: string;
  @ApiPropertyOptional({ example: '100000002' }) @IsOptional() @Matches(NID) fatherIdNumber?: string;
  @ApiProperty({ enum: ['M', 'F'] }) @IsIn(['M', 'F']) gender!: 'M' | 'F';
  @ApiProperty({ example: '2026-11-25T01:30:00.000Z' }) @IsISO8601() birthAt!: string;
  @ApiProperty({
    type: AdminCodesDto,
    description:
      'ទីលំនៅអចិន្ត្រៃយ៍របស់ឪពុកម្តាយ. The draft goes to this commune/sangkat (which issues the record); it becomes the place of birth and the residence at birth.',
  })
  @ValidateNested()
  @Type(() => AdminCodesDto)
  parentsResidence!: AdminCodesDto;
  @ApiProperty({ type: PlaceOfDeliveryInDto }) @ValidateNested() @Type(() => PlaceOfDeliveryInDto) placeOfDelivery!: PlaceOfDeliveryInDto;
  @ApiProperty({ example: 'កែវ' }) @IsString() @IsNotEmpty() lastNameKh!: string;
  @ApiProperty({ example: 'សុវណ្ណ' }) @IsString() @IsNotEmpty() firstNameKh!: string;
  @ApiProperty({ example: 'KEO' }) @IsString() @IsNotEmpty() lastNameEn!: string;
  @ApiProperty({ example: 'SOVANN' }) @IsString() @IsNotEmpty() firstNameEn!: string;
}

/** In Cambodia send `code` (village code; names are filled from the list). Abroad send `country` + free-text names and `code: null`. */
export class PlaceInputDto {
  @ApiPropertyOptional({ type: String, nullable: true, example: '12020203' }) @IsOptional() @Matches(AREA) code?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsString() village?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() commune?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() district?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() province?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() country?: string;
}

/** Clerk edits to one parent (merged into what is on the draft). */
export class ParentPatchDto {
  @ApiPropertyOptional() @IsOptional() @IsString() lastNameKh?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() firstNameKh?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() lastNameEn?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() firstNameEn?: string;
  @ApiPropertyOptional({ example: 'KHM' }) @IsOptional() @IsString() nationality?: string;
  @ApiPropertyOptional({ example: '1995-03-12' }) @IsOptional() @Matches(DATE) dob?: string;
  @ApiPropertyOptional({ type: PlaceInputDto }) @IsOptional() @ValidateNested() @Type(() => PlaceInputDto) placeOfBirth?: PlaceInputDto;
  @ApiPropertyOptional({ description: 'Setting a new ID number re-fills the parent from the national ID register' })
  @IsOptional()
  @Matches(NID)
  idNumber?: string;
}

/** Clerk edits to a draft. Every edit is validated; errors block the save. */
/** Citizen portal, through CamDigiKey: the parent asks for the birth certificate. */
export class BirthRequestBodyDto {
  @ApiProperty({ example: '100000004', description: 'The parent’s ID number, as CamDigiKey vouches for it (never from the browser)' })
  @Matches(NID)
  requesterNid!: string;
}

/** Citizen portal, through CamDigiKey: the parent fixes the child's names while the commune has not sent it yet. */
export class BirthRequestNamesDto extends BirthRequestBodyDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @IsNotEmpty() lastNameKh?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @IsNotEmpty() firstNameKh?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @IsNotEmpty() lastNameEn?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @IsNotEmpty() firstNameEn?: string;
}

export class UpdateDraftDto {
  @ApiPropertyOptional() @IsOptional() @IsString() lastNameKh?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() firstNameKh?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() lastNameEn?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() firstNameEn?: string;
  @ApiPropertyOptional({ enum: ['M', 'F'] }) @IsOptional() @IsString() gender?: string;
  @ApiPropertyOptional({ example: '2026-11-25' }) @IsOptional() @Matches(DATE) dob?: string;
  @ApiPropertyOptional({ example: 'KHM' }) @IsOptional() @IsString() nationality?: string;
  @ApiPropertyOptional({ example: '12' }) @IsOptional() @Matches(AREA) provinceCode?: string;
  @ApiPropertyOptional({ example: '1201' }) @IsOptional() @Matches(AREA) districtCode?: string;
  @ApiPropertyOptional({ example: '120101' }) @IsOptional() @Matches(AREA) communeCode?: string;
  @ApiPropertyOptional({ example: '12010101', description: 'Village code of the residence at birth' }) @IsOptional() @Matches(AREA) residenceVillageCode?: string;
  @ApiPropertyOptional({ example: '12020203', description: 'Village code of the place of birth' }) @IsOptional() @Matches(AREA) placeOfBirthCode?: string;
  @ApiPropertyOptional({ type: ParentPatchDto }) @IsOptional() @ValidateNested() @Type(() => ParentPatchDto) mother?: ParentPatchDto;
  @ApiPropertyOptional({ type: ParentPatchDto }) @IsOptional() @ValidateNested() @Type(() => ParentPatchDto) father?: ParentPatchDto;
}

const COMMUNE = /^\d{6}$/;

/** The entry printed on an existing paper birth certificate (សំបុត្រកំណើត): kept as is on the digital record. */
export class PaperEntryDto {
  @ApiProperty({
    enum: ['BIRTH_CERTIFICATE', 'BIRTH_CONFIRMATION'],
    description: 'Birth certificate, or (records before 2025) a birth confirmation certificate',
  })
  @IsIn(['BIRTH_CERTIFICATE', 'BIRTH_CONFIRMATION'])
  legacyType!: 'BIRTH_CERTIFICATE' | 'BIRTH_CONFIRMATION';
  @ApiProperty({ example: '03/2019', description: 'Register book number, as printed' }) @IsString() @IsNotEmpty() @MaxLength(20) registerBookNo!: string;
  @ApiProperty({ example: '0157', description: 'Certificate / entry number, as printed' }) @IsString() @IsNotEmpty() @MaxLength(20) certificateNo!: string;
  @ApiProperty({ example: '2019-05-20', description: 'Registration date, as printed' }) @Matches(DATE) registeredAt!: string;
  @ApiProperty({ example: 'ហេង សុខា', description: 'Name of the chief who signed the certificate' }) @IsString() @IsNotEmpty() @MaxLength(80) registrarName!: string;
}

/** The issuing commune's check of its own register book. */
export class RegisterBookCheckDto {
  @ApiProperty({ description: 'The clerk found the entry in the commune’s register book' }) @IsBoolean() checked!: boolean;
  @ApiPropertyOptional({ example: '0157', description: 'Entry number found in the register book (must be the certificate number)' })
  @IsOptional()
  @IsString()
  @MaxLength(20)
  entryNo?: string;
  @ApiPropertyOptional({ example: 'Entry found, page 42' }) @IsOptional() @IsString() @MaxLength(200) note?: string;
}

/** [clerk] The issuing commune checks its register book for a paper certificate draft. */
export class VerifyRegisterBookDto extends RegisterBookCheckDto {
  @ApiProperty({ example: '120101', description: 'Commune/sangkat of the clerk doing the check: only the issuing commune can verify' })
  @Matches(COMMUNE)
  actingCommuneCode!: string;
}

/** What the clerk enters for a draft started at the commune (paper certificate or declaration): child, residence, parents. */
export class ClerkDraftDto {
  @ApiProperty({ example: 'កែវ' }) @IsString() @IsNotEmpty() lastNameKh!: string;
  @ApiProperty({ example: 'សុវណ្ណ' }) @IsString() @IsNotEmpty() firstNameKh!: string;
  @ApiProperty({ example: 'KEO' }) @IsString() @IsNotEmpty() lastNameEn!: string;
  @ApiProperty({ example: 'SOVANN' }) @IsString() @IsNotEmpty() firstNameEn!: string;
  @ApiProperty({ enum: ['M', 'F'] }) @IsIn(['M', 'F']) gender!: 'M' | 'F';
  @ApiProperty({ example: '2019-05-12' }) @Matches(DATE) dob!: string;
  @ApiProperty({
    type: AdminCodesDto,
    description: 'Residence at birth (the parents’ permanent residence). It is the place of birth on the certificate, and its commune/sangkat keeps the record.',
  })
  @ValidateNested()
  @Type(() => AdminCodesDto)
  residenceAtBirth!: AdminCodesDto;
  @ApiProperty({ type: ParentPatchDto, description: 'With an ID number the mother is filled from the national ID register' })
  @ValidateNested()
  @Type(() => ParentPatchDto)
  mother!: ParentPatchDto;
  @ApiPropertyOptional({ type: ParentPatchDto }) @IsOptional() @ValidateNested() @Type(() => ParentPatchDto) father?: ParentPatchDto;
  @ApiPropertyOptional({ example: '100000010', description: 'The person’s own national ID card number. From 15, with it, only they confirm in CamDigiKey' })
  @IsOptional()
  @Matches(NID)
  subjectIdNumber?: string;
}

/**
 * [clerk] Digitise an existing paper birth certificate for a child born before the system. Only the issuing commune
 * can check its register book; without a matching check the draft is NEEDS_VERIFICATION and cannot be sent for
 * confirmation. Then the same path as a hospital draft.
 */
export class CreatePaperDraftDto extends ClerkDraftDto {
  @ApiProperty({ type: PaperEntryDto }) @ValidateNested() @Type(() => PaperEntryDto) paper!: PaperEntryDto;
  @ApiProperty({ example: '120101', description: 'Commune/sangkat of the clerk entering it (may differ from the issuing commune)' })
  @Matches(COMMUNE)
  actingCommuneCode!: string;
  @ApiPropertyOptional({ type: RegisterBookCheckDto, description: 'Only counts when the clerk is at the issuing commune' })
  @IsOptional()
  @ValidateNested()
  @Type(() => RegisterBookCheckDto)
  registerBookCheck?: RegisterBookCheckDto;
  @ApiPropertyOptional({ example: '12010103', description: 'Village code of the place of birth as printed; defaults to the residence at birth' })
  @IsOptional()
  @Matches(AREA)
  placeOfBirthCode?: string;
}

export class VillageChiefStatementDto {
  @ApiProperty({ example: 'សុខ ពិសិដ្ឋ', description: 'Name of the village chief who confirms the birth' }) @IsString() @IsNotEmpty() @MaxLength(80) name!: string;
  @ApiProperty({ example: '2026-12-08', description: 'Date of the chief’s statement' }) @Matches(DATE) statementDate!: string;
}

export class WitnessDto {
  @ApiProperty({ example: '100000004', description: 'National ID number' }) @Matches(NID) nid!: string;
  @ApiProperty({ enum: ['THUMBPRINT', 'CAMDIGIKEY'], description: 'How the witness confirmed: thumbprint on the form, or in CamDigiKey' })
  @IsIn(['THUMBPRINT', 'CAMDIGIKEY'])
  confirmedBy!: 'THUMBPRINT' | 'CAMDIGIKEY';
}

/** Where the child was actually born: evidence only, never on the record (the place of birth is the residence). */
export class ActualBirthPlaceDto {
  @ApiPropertyOptional({ example: '12010103', description: 'Village code, when in Cambodia' }) @IsOptional() @Matches(AREA) villageCode?: string;
  @ApiPropertyOptional({ example: 'At home, house 12, street 308' }) @IsOptional() @IsString() @MaxLength(200) detail?: string;
}

/**
 * Evidence for a birth with no hospital notice (based on the MoI civil registration handbook and 2024 GDI guidance —
 * verify with GDI). Within 30 days: a village chief statement or 2 witnesses. Later: 2 witnesses, a village chief
 * statement and the reason for the late registration. No court decision is needed to register late.
 */
export class DeclarationEvidenceDto {
  @ApiPropertyOptional({ type: [WitnessDto] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(2)
  @ValidateNested({ each: true })
  @Type(() => WitnessDto)
  witnesses?: WitnessDto[];
  @ApiPropertyOptional({ type: VillageChiefStatementDto }) @IsOptional() @ValidateNested() @Type(() => VillageChiefStatementDto) villageChief?: VillageChiefStatementDto;
  @ApiPropertyOptional({ example: 'Born at home during the rainy season; the family lived far from the commune office', description: 'Required when declared more than 30 days after the birth' })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  lateReason?: string;
  @ApiPropertyOptional({ type: ActualBirthPlaceDto }) @IsOptional() @ValidateNested() @Type(() => ActualBirthPlaceDto) birthPlace?: ActualBirthPlaceDto;
}

/** [clerk] Declare a birth that has no hospital notice: a child born at home, or one never registered. */
export class CreateDeclarationDto extends ClerkDraftDto {
  @ApiProperty({ enum: ['HOME', 'HEALTH_FACILITY', 'OTHER'], description: 'Where the child was born (evidence only, never on the record)' })
  @IsIn(['HOME', 'HEALTH_FACILITY', 'OTHER'])
  birthSetting!: 'HOME' | 'HEALTH_FACILITY' | 'OTHER';
  @ApiProperty({ type: DeclarationEvidenceDto }) @ValidateNested() @Type(() => DeclarationEvidenceDto) declaration!: DeclarationEvidenceDto;
}

export class ParentConfirmDto {
  @ApiProperty({ description: 'NID of the confirming parent (must be the mother or father on the draft)', example: '100000001' })
  @Matches(NID)
  confirmedByNid!: string;
}

/**
 * Sent by GDI (through the gateway) once the photo and fingerprints are taken: only what was measured at the counter.
 * Names, date and place of birth come from the root record, and the address from the registered residence.
 */
export class RegisterNationalIdDto {
  @ApiProperty({ example: 168, minimum: HEIGHT_CM_RANGE.min, maximum: HEIGHT_CM_RANGE.max, description: 'កំពស់, in cm' })
  @IsInt()
  @Min(HEIGHT_CM_RANGE.min)
  @Max(HEIGHT_CM_RANGE.max)
  heightCm!: number;

  @ApiPropertyOptional({ example: 'ប្រជ្រុយ ០,២ស.ម ក្រោមត្រចៀកស្តាំ', maxLength: 120, description: 'ភិនភាគ: visible marks (mole, scar…), if any' })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  distinguishingMarks?: string;
}

export class CorrectionDto {
  @ApiProperty({
    description:
      `One of the 9 administrative types: ${ALL_CORRECTION_TYPES.join(', ')}; or, with courtDecisionNo, a court-only type: ` +
      `${COURT_ONLY_CORRECTION_TYPES.join(', ')}. Anything else, or a change beyond a type's limits without courtDecisionNo → COURT_ORDER_REQUIRED.`,
    example: 'NAME_LATIN_SPELLING',
  })
  @IsString()
  @IsNotEmpty()
  type!: string;

  @ApiPropertyOptional({ type: 'object', additionalProperties: { type: 'string', nullable: true }, example: { firstNameEn: 'CHANMONY' } })
  @IsOptional()
  @IsObject()
  changes?: Record<string, unknown>;

  @ApiPropertyOptional({
    example: '១២៣/២០២៦',
    maxLength: 60,
    description:
      'Number of the court decision that orders this change. Needed for a change beyond what a commune may correct (a new name, ' +
      'a date of birth moved by more than 31 days, another parent): without it that change is refused with COURT_ORDER_REQUIRED. ' +
      '3–40 characters with at least one digit.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(60)
  courtDecisionNo?: string;

  @ApiProperty({ example: 'Spelling error on the original certificate' }) @IsString() @IsNotEmpty() reason!: string;
  @ApiProperty({ example: 'CLERK-120202-01' }) @IsString() @IsNotEmpty() requestedBy!: string;
}
