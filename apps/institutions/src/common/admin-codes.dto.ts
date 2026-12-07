import { ApiProperty } from '@nestjs/swagger';
import type { AdminCodes } from '@rr/shared';
import { Matches } from 'class-validator';

/** A village with its commune, district and province: Ministry of Planning codes (2 / 4 / 6 / 8 digits). */
export class AdminCodesDto implements AdminCodes {
  @ApiProperty({ example: '12' }) @Matches(/^\d{2}$/) provinceCode!: string;
  @ApiProperty({ example: '1201' }) @Matches(/^\d{4}$/) districtCode!: string;
  @ApiProperty({ example: '120101', description: 'Commune / sangkat' }) @Matches(/^\d{6}$/) communeCode!: string;
  @ApiProperty({ example: '12010103' }) @Matches(/^\d{8}$/) villageCode!: string;
}

/** The commune/sangkat a birth notice is addressed to (the parents' residence); it issues the record. */
export class ReceivingCommuneDto {
  @ApiProperty({ example: '120101' }) code!: string;
  @ApiProperty({ example: 'សង្កាត់ទន្លេបាសាក់' }) nameKh!: string;
  @ApiProperty({ example: 'Tonle Basak' }) nameEn!: string;
}
