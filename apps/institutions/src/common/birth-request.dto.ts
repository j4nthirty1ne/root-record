import { ApiPropertyOptional } from '@nestjs/swagger';
import { Allow, IsOptional, IsString, Matches } from 'class-validator';

/**
 * What the parent fills in: the child's name, and the father's ID number when the notice has none. The other keys are
 * accepted only to be refused with their owner (FIELD_OWNED_BY_MOH / FIELD_OWNED_BY_GDI).
 */
export class BirthRequestFillDto {
  @ApiPropertyOptional({ example: 'កែវ' }) @IsOptional() @IsString() lastNameKh?: string;
  @ApiPropertyOptional({ example: 'សុវណ្ណ' }) @IsOptional() @IsString() firstNameKh?: string;
  @ApiPropertyOptional({ example: 'KEO' }) @IsOptional() @IsString() lastNameEn?: string;
  @ApiPropertyOptional({ example: 'SOVANN' }) @IsOptional() @IsString() firstNameEn?: string;
  @ApiPropertyOptional({ example: '100000002', description: 'Only when the hospital notice has no father; empty string removes it' })
  @IsOptional()
  @Matches(/^(\d{9})?$/)
  fatherIdNumber?: string;
  @ApiPropertyOptional({ description: 'Refused: hospital data (MOH)' }) @IsOptional() @Allow() gender?: unknown;
  @ApiPropertyOptional({ description: 'Refused: hospital data (MOH)' }) @IsOptional() @Allow() dob?: unknown;
  @ApiPropertyOptional({ description: 'Refused: hospital data (MOH)' }) @IsOptional() @Allow() birthAt?: unknown;
  @ApiPropertyOptional({ description: 'Refused: hospital data (MOH)' }) @IsOptional() @Allow() childGender?: unknown;
  @ApiPropertyOptional({ description: 'Refused: hospital data (MOH)' }) @IsOptional() @Allow() birthWeightGrams?: unknown;
  @ApiPropertyOptional({ description: 'Refused: hospital data (MOH)' }) @IsOptional() @Allow() placeOfDelivery?: unknown;
  @ApiPropertyOptional({ description: 'Refused: identity data (GDI)' }) @IsOptional() @Allow() mother?: unknown;
  @ApiPropertyOptional({ description: 'Refused: identity data (GDI)' }) @IsOptional() @Allow() father?: unknown;
  @ApiPropertyOptional({ description: 'Refused: comes with the hospital notice' }) @IsOptional() @Allow() motherIdNumber?: unknown;
}

