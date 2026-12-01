import { Module } from '@nestjs/common';
import { MoiPrisma } from './moi-prisma.service';
import { ClerkRecordsController, MoiPeopleController, MoiPublicController, RecordsController, RegistrationsController } from './moi.controllers';
import { MoiService } from './moi.service';

/** MOI commune civil registration — owner of the root record. */
@Module({
  controllers: [RegistrationsController, RecordsController, ClerkRecordsController, MoiPeopleController, MoiPublicController],
  providers: [MoiPrisma, MoiService],
})
export class MoiRegistryModule {}
