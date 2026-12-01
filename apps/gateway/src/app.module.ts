import { Module } from '@nestjs/common';
import { AuditController } from './audit/audit.controller';
import { AuditService } from './audit/audit.service';
import { EventsController } from './events/events.controller';
import { AdminController, ExchangeController } from './exchange/exchange.controller';
import { OutboxWorker } from './events/outbox.worker';
import { PrismaService } from './prisma.service';
import { ProxyController } from './proxy/proxy.controller';
import { ProxyService } from './proxy/proxy.service';
import { RegistryController } from './registry/registry.controller';
import { RegistryService } from './registry/registry.service';

@Module({
  controllers: [RegistryController, AuditController, ExchangeController, AdminController, EventsController, ProxyController],
  providers: [PrismaService, RegistryService, AuditService, ProxyService, OutboxWorker],
})
export class AppModule {}
