import { Body, Controller, Get, Headers, HttpCode, Injectable, Param, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiCreatedResponse, ApiOkResponse, ApiOperation, ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { ErrorCode } from '@rr/shared';
import { IsOptional, IsString, IsUUID, Matches, MaxLength } from 'class-validator';
import { randomInt, randomUUID } from 'node:crypto';
import { apiError } from '../common/api-error';
import { CamdigikeyService } from './camdigikey.service';

/**
 * "Login with CamDigiKey" for a website such as the citizen portal (Root Record extension: the real CamDigiKey
 * login API is not modelled). The website opens a login request and shows its QR code and 6-digit code; the holder
 * scans it in the CamDigiKey app and approves; the website then receives a signed identity assertion (who the holder
 * is) and opens its own session from it. CamDigiKey shares identity only: no CamDigiKey session leaves the phone.
 * Requests live in memory for 3 minutes (a server restart forgets them, which only means scanning again).
 */
export const LOGIN_REQUEST_TTL_MS = 3 * 60_000;
type Status = 'PENDING' | 'APPROVED' | 'REJECTED' | 'EXPIRED';

interface LoginRequest {
  id: string;
  code: string;
  client: string;
  status: Status;
  expiresAt: Date;
  userId: string | null;
  /** Handed to the website once, on the first poll after approval. */
  identityAssertion: string | null;
  user: Approver | null;
}

class CreateLoginRequestDto {
  @ApiPropertyOptional({ description: 'Name of the website asking, shown on the phone', example: 'Citizen portal' })
  @IsOptional()
  @IsString()
  @MaxLength(60)
  client?: string;
}

class FindLoginRequestQuery {
  @ApiPropertyOptional({ description: '6-digit code shown by the website; omitted = the newest pending request (simulated QR scan)', example: '482913' })
  @IsOptional()
  @Matches(/^\d{6}$/)
  code?: string;
  @ApiPropertyOptional({ description: 'Request id from the QR code or an "open CamDigiKey on this device" link' })
  @IsOptional()
  @IsUUID()
  request?: string;
}

/** The holder who approved (same shape as the CamDigiKey user). */
export class ApproverDto {
  @ApiProperty() id!: string;
  @ApiProperty({ type: String, nullable: true }) nid!: string | null;
  @ApiProperty({ type: String, nullable: true }) rootRecordId!: string | null;
  @ApiProperty() nameKh!: string;
  @ApiProperty() nameLatin!: string;
  @ApiProperty() dateOfBirth!: string;
  @ApiProperty() age!: number;
  @ApiProperty({ enum: ['ADULT', 'YOUNG_PERSON'] }) kind!: string;
}
type Approver = ApproverDto;

export class LoginRequestDto {
  @ApiProperty() requestId!: string;
  @ApiProperty({ example: '482913' }) code!: string;
  @ApiProperty({ example: 'Citizen portal' }) client!: string;
  @ApiProperty({ enum: ['PENDING', 'APPROVED', 'REJECTED', 'EXPIRED'] }) status!: Status;
  @ApiProperty() expiresAt!: string;
  @ApiProperty({ description: 'Payload of the QR code the website shows', example: 'camdigikey://login?request=…' }) qrPayload!: string;
}

export class LoginRequestPollDto extends LoginRequestDto {
  @ApiProperty({ type: ApproverDto, nullable: true, description: 'The holder who approved' }) user!: ApproverDto | null;
  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Identity assertion for the website (JWT signed by CamDigiKey, two minutes, single use): returned once, on the first poll after approval',
  })
  identityAssertion!: string | null;
}

@Injectable()
export class LoginRequestService {
  private readonly requests = new Map<string, LoginRequest>();

  constructor(private readonly cdk: CamdigikeyService) {}

  create(client = 'Citizen portal'): LoginRequestDto {
    this.sweep();
    const pending = new Set([...this.requests.values()].filter((r) => r.status === 'PENDING').map((r) => r.code));
    let code: string;
    do code = String(randomInt(0, 1_000_000)).padStart(6, '0');
    while (pending.has(code));
    const r: LoginRequest = { id: randomUUID(), code, client, status: 'PENDING', expiresAt: new Date(Date.now() + LOGIN_REQUEST_TTL_MS), userId: null, identityAssertion: null, user: null };
    this.requests.set(r.id, r);
    return this.view(r);
  }

  /** The website polls; the identity assertion is handed over once. */
  poll(id: string): LoginRequestPollDto {
    const r = this.get(id);
    const out = { ...this.view(r), user: r.user, identityAssertion: r.identityAssertion };
    r.identityAssertion = null;
    return out;
  }

