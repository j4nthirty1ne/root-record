import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { pgAdapter } from '../common/prisma-adapter';
import { PrismaClient } from './generated/prisma/client';

/** Client for the "moi" schema only. */
@Injectable()
export class MoiPrisma extends PrismaClient implements OnModuleDestroy {
  constructor() {
    super({ adapter: pgAdapter() });
  }
  async onModuleDestroy(): Promise<void> {
    await this.$disconnect();
  }
}
