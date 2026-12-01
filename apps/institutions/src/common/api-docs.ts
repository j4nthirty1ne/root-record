import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

/** Shared response shapes used in Swagger so the frontend client (openapi-typescript) is fully typed. */
export const OBJ = { type: 'object', additionalProperties: true } as const;

export class ErrorBodyDto {
  @ApiProperty({ example: 'CONSENT_REQUIRED' }) error!: string;
  @ApiProperty() message!: string;
  @ApiPropertyOptional(OBJ) details?: Record<string, unknown>;
  @ApiPropertyOptional() requestId?: string;
}

export class PlaceOfBirthDto {
  @ApiProperty() provinceCode!: string;
  @ApiProperty() districtCode!: string;
  @ApiProperty() communeCode!: string;
  @ApiProperty({ type: String, nullable: true }) hospitalId!: string | null;
  @ApiProperty() label!: string;
}

export class ParentNameDto {
  @ApiProperty({ enum: ['MOTHER', 'FATHER'] }) relationship!: 'MOTHER' | 'FATHER';
  @ApiProperty() nameKh!: string;
  @ApiProperty() nameLatin!: string;
}

export class ParentNidDto {
  @ApiProperty({ enum: ['MOTHER', 'FATHER'] }) relationship!: 'MOTHER' | 'FATHER';
  @ApiProperty() nid!: string;
}

/** A root record as released through CamDX — every field optional because minimisation may strip it. */
export class PartialRecordDto {
  @ApiPropertyOptional() rootRecordId?: string;
  @ApiPropertyOptional() nameKh?: string;
  @ApiPropertyOptional() nameLatin?: string;
  @ApiPropertyOptional({ example: '2020-10-11' }) dateOfBirth?: string;
  @ApiPropertyOptional({ enum: ['M', 'F'] }) sex?: 'M' | 'F';
  @ApiPropertyOptional() lunarDateOfBirth?: string;
  @ApiPropertyOptional({ type: PlaceOfBirthDto }) placeOfBirth?: PlaceOfBirthDto;
  @ApiPropertyOptional({ type: [ParentNameDto] }) parents?: ParentNameDto[];
  @ApiPropertyOptional({ type: [ParentNidDto] }) parentNids?: ParentNidDto[];
  @ApiPropertyOptional() nationality?: string;
}

export class RootRecordDto {
  @ApiProperty() rootRecordId!: string;
  @ApiProperty() nameKh!: string;
  @ApiProperty() nameLatin!: string;
  @ApiProperty() dateOfBirth!: string;
  @ApiProperty({ enum: ['M', 'F'] }) sex!: 'M' | 'F';
  @ApiProperty() lunarDateOfBirth!: string;
  @ApiProperty({ type: PlaceOfBirthDto }) placeOfBirth!: PlaceOfBirthDto;
  @ApiProperty({ type: [ParentNameDto] }) parents!: ParentNameDto[];
  @ApiProperty({ type: [ParentNidDto] }) parentNids!: ParentNidDto[];
  @ApiProperty() nationality!: string;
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
