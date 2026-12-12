import { Module } from '@nestjs/common';
import { MoiPrisma } from './moi-prisma.service';
import { ClerkRecordsController, MoiPeopleController, MoiPublicController, RecordsController, RegistrationsController } from './moi.controllers';
import { MoiService } from './moi.service';
import { SandboxImportService } from './sandbox/sandbox-import.service';
import { SandboxController } from './sandbox/sandbox.controller';

/** MOI commune civil registration — owner of the root record. */
@Module({
  controllers: [RegistrationsController, RecordsController, ClerkRecordsController, MoiPeopleController, MoiPublicController, SandboxController],
  providers: [MoiPrisma, MoiService, SandboxImportService],
})
export class MoiRegistryModule {}
