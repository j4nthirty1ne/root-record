import { ApiProperty } from '@nestjs/swagger';
import { EventType } from '@rr/shared';
import { IsEnum, IsObject, IsString } from 'class-validator';

/** Body the gateway delivers to subscriber endpoints. */
export class GatewayEventDto {
  @ApiProperty() @IsString() eventId!: string;
  @ApiProperty({ enum: EventType }) @IsEnum(EventType) eventType!: EventType;
  @ApiProperty() @IsString() publisher!: string;
  @ApiProperty() @IsString() subjectRootRecordId!: string;
  @ApiProperty() @IsString() occurredAt!: string;
  @ApiProperty({ type: Object }) @IsObject() data!: Record<string, unknown>;
}
