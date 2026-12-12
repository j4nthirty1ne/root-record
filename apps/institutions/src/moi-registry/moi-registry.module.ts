import { Module } from '@nestjs/common';
import { MoiPrisma } from './moi-prisma.service';
import { BirthRequestService } from './birth-requests.service';
import { CorrectionRequestService } from './correction-requests.service';
import { ConsentStoreService } from './consent-store.service';
import {
  BirthRequestsController,
  BirthSignalsController,
  ClerkCorrectionRequestsController,
  ClerkRecordsController,
  ConsentStoreController,
  CorrectionRequestsController,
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
    CorrectionRequestsController,
    ClerkCorrectionRequestsController,
    MoiPeopleController,
    MoiPublicController,
    SandboxController,
  ],
  providers: [MoiPrisma, MoiService, BirthRequestService, ConsentStoreService, CorrectionRequestService, SandboxImportService],
})
export class MoiRegistryModule {}
