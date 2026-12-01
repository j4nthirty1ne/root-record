import { Controller, Get, Query } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsInt, IsOptional, IsString, Max, Min } from 'class-validator';
import { AuditService } from './audit.service';

class AuditQuery {
  @ApiPropertyOptional({ description: 'Subject rootRecordId (family view)', example: 'KH-120101-2020-000001' })
  @IsOptional()
  @IsString()
  subject?: string;

  @ApiPropertyOptional({ description: 'Filter by client id substring, e.g. MOEYS' })
  @IsOptional()
  @IsString()
  client?: string;

  @ApiPropertyOptional({ default: 200 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(1000)
  limit?: number;
}

export class AuditRowDto {
  @ApiProperty() id!: string;
  @ApiProperty() requestId!: string;
  @ApiProperty() client!: string;
  @ApiProperty() service!: string;
  @ApiProperty({ type: String, nullable: true }) subjectRootRecordId!: string | null;
  @ApiProperty({ type: [String] }) fieldsReturned!: string[];
  @ApiProperty({ type: [String] }) fieldsRequested!: string[];
  @ApiProperty({ type: [String] }) fieldsStripped!: string[];
  @ApiProperty({ type: String, nullable: true }) consentId!: string | null;
  @ApiProperty({ type: String, nullable: true }) purpose!: string | null;
  @ApiProperty() status!: string;
  @ApiProperty() httpStatus!: number;
  @ApiProperty({ type: String, nullable: true }) detail!: string | null;
  @ApiProperty() kind!: string;
  @ApiProperty({ type: String, nullable: true }) providerMember!: string | null;
  @ApiProperty({ type: String, format: 'date-time' }) createdAt!: string;
}

@ApiTags('audit')
@Controller('audit')
export class AuditController {
  constructor(private readonly audit: AuditService) {}

  @Get()
  @ApiOperation({ summary: 'Audit trail — every gateway access and event delivery, oldest first' })
  @ApiOkResponse({ type: [AuditRowDto] })
  list(@Query() q: AuditQuery) {
    return this.audit.list(q);
  }
}
