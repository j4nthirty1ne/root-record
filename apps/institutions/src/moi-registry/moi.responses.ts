import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { OBJ, ParentRecordDto, PlaceDto, ResidenceDto, RootRecordDto } from '../common/api-docs';

export class ValidationIssueDto {
  @ApiProperty({ example: 'GENDER_MISMATCH_HOSPITAL' }) code!: string;
  @ApiProperty({ enum: ['ERROR', 'WARNING'] }) severity!: 'ERROR' | 'WARNING';
  @ApiProperty({ example: 'gender', description: 'Field path, e.g. firstNameEn or mother.dob' }) field!: string;
  @ApiProperty({ example: 'GENDER' }) errorType!: string;
  @ApiProperty() message!: string;
  @ApiPropertyOptional({ nullable: true }) details?: unknown;
}

export class DraftFieldsDto {
  @ApiProperty() lastNameKh!: string;
  @ApiProperty() firstNameKh!: string;
  @ApiProperty() lastNameEn!: string;
  @ApiProperty() firstNameEn!: string;
  @ApiProperty({ enum: ['M', 'F'] }) gender!: string;
  @ApiProperty() dob!: string;
  @ApiProperty({ type: String, nullable: true }) lunarDob!: string | null;
  @ApiProperty() nationality!: string;
  @ApiProperty({ description: 'Commune code of the place of birth' }) placeOfBirthCode!: string;
  @ApiProperty() pobVillage!: string;
  @ApiProperty() provinceCode!: string;
  @ApiProperty() districtCode!: string;
  @ApiProperty() communeCode!: string;
  @ApiProperty() residenceVillage!: string;
  @ApiProperty({ type: ParentRecordDto }) mother!: ParentRecordDto;
  @ApiProperty({ type: ParentRecordDto, nullable: true }) father!: ParentRecordDto | null;
}

export class NotifiedDto {
  @ApiProperty() gender!: string;
  @ApiProperty() birthDate!: string;
  @ApiProperty() placeCode!: string;
}

export class RegistrationDto {
  @ApiProperty() registrationId!: string;
  @ApiProperty({ enum: ['DRAFT', 'AWAITING_PARENT', 'CONFIRMED'] }) status!: string;
  @ApiProperty({ type: String, nullable: true }) notificationRef!: string | null;
  @ApiProperty({ type: DraftFieldsDto }) fields!: DraftFieldsDto;
  @ApiProperty({ type: PlaceDto, description: 'Place of birth resolved to names' }) placeOfBirth!: PlaceDto;
  @ApiProperty({ type: ResidenceDto, description: 'Residence at birth resolved to names' }) residenceAtBirth!: ResidenceDto;
  @ApiProperty({ type: NotifiedDto, nullable: true }) notified!: NotifiedDto | null;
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

export class CertificateDto {
  @ApiProperty({ type: RootRecordDto }) record!: RootRecordDto;
  @ApiProperty() version!: number;
  @ApiProperty() issueDate!: string;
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

export class VerifyResultDto {
  @ApiProperty() valid!: boolean;
  @ApiPropertyOptional({ example: 'SIGNATURE_INVALID' }) reason?: string;
  @ApiPropertyOptional() document?: string;
  @ApiPropertyOptional({ type: VerifyCommuneDto }) issuingCommune?: VerifyCommuneDto;
  @ApiPropertyOptional() issueDate?: string;
}

export class AdminAreaDto {
  @ApiProperty() code!: string;
  @ApiProperty({ enum: ['PROVINCE', 'DISTRICT', 'COMMUNE'] }) level!: string;
  @ApiProperty() nameKh!: string;
  @ApiProperty() nameEn!: string;
  @ApiProperty({ type: String, nullable: true }) parentCode!: string | null;
  @ApiProperty({ type: String, nullable: true }) registrarName!: string | null;
}

export class CitizenSummaryDto {
  @ApiProperty() nid!: string;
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
}

export class ChildrenDto {
  @ApiProperty() parentNid!: string;
  @ApiProperty({ type: [ChildDto] }) children!: ChildDto[];
}
