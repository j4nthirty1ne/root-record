import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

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

export class FieldChangeDto {
  @ApiProperty() field!: string;
  @ApiProperty({ nullable: true }) oldValue!: unknown;
  @ApiProperty({ nullable: true }) newValue!: unknown;
  @ApiProperty() correctionType!: string;
  @ApiProperty() sourceEventId!: string;
  @ApiPropertyOptional() at?: string;
  @ApiPropertyOptional() createdAt?: string;
}
