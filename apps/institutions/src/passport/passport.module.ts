import { Body, Controller, Get, HttpCode, Injectable, Module, OnModuleDestroy, Post, Query, UseGuards } from '@nestjs/common';
import { ApiOperation, ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import {
  ConsentClaims,
  ErrorCode,
  EventType,
  GatewayEvent,
  MemberCode,
  RecordCorrectedData,
  RootRecordView,
  ServiceCode,
  ageInYears,
  decodeJwtUnsafe,
} from '@rr/shared';
import { IsNotEmpty, IsOptional, IsString } from 'class-validator';
import { apiError } from '../common/api-error';
import { GatewayEventDto } from '../common/event.dto';
import { GatewayClient } from '../common/gateway-client';
import { GatewayRequestGuard } from '../common/gateway-request.guard';
import { pgAdapter } from '../common/prisma-adapter';
import { FieldChange, applyCorrection, pullCorrection } from '../common/record-sync';
import { Prisma, PrismaClient } from './generated/prisma/client';
import { IsKidc, KIDC_DESCRIPTION, KIDC_EXAMPLE } from '../common/is-kidc';

@Injectable()
export class PassportPrisma extends PrismaClient implements OnModuleDestroy {
  constructor() {
    super({ adapter: pgAdapter() });
  }
  async onModuleDestroy(): Promise<void> {
    await this.$disconnect();
  }
}

class PassportApplicationDto {
  @ApiProperty({ example: KIDC_EXAMPLE, description: KIDC_DESCRIPTION }) @IsKidc() rootRecordId!: string;
  @ApiProperty() @IsString() @IsNotEmpty() consentToken!: string;
}

class AppQuery {
  @ApiPropertyOptional() @IsOptional() @IsString() rootRecordId?: string;
}

/** Minimal: adult passport applications only (minors' passports are out of scope). */
export const PASSPORT_MIN_AGE = 18;

@Injectable()
export class PassportService {
  private readonly gateway = new GatewayClient(MemberCode.PASSPORT);
  constructor(private readonly db: PassportPrisma) {}

  async apply(dto: PassportApplicationDto) {
    const res = await this.gateway.call<Partial<RootRecordView>>({
      method: 'GET',
      member: MemberCode.MOI,
      service: ServiceCode.getRecord,
      path: dto.rootRecordId,
      consentToken: dto.consentToken,
    });
    const r = res.body;
    if (!r.dob) throw apiError(422, 'INSUFFICIENT_DATA', 'Consent must include dob');
    const age = ageInYears(r.dob);
    if (age < PASSPORT_MIN_AGE) throw apiError(422, ErrorCode.SUBJECT_TOO_YOUNG, `Passport applications require age ${PASSPORT_MIN_AGE}+; subject is ${age}`);
    const app = await this.db.passportApplication.create({
      data: {
        rootRecordId: dto.rootRecordId,
        status: 'AWAITING_BIOMETRICS',
        prefilled: r as Prisma.InputJsonValue,
        consentId: decodeJwtUnsafe<ConsentClaims>(dto.consentToken)?.jti ?? null,
      },
    });
    return { application: app, fieldsReceived: Object.keys(r), gatewayRequestId: res.requestId };
  }

  list(rootRecordId?: string) {
    return this.db.passportApplication.findMany({ where: rootRecordId ? { rootRecordId } : {} });
  }

  async onEvent(ev: GatewayEventDto) {
    if (ev.eventType !== EventType.RecordCorrected) return { ignored: true };
    const event = ev as unknown as GatewayEvent<RecordCorrectedData>;
    const apps = await this.db.passportApplication.findMany({ where: { rootRecordId: ev.subjectRootRecordId } });
    const pending = apps.filter((a) => !((a.changeLog as unknown as FieldChange[]) ?? []).some((c) => c.sourceEventId === ev.eventId));
    if (pending.length === 0) return { ok: true };
    // The notice names the fields only: pull the new values through CamDX.
    const record = await pullCorrection(this.gateway, event);
    for (const a of pending) {
      const log = (a.changeLog as unknown as FieldChange[]) ?? [];
      if (log.some((c) => c.sourceEventId === ev.eventId)) continue;
      const { next, changes } = applyCorrection(a.prefilled as Record<string, unknown>, event, record);
      if (changes.length === 0) continue;
      await this.db.passportApplication.update({
        where: { id: a.id },
        data: { prefilled: next as Prisma.InputJsonValue, changeLog: [...log, ...changes] as unknown as Prisma.InputJsonValue },
      });
    }
    return { ok: true };
  }
}

@ApiTags('passport')
@Controller('passport')
export class PassportController {
  constructor(private readonly svc: PassportService) {}

  @Post('applications')
  @ApiOperation({ summary: 'Passport application (18+), pre-filled via CamDX' })
  apply(@Body() dto: PassportApplicationDto) {
    if (!dto.rootRecordId) throw apiError(400, ErrorCode.VALIDATION_FAILED, 'rootRecordId required');
    return this.svc.apply(dto);
  }

  @Get('applications')
  list(@Query() q: AppQuery) {
    return this.svc.list(q.rootRecordId);
  }

  @Post('events')
  @HttpCode(200)
  @UseGuards(GatewayRequestGuard)
  @ApiOperation({ summary: '[gateway only] Event delivery (record.corrected)' })
  onEvent(@Body() ev: GatewayEventDto) {
    return this.svc.onEvent(ev);
  }
}

@Module({ controllers: [PassportController], providers: [PassportPrisma, PassportService] })
export class PassportModule {}
