import { ArgumentsHost, Body, Catch, Controller, ExceptionFilter, HttpCode, HttpException, Injectable, Param, Post, UseFilters, UseGuards } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiParam, ApiProperty, ApiSecurity, ApiTags } from '@nestjs/swagger';
import { KYC_COMPARED_FIELDS, KYC_ENDPOINTS, KycEndpoint, KycRequest, KycResponse, normaliseKhmerName, normaliseLatinName } from '@rr/shared';
import { IsIn, IsNotEmpty, IsString, Matches } from 'class-validator';
import type { Response } from 'express';
import { GatewayRequestGuard } from '../common/gateway-request.guard';
import { CamdigikeyPrisma } from './camdigikey.service';

/**
 * Mock of the real CamDigiKey KYC API, reached through CamDX at
 *   /r1/CAMBODIA/GOV/CAMDX-20201222/CAMDIGIKEY_KYC/{info-v2.1 | info-face-v2.1 | ocr-idcard-v2.1}
 * Paths, request fields and the response wrapper mirror the published API. The mock compares the text
 * fields with its identity table; the face / ID-card image inputs of info-face and ocr-idcard are not
 * modelled. Error codes other than 0 are assumptions.
 */
export const KYC_ERROR = { OK: 0, INVALID_REQUEST: 1001, ID_NOT_FOUND: 1002 } as const;

const DATE = /^\d{4}-\d{2}-\d{2}$/;

export class KycRequestDto implements KycRequest {
  @ApiProperty({ example: '100000001' }) @IsString() @IsNotEmpty() idNumber!: string;
  @ApiProperty({ example: 'ចន្ទនារី' }) @IsString() @IsNotEmpty() firstNameKh!: string;
  @ApiProperty({ example: 'សុខ' }) @IsString() @IsNotEmpty() lastNameKh!: string;
  @ApiProperty({ example: 'CHANNARY' }) @IsString() @IsNotEmpty() firstNameEn!: string;
  @ApiProperty({ example: 'SOK' }) @IsString() @IsNotEmpty() lastNameEn!: string;
  @ApiProperty({ enum: ['M', 'F'] }) @IsIn(['M', 'F']) gender!: 'M' | 'F';
  @ApiProperty({ example: '1995-03-12' }) @Matches(DATE) dob!: string;
  @ApiProperty({ example: '2022-04-18' }) @Matches(DATE) issuedDate!: string;
  @ApiProperty({ example: '2032-04-18' }) @Matches(DATE) expiredDate!: string;
}

class KycDataDto {
  @ApiProperty() idNumber!: string;
  @ApiProperty({ description: 'Share of the submitted fields that match (0–100)', example: 100 }) score!: number;
  @ApiProperty({ type: [String], example: [] }) incorrectFields!: string[];
}

export class KycResponseDto implements KycResponse {
  @ApiProperty({ example: 0, description: '0 = success' }) error!: number;
  @ApiProperty({ example: 'Success' }) message!: string;
  @ApiProperty({ type: KycDataDto, nullable: true }) data!: KycDataDto | null;
}

/** Validation and other errors keep the KYC wrapper shape instead of the Nest error body. */
@Catch(HttpException)
class KycErrorFilter implements ExceptionFilter {
  catch(exception: HttpException, host: ArgumentsHost) {
    const res = host.switchToHttp().getResponse<Response>();
    const status = exception.getStatus();
    const body = exception.getResponse() as { message?: string | string[] } | string;
    const message = typeof body === 'string' ? body : Array.isArray(body.message) ? body.message.join('; ') : (body.message ?? exception.message);
    const wrapped: KycResponse = { error: status === 400 ? KYC_ERROR.INVALID_REQUEST : status, message, data: null };
    res.status(status).json(wrapped);
  }
}

const same = (field: (typeof KYC_COMPARED_FIELDS)[number], a: string, b: string) =>
  field.endsWith('Kh') ? normaliseKhmerName(a) === normaliseKhmerName(b) : field.endsWith('En') ? normaliseLatinName(a) === normaliseLatinName(b) : a === b;

@Injectable()
export class KycService {
  constructor(private readonly db: CamdigikeyPrisma) {}

  async check(endpoint: KycEndpoint, req: KycRequest): Promise<KycResponse> {
    const who = await this.db.kycIdentity.findUnique({ where: { idNumber: req.idNumber } });
    if (!who) return { error: KYC_ERROR.ID_NOT_FOUND, message: `ID number not found (${endpoint})`, data: null };
    const incorrectFields = KYC_COMPARED_FIELDS.filter((f) => !same(f, String(req[f] ?? ''), String(who[f] ?? '')));
    const score = Math.round((100 * (KYC_COMPARED_FIELDS.length - incorrectFields.length)) / KYC_COMPARED_FIELDS.length);
    return { error: KYC_ERROR.OK, message: 'Success', data: { idNumber: req.idNumber, score, incorrectFields } };
  }
}

@ApiTags('camdigikey-kyc')
@Controller('camdigikey/kyc')
@UseFilters(KycErrorFilter)
export class KycController {
  constructor(private readonly kyc: KycService) {}

  @Post(':endpoint')
  @HttpCode(200)
  @UseGuards(GatewayRequestGuard)
  @ApiSecurity('gateway-signature')
  @ApiParam({ name: 'endpoint', enum: KYC_ENDPOINTS })
  @ApiOperation({
    summary: '[gateway only] CamDigiKey KYC: verify identity data (info-v2.1, info-face-v2.1, ocr-idcard-v2.1)',
    description:
      'Reached through CamDX at /r1/CAMBODIA/GOV/CAMDX-20201222/CAMDIGIKEY_KYC/{endpoint}. Mirrors the published CamDigiKey KYC API ' +
      '(path, request fields, response wrapper). The mock scores the text fields only; face and ID-card images are not modelled.',
  })
  @ApiOkResponse({ type: KycResponseDto })
  verify(@Param('endpoint') endpoint: string, @Body() dto: KycRequestDto): Promise<KycResponse> | KycResponse {
    if (!(KYC_ENDPOINTS as readonly string[]).includes(endpoint)) {
      return { error: KYC_ERROR.INVALID_REQUEST, message: `Unknown endpoint ${endpoint}`, data: null };
    }
    return this.kyc.check(endpoint as KycEndpoint, dto);
  }
}
