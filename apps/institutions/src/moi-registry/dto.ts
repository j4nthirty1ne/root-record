import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { ALL_CORRECTION_TYPES } from '@rr/shared';
import { IsIn, IsISO8601, IsNotEmpty, IsObject, IsOptional, IsString, Matches } from 'class-validator';

const NID = /^\d{9}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Sent by MOH (through the gateway) for each hospital birth. */
export class CreateDraftDto {
  @ApiProperty({ description: 'MOH notification id' }) @IsString() @IsNotEmpty() notificationId!: string;
  @ApiProperty({ example: 'H-PP-001' }) @IsString() @IsNotEmpty() hospitalId!: string;
  @ApiProperty({ example: '100000001' }) @Matches(NID) motherNid!: string;
  @ApiPropertyOptional({ example: '100000002' }) @IsOptional() @Matches(NID) fatherNid?: string;
  @ApiProperty({ enum: ['M', 'F'] }) @IsIn(['M', 'F']) childSex!: 'M' | 'F';
  @ApiProperty({ example: '2026-11-25T01:30:00.000Z' }) @IsISO8601() birthAt!: string;
  @ApiProperty({ example: '120202', description: 'Commune code of the place of birth' }) @Matches(/^\d{6}$/) placeCode!: string;
  @ApiProperty({ example: 'កែវ សុវណ្ណ' }) @IsString() @IsNotEmpty() proposedNameKh!: string;
  @ApiProperty({ example: 'KEO SOVANN' }) @IsString() @IsNotEmpty() proposedNameLatin!: string;
}

/** Clerk edits to a draft. Every edit is validated; errors block the save. */
export class UpdateDraftDto {
  @ApiPropertyOptional() @IsOptional() @IsString() nameKh?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() nameLatin?: string;
  @ApiPropertyOptional({ enum: ['M', 'F'] }) @IsOptional() @IsString() sex?: string;
  @ApiPropertyOptional({ example: '2026-11-25' }) @IsOptional() @Matches(DATE) dateOfBirth?: string;
  @ApiPropertyOptional({ example: '12' }) @IsOptional() @Matches(/^\d{2}$/) provinceCode?: string;
  @ApiPropertyOptional({ example: '1201' }) @IsOptional() @Matches(/^\d{4}$/) districtCode?: string;
  @ApiPropertyOptional({ example: '120101' }) @IsOptional() @Matches(/^\d{6}$/) communeCode?: string;
  @ApiPropertyOptional({ example: '120202' }) @IsOptional() @Matches(/^\d{6}$/) placeOfBirthCode?: string;
  @ApiPropertyOptional() @IsOptional() @Matches(NID) fatherNid?: string;
}

export class ParentConfirmDto {
  @ApiProperty({ description: 'NID of the confirming parent (must be the mother or father on the draft)', example: '100000001' })
  @Matches(NID)
  confirmedByNid!: string;
}

export class CorrectionDto {
  @ApiProperty({
    description: `One of: ${ALL_CORRECTION_TYPES.join(', ')}. Anything else → COURT_ORDER_REQUIRED.`,
    example: 'NAME_LATIN_SPELLING',
  })
  @IsString()
  @IsNotEmpty()
  type!: string;

  @ApiPropertyOptional({ type: 'object', additionalProperties: { type: 'string', nullable: true }, example: { nameLatin: 'TEP CHANMONY' } })
  @IsOptional()
  @IsObject()
  changes?: Record<string, unknown>;

  @ApiProperty({ example: 'Spelling error on the original certificate' }) @IsString() @IsNotEmpty() reason!: string;
  @ApiProperty({ example: 'CLERK-120202-01' }) @IsString() @IsNotEmpty() requestedBy!: string;
}