  /** The phone finds the request it scanned (newest pending) or the one whose code the holder typed. */
  async find(authorization: string | undefined, code?: string, requestId?: string): Promise<LoginRequestDto> {
    await this.cdk.userFromSession(authorization);
    this.sweep();
    const pending = [...this.requests.values()].filter((r) => r.status === 'PENDING' && (!code || r.code === code) && (!requestId || r.id === requestId)).sort((a, b) => b.expiresAt.getTime() - a.expiresAt.getTime());
    if (!pending[0]) throw apiError(404, ErrorCode.NOT_FOUND, code || requestId ? 'No pending login request with that code' : 'No login code found: show the QR code on the website again');
    return this.view(pending[0]);
  }

  async approve(id: string, authorization: string | undefined) {
    const user = await this.cdk.userFromSession(authorization);
    const r = this.open(id);
    const { identityAssertion } = this.cdk.identityAssertion(user);
    Object.assign(r, { status: 'APPROVED' as const, userId: user.id, identityAssertion, user: await this.cdk.me(authorization) });
    return this.view(r);
  }

  async reject(id: string, authorization: string | undefined) {
    await this.cdk.userFromSession(authorization);
    const r = this.open(id);
    r.status = 'REJECTED';
    return this.view(r);
  }

  private open(id: string) {
    const r = this.get(id);
    if (r.status !== 'PENDING') throw apiError(409, ErrorCode.CONSENT_REQUEST_CLOSED, `This login request is ${r.status.toLowerCase()}`);
    return r;
  }

  private get(id: string) {
    this.sweep();
    const r = this.requests.get(id);
    if (!r) throw apiError(404, ErrorCode.NOT_FOUND, 'Login request not found');
    return r;
  }

  /** Mark old requests expired; drop them a minute later. */
  private sweep() {
    const now = Date.now();
    for (const r of this.requests.values()) {
      if (r.status === 'PENDING' && r.expiresAt.getTime() < now) r.status = 'EXPIRED';
      if (r.expiresAt.getTime() < now - 60_000) this.requests.delete(r.id);
    }
  }

  private view(r: LoginRequest): LoginRequestDto {
    return { requestId: r.id, code: r.code, client: r.client, status: r.status, expiresAt: r.expiresAt.toISOString(), qrPayload: `camdigikey://login?request=${r.id}` };
  }
}

const EXT = '[Root Record extension, not part of the real CamDigiKey API] ';

@ApiTags('camdigikey-app')
@Controller('camdigikey')
export class LoginRequestController {
  constructor(private readonly login: LoginRequestService) {}

  @Post('login-requests')
  @ApiOperation({ summary: EXT + 'Login with CamDigiKey: a website opens a login request (QR code + 6-digit code, 3 minutes)' })
  @ApiCreatedResponse({ type: LoginRequestDto })
  create(@Body() dto: CreateLoginRequestDto) {
    return this.login.create(dto.client);
  }

  @Get('login-requests/:id')
  @ApiOperation({ summary: EXT + 'The website polls its login request; after approval it receives the signed identity assertion once' })
  @ApiOkResponse({ type: LoginRequestPollDto })
  poll(@Param('id') id: string) {
    return this.login.poll(id);
  }

  @Get('me/login-requests')
  @ApiBearerAuth()
  @ApiOperation({ summary: EXT + 'The phone finds the login request it scanned (by request id, or the newest pending) or the one with the typed code' })
  @ApiOkResponse({ type: LoginRequestDto })
  find(@Query() q: FindLoginRequestQuery, @Headers('authorization') auth?: string) {
    return this.login.find(auth, q.code, q.request);
  }

  @Post('login-requests/:id/approve')
  @HttpCode(200)
  @ApiBearerAuth()
  @ApiOperation({ summary: EXT + 'The holder approves the login on the phone' })
  @ApiOkResponse({ type: LoginRequestDto })
  approve(@Param('id') id: string, @Headers('authorization') auth?: string) {
    return this.login.approve(id, auth);
  }

  @Post('login-requests/:id/reject')
  @HttpCode(200)
  @ApiBearerAuth()
  @ApiOperation({ summary: EXT + 'The holder refuses the login on the phone' })
  @ApiOkResponse({ type: LoginRequestDto })
  reject(@Param('id') id: string, @Headers('authorization') auth?: string) {
    return this.login.reject(id, auth);
  }
}
