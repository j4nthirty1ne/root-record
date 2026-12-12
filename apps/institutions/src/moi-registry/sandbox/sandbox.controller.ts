import { Controller, Get, Param, Post } from '@nestjs/common';
import { ApiCreatedResponse, ApiOkResponse, ApiOperation, ApiProperty, ApiTags } from '@nestjs/swagger';
import { SandboxImportService } from './sandbox-import.service';

export class SandboxStatusDto {
  @ApiProperty({ description: 'SANDBOX_ENABLED=true and a team token in the root .env' }) enabled!: boolean;
}

export class SandboxCallDto {
  @ApiProperty({ enum: ['MOH', 'MOI', 'MOP'] }) source!: 'MOH' | 'MOI' | 'MOP';
  @ApiProperty({ example: '/moi/open-api/v1/service-applications/SERVICE-APPLICATION-0001' }) path!: string;
  @ApiProperty({ example: 200 }) status!: number;
  @ApiProperty({ example: 84 }) ms!: number;
}

export class SandboxPersonSummaryDto {
  @ApiProperty({ example: 'អ៊ុក កុសល' }) nameKh!: string;
  @ApiProperty({ example: 'OUK Kosal' }) nameEn!: string;
  @ApiProperty({ example: 'M' }) gender!: string;
}

export class SandboxRequestDto {
  @ApiProperty({ example: 'SERVICE-APPLICATION-0001' }) applicationId!: string;
  @ApiProperty({ example: 'Birth registration' }) serviceName!: string;
  @ApiProperty({ type: String, nullable: true, example: '2026-12-02T09:00:00+07:00' }) submittedAt!: string | null;
  @ApiProperty({ example: 'SUBMITTED' }) status!: string;
  @ApiProperty({ type: SandboxPersonSummaryDto, description: 'The parent who asked' }) applicant!: SandboxPersonSummaryDto;
  @ApiProperty({ type: SandboxPersonSummaryDto, nullable: true }) child!: SandboxPersonSummaryDto | null;
  @ApiProperty({ type: String, nullable: true, example: 'BIRTH-NOTICE-0007', description: 'The MoH birth notice the request is about (needed to import)' })
  noticeId!: string | null;
  @ApiProperty({ type: String, nullable: true, example: '2026-11-20' }) birthDate!: string | null;
  @ApiProperty({ type: String, nullable: true, example: 'សង្កាត់ទន្លេបាសាក់' }) areaKh!: string | null;
  @ApiProperty({ type: String, nullable: true, example: 'Tonle Basak' }) areaEn!: string | null;
  @ApiProperty({ type: String, nullable: true, example: 'Tonle Basak community clinic' }) facilityName!: string | null;
  @ApiProperty({ type: String, nullable: true, description: 'Our draft, once imported' }) registrationId!: string | null;
  @ApiProperty({ type: String, nullable: true }) registrationStatus!: string | null;
}

export class SandboxRequestsDto {
  @ApiProperty({ description: 'Birth registration requests in the sandbox' }) total!: number;
  @ApiProperty({ description: 'Of which SUBMITTED (waiting for the commune)' }) submitted!: number;
  @ApiProperty({ type: 'object', additionalProperties: { type: 'number' }, example: { COMPLETED: 24, SUBMITTED: 1, REJECTED: 1, DRAFT: 1 } })
  byStatus!: Record<string, number>;
  @ApiProperty({ type: [SandboxRequestDto] }) requests!: SandboxRequestDto[];
  @ApiProperty({ type: [SandboxCallDto] }) calls!: SandboxCallDto[];
}

export class ImportNoteDto {
  @ApiProperty({ example: 'REQUESTED_BY' }) code!: string;
  @ApiProperty() message!: string;
}

export class SandboxApplicationDto {
  @ApiProperty({ example: 'SERVICE-APPLICATION-0001' }) id!: string;
  @ApiProperty({ example: 'SUBMITTED' }) status!: string;
  @ApiProperty({ example: 'PERSON-0007' }) applicantId!: string;
  @ApiProperty({ type: String, nullable: true }) submittedAt!: string | null;
}

export class SandboxImportDto {
  @ApiProperty({ description: 'Our draft at the commune of the family’s residence' }) registrationId!: string;
  @ApiProperty({ description: 'Imported before: the same draft is returned' }) alreadyImported!: boolean;
  @ApiProperty({ type: [ImportNoteDto], description: 'Who asked, and what the import assumed or could not do' }) notes!: ImportNoteDto[];
  @ApiProperty({ type: [SandboxCallDto], description: 'Every sandbox call, in order' }) calls!: SandboxCallDto[];
  @ApiProperty({ type: SandboxApplicationDto, description: 'The sandbox request imported' }) application!: SandboxApplicationDto;
}

/**
 * [clerk] CamDX Hackathon sandbox import (read-only, fictional data; off unless SANDBOX_ENABLED=true + token).
 * Unauthenticated like the other clerk endpoints (see README, Assumptions).
 */
@ApiTags('moi-registry')
@Controller('moi/sandbox')
export class SandboxController {
  constructor(private readonly sandbox: SandboxImportService) {}

  @Get('status')
  @ApiOperation({ summary: '[clerk] Is the CamDX sandbox import on?' })
  @ApiOkResponse({ type: SandboxStatusDto })
  status() {
    return this.sandbox.status();
  }

  @Get('birth-requests')
  @ApiOperation({
    summary:
      '[clerk] Birth registration requests submitted in the CamDX sandbox (MoI service-applications for a BIRTH service, status SUBMITTED), with the parent who asked, the child and the MoH birth notice',
  })
  @ApiOkResponse({ type: SandboxRequestsDto })
  requests() {
    return this.sandbox.listRequests();
  }

  @Post('birth-requests/:applicationId/import')
  @ApiOperation({
    summary:
      '[clerk] Import a submitted sandbox birth request as a draft: its birth notice → child, parents, household, ID cards → residence commune (matched to our admin areas) → the usual draft checks; the parent who asked is recorded as the requester (channel CAMDX_SANDBOX). Imported again → the same draft. Not SUBMITTED → 409 SANDBOX_REQUEST_NOT_SUBMITTED; no birth notice → 422 SANDBOX_NO_BIRTH_NOTICE; notice already registered in the sandbox → 409 SANDBOX_ALREADY_REGISTERED; residence not in our area list → 422 SANDBOX_AREA_UNMAPPED; sandbox down or token refused → 502 SANDBOX_UNAVAILABLE',
  })
  @ApiCreatedResponse({ type: SandboxImportDto })
  import(@Param('applicationId') applicationId: string) {
    return this.sandbox.importRequest(applicationId);
  }
}
