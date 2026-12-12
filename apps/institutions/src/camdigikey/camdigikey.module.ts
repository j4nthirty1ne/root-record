import { Body, Controller, Get, Headers, HttpCode, Module, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiCreatedResponse, ApiOkResponse, ApiOperation, ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { IsOptional, IsString, Matches } from 'class-validator';
import { MyIdCardDto } from '../common/api-docs';
import { GatewayEventDto } from '../common/event.dto';
import { GatewayRequestGuard } from '../common/gateway-request.guard';
import { CamdigikeyPrisma, CamdigikeyService } from './camdigikey.service';
import { KycController, KycRequestDto, KycService } from './kyc';
import { LoginRequestController, LoginRequestService } from './login-request';

class LoginDto {
  @ApiPropertyOptional({ description: 'National ID number (every CamDigiKey account is opened with an ID card)', example: '100000004' })
  @IsOptional()
  @Matches(/^\d{9}$/)
  nid?: string;
  @ApiPropertyOptional({ description: 'Demo login picker', example: 'U-100000004' }) @IsOptional() @IsString() userId?: string;
}

/** The details printed on the ID card, as the KYC API takes them. */
class RegisterDto extends KycRequestDto {}

// ── response shapes (for the typed frontend client) ─────────────────────────
class UserDto {
  @ApiProperty() id!: string;
  @ApiProperty({ type: String, nullable: true }) nid!: string | null;
  @ApiProperty({ type: String, nullable: true }) rootRecordId!: string | null;
  @ApiProperty() nameKh!: string;
  @ApiProperty() nameLatin!: string;
  @ApiProperty() dateOfBirth!: string;
  @ApiProperty() age!: number;
  @ApiProperty({ enum: ['ADULT', 'YOUNG_PERSON'] }) kind!: string;
}

class LoginResultDto {
  @ApiProperty() sessionToken!: string;
  @ApiProperty({ type: UserDto }) user!: UserDto;
}

class IdentityAssertionDto {
  @ApiProperty({ description: 'JWT signed by CamDigiKey (iss CAMDIGIKEY, aud PORTAL): who the holder is, nothing more. Two minutes, single use' })
  identityAssertion!: string;
  @ApiProperty() expiresAt!: string;
}

/** Tag name; buildOpenApi() describes it as a Root Record extension (not part of the real CamDigiKey API). */
export const TAG_APP = 'camdigikey-app';
const EXT = '[Root Record extension, not part of the real CamDigiKey API] ';

@Controller('camdigikey')
export class CamdigikeyController {
  constructor(private readonly cdk: CamdigikeyService) {}

  @Post('login')
  @ApiTags(TAG_APP)
  @HttpCode(200)
  @ApiOperation({ summary: EXT + 'Mock login → session token (no real authentication in this prototype)' })
  @ApiOkResponse({ type: LoginResultDto })
  login(@Body() dto: LoginDto) {
    return this.cdk.login(dto);
  }

  @Post('register')
  @ApiTags(TAG_APP)
  @ApiOperation({
    summary:
      EXT +
      'Open an account with a national ID card: the card details are checked against the ID card table (face match not modelled); a young person’s account is linked to their root record. Wrong details → 422 IDENTITY_NOT_VERIFIED (details.incorrectFields); card already registered → 409',
  })
  @ApiCreatedResponse({ type: LoginResultDto })
  register(@Body() dto: RegisterDto) {
    return this.cdk.register(dto);
  }

  @Get('demo-users')
  @ApiTags(TAG_APP)
  @ApiOperation({ summary: EXT + '[demo] Seeded accounts for the login picker' })
  @ApiOkResponse({ type: [UserDto] })
  demoUsers() {
    return this.cdk.demoUsers();
  }

  @Get('me')
  @ApiTags(TAG_APP)
  @ApiBearerAuth()
  @ApiOkResponse({ type: UserDto })
  me(@Headers('authorization') auth?: string) {
    return this.cdk.me(auth);
  }

  @Post('me/identity-assertion')
  @ApiTags(TAG_APP)
  @HttpCode(200)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      EXT +
      'A signed identity assertion for the citizen portal (who the signed-in holder is: ID number, root record id, names, date of birth). The portal opens its own session from it; CamDigiKey takes no part in consent',
  })
  @ApiOkResponse({ type: IdentityAssertionDto })
  identityAssertion(@Headers('authorization') auth?: string) {
    return this.cdk.assertionFor(auth);
  }

  @Get('me/id-card')
  @ApiTags(TAG_APP)
  @ApiBearerAuth()
  @ApiOperation({ summary: EXT + 'My national ID card, read from the national ID register (MOI getIdCard via CamDX); null before a first card' })
  @ApiOkResponse({ type: MyIdCardDto })
  idCard(@Headers('authorization') auth?: string) {
    return this.cdk.idCard(auth);
  }

  @Post('events')
  @ApiTags(TAG_APP)
  @HttpCode(200)
  @UseGuards(GatewayRequestGuard)
  @ApiOperation({ summary: EXT + '[gateway only] Event delivery (national_id.issued: the new card joins the eKYC identity table)' })
  onEvent(@Body() ev: GatewayEventDto) {
    return this.cdk.onEvent(ev);
  }
}

@Module({ controllers: [CamdigikeyController, KycController, LoginRequestController], providers: [CamdigikeyPrisma, CamdigikeyService, KycService, LoginRequestService] })
export class CamdigikeyModule {}
