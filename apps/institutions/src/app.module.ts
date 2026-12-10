import { Controller, Get, Module } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { AdminModule } from './admin/admin.module';
import { CamdigikeyModule } from './camdigikey/camdigikey.module';
import { CommunePoliceModule } from './commune-police/commune-police.module';
import { GdiIdModule } from './gdi-id/gdi.module';
import { MoeysSchoolModule } from './moeys-school/moeys.module';
import { MohModule } from './moh/moh.module';
import { MoiRegistryModule } from './moi-registry/moi-registry.module';
import { PassportModule } from './passport/passport.module';

@ApiTags('health')
@Controller()
class HealthController {
  @Get('health')
  health() {
    return { status: 'ok', service: 'institutions-mock', modules: ['moh', 'moi', 'camdigikey', 'moeys', 'gdi', 'passport', 'commune-police'] };
  }
}

/**
 * Seven institutions hosted in one process for convenience. They share NOTHING but
 * src/common infrastructure: each module has its own Prisma client/schema and talks
 * to the others only over HTTP through the CamDX gateway (enforced by ESLint + the
 * gateway signature guard on provider endpoints).
 */
@Module({
  imports: [MohModule, MoiRegistryModule, CamdigikeyModule, MoeysSchoolModule, GdiIdModule, PassportModule, CommunePoliceModule, AdminModule],
  controllers: [HealthController],
})
export class AppModule {}
