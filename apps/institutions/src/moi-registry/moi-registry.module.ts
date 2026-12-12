import { Module } from '@nestjs/common';
import { MoiPrisma } from './moi-prisma.service';
import { BirthRequestService } from './birth-requests.service';
import { ConsentStoreService } from './consent-store.service';
import {
  BirthRequestsController,
  BirthSignalsController,
  ClerkRecordsController,
  ConsentStoreController,
  MoiPeopleController,
  MoiPublicController,
  RecordsController,
  RegistrationsController,
} from './moi.controllers';
import { MoiService } from './moi.service';
import { SandboxImportService } from './sandbox/sandbox-import.service';
import { SandboxController } from './sandbox/sandbox.controller';

/** MOI commune civil registration — owner of the root record. */
@Module({
  controllers: [
    RegistrationsController,
    BirthRequestsController,
    BirthSignalsController,
    ConsentStoreController,
    RecordsController,
    ClerkRecordsController,
    MoiPeopleController,
    MoiPublicController,
    SandboxController,
  ],
  providers: [MoiPrisma, MoiService, BirthRequestService, ConsentStoreService, SandboxImportService],
})
export class MoiRegistryModule {}
