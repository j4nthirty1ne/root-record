import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { OBJ, RootRecordDto } from '../common/api-docs';

export class ValidationIssueDto {
  @ApiProperty({ example: 'SEX_MISMATCH_HOSPITAL' }) code!: string;
  @ApiProperty({ enum: ['ERROR', 'WARNING'] }) severity!: 'ERROR' | 'WARNING';
  @ApiProperty({ example: 'sex' }) field!: string;
  @ApiProperty({ example: 'SEX' }) errorType!: string;
  @ApiProperty() message!: string;
  @ApiPropertyOptional({ nullable: true }) details?: unknown;
}

export class DraftFieldsDto {
  @ApiProperty() nameKh!: string;
  @ApiProperty() nameLatin!: string;
  @ApiProperty() sex!: string;
  @ApiProperty() dateOfBirth!: string;
  @ApiProperty() lunarDateOfBirth!: string;
  @ApiProperty() provinceCode!: string;
  @ApiProperty() districtCode!: string;
  @ApiProperty() communeCode!: string;
  @ApiProperty() placeOfBirthCode!: string;
  @ApiProperty() motherNid!: string;
  @ApiProperty({ type: String, nullable: true }) fatherNid!: string | null;
}

export class NotifiedDto {
  @ApiProperty() sex!: string;
  @ApiProperty() birthDate!: string;
  @ApiProperty() placeCode!: string;
}

export class RegistrationDto {
  @ApiProperty() registrationId!: string;
  @ApiProperty({ enum: ['DRAFT', 'AWAITING_PARENT', 'CONFIRMED'] }) status!: string;
  @ApiProperty({ type: String, nullable: true }) notificationRef!: string | null;
  @ApiProperty({ type: String, nullable: true }) hospitalId!: string | null;
  @ApiProperty({ type: DraftFieldsDto }) fields!: DraftFieldsDto;
  @ApiProperty({ type: NotifiedDto, nullable: true }) notified!: NotifiedDto | null;
  @ApiProperty({ type: [ValidationIssueDto] }) issues!: ValidationIssueDto[];
  @ApiProperty({ type: String, nullable: true }) rootRecordId!: string | null;
  @ApiProperty() createdAt!: string;
  @ApiProperty() updatedAt!: string;
}

export class ValidateResultDto {
  @ApiProperty() valid!: boolean;
  @ApiProperty() saved!: boolean;
  @ApiProperty({ type: [ValidationIssueDto] }) issues!: ValidationIssueDto[];
}

export class ConfirmResultDto {
  @ApiProperty() rootRecordId!: string;
  @ApiProperty() status!: string;
  @ApiProperty() issuedAt!: string;
  @ApiProperty() qrToken!: string;
  @ApiProperty() verifyUrl!: string;
  @ApiProperty({ type: [ValidationIssueDto] }) warnings!: ValidationIssueDto[];
  @ApiProperty({ type: RootRecordDto }) record!: RootRecordDto;
}

export class RecordSummaryDto {
  @ApiProperty() rootRecordId!: string;
  @ApiProperty() nameKh!: string;
  @ApiProperty() nameLatin!: string;
  @ApiProperty() sex!: string;
  @ApiProperty() dateOfBirth!: string;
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
  @ApiProperty() issuedAt!: string;
  @ApiProperty() issueDate!: string;
  @ApiProperty({ type: IssuingCommuneDto }) issuingCommune!: IssuingCommuneDto;
  @ApiProperty() qrToken!: string;
  @ApiProperty() verifyUrl!: string;
}

export class CorrectionResultDto {
  @ApiProperty() dryRun!: boolean;
  @ApiProperty() rootRecordId!: string;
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
  @ApiProperty() rootRecordId!: string;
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
}

export class CitizenSummaryDto {
  @ApiProperty() nid!: string;
  @ApiProperty() nameKh!: string;
  @ApiProperty() nameLatin!: string;
}

export class ChildDto {
  @ApiProperty() rootRecordId!: string;
  @ApiProperty() nameKh!: string;
  @ApiProperty() nameLatin!: string;
  @ApiProperty() sex!: string;
  @ApiProperty() dateOfBirth!: string;
  @ApiProperty() lunarDateOfBirth!: string;
  @ApiProperty({ enum: ['MOTHER', 'FATHER'] }) relationship!: string;
  @ApiProperty() issuedAt!: string;
  @ApiProperty() qrToken!: string;
}

export class ChildrenDto {
  @ApiProperty() parentNid!: string;
  @ApiProperty({ type: [ChildDto] }) children!: ChildDto[];
}
