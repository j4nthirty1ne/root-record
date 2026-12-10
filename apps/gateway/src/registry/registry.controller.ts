import { Controller, Get } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiProperty, ApiTags } from '@nestjs/swagger';
import { features } from '@rr/shared';
import { RegistryService } from './registry.service';

class AclEntryDto {
  @ApiProperty() client!: string;
  @ApiProperty() service!: string;
  @ApiProperty({ type: [String] }) allowedFields!: string[];
  @ApiProperty({ type: Number, nullable: true }) minSubjectAge!: number | null;
}
class ServiceEntryDto {
  @ApiProperty() route!: string;
  @ApiProperty() description!: string;
  @ApiProperty() returnsPersonalData!: boolean;
  @ApiProperty() filterResponse!: boolean;
}
class SubsystemEntryDto {
  @ApiProperty() code!: string;
  @ApiProperty() baseUrl!: string;
}
class MemberEntryDto {
  @ApiProperty() code!: string;
  @ApiProperty() name!: string;
  @ApiProperty({ type: [SubsystemEntryDto] }) subsystems!: SubsystemEntryDto[];
}
class SubscriptionEntryDto {
  @ApiProperty() eventType!: string;
  @ApiProperty() member!: string;
  @ApiProperty() endpoint!: string;
}
class RegistryDto {
  @ApiProperty({ type: [MemberEntryDto] }) members!: MemberEntryDto[];
  @ApiProperty({ type: [ServiceEntryDto] }) services!: ServiceEntryDto[];
  @ApiProperty({ type: [AclEntryDto] }) acl!: AclEntryDto[];
  @ApiProperty({ type: [SubscriptionEntryDto] }) subscriptions!: SubscriptionEntryDto[];
}

@ApiTags('registry')
@Controller()
export class RegistryController {
  constructor(private readonly registry: RegistryService) {}

  @Get('registry')
  @ApiOperation({ summary: 'Member registry, service catalogue, ACL matrix and event subscriptions' })
  @ApiOkResponse({ type: RegistryDto })
  snapshot() {
    return this.registry.snapshot();
  }

  @Get('health')
  @ApiOperation({ summary: 'Liveness' })
  health() {
    return { status: 'ok', service: 'camdx-gateway-mock', features: features() };
  }
}
