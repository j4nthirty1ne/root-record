import { Controller, Get, Module } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { familyBookEnabled, features } from '@rr/shared';
import { AdminModule } from './admin/admin.module';
import { CamdigikeyModule } from './camdigikey/camdigikey.module';
import { CommunePoliceModule } from './commune-police/commune-police.module';
import { GdiIdModule } from './gdi-id/gdi.module';
import { MoeysSchoolModule } from './moeys-school/moeys.module';
import { MohModule } from './moh/moh.module';
import { MoiRegistryModule } from './moi-registry/moi-registry.module';
import { PassportModule } from './passport/passport.module';
import { PortalModule } from './portal/portal.module';

/**
 * The family book (commune police) is a prototype outside the MVP: its module is registered only with
 * FEATURE_FAMILY_BOOK=true. The OpenAPI spec always documents it (`--openapi`, `--openapi-split`).
 */
const OPENAPI_RUN = process.argv.includes('--openapi') || process.argv.includes('--openapi-split');
const FAMILY_BOOK = familyBookEnabled() || OPENAPI_RUN;

@ApiTags('health')
@Controller()
class HealthController {
  @Get('health')
  health() {
    const modules = ['moh', 'moi', 'camdigikey', 'portal', 'moeys', 'gdi', 'passport', ...(FAMILY_BOOK ? ['commune-police'] : [])];
    return { status: 'ok', service: 'institutions-mock', modules, features: features() };
  }
}

/**
 * Seven members (eight with the family book on: the institutions and the citizen portal) hosted in one process for convenience. They share NOTHING but
 * src/common infrastructure: each module has its own Prisma client/schema and talks
 * to the others only over HTTP through the CamDX gateway (enforced by ESLint + the
 * gateway signature guard on provider endpoints).
 */
@Module({
  imports: [MohModule, MoiRegistryModule, CamdigikeyModule, PortalModule, MoeysSchoolModule, GdiIdModule, PassportModule, ...(FAMILY_BOOK ? [CommunePoliceModule] : []), AdminModule],
  controllers: [HealthController],
})
export class AppModule {}
