import { Controller, HttpCode, Logger, Module, Post } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiProperty, ApiTags } from '@nestjs/swagger';
import { ErrorCode, optionalEnv } from '@rr/shared';
import { execFile } from 'node:child_process';
import path from 'node:path';
import { promisify } from 'node:util';
import { apiError } from '../common/api-error';

const run = promisify(execFile);

class ResetResultDto {
  @ApiProperty() ok!: boolean;
  @ApiProperty() seedOutput!: string;
  @ApiProperty() ms!: number;
}

/**
 * Demo tooling only (DEMO_ADMIN=true): re-runs the institutions seed (prisma/seed.ts), which
 * wipes and reseeds every institution schema with that schema's own client. Not an institution
 * module — nothing may import it.
 */
@ApiTags('admin')
@Controller('admin')
export class AdminController {
  private readonly log = new Logger('Admin');

  @Post('reset')
  @HttpCode(200)
  @ApiOperation({ summary: '[demo] Wipe and reseed all institution data (requires DEMO_ADMIN=true)' })
  @ApiOkResponse({ type: ResetResultDto })
  async reset() {
    if (optionalEnv('DEMO_ADMIN', 'false') !== 'true') throw apiError(403, 'DEMO_ADMIN_DISABLED', 'Set DEMO_ADMIN=true to allow demo resets');
    const appDir = path.resolve(__dirname, '..', '..'); // apps/institutions
    const started = Date.now();
    try {
      const tsxCli = require.resolve('tsx/cli', { paths: [appDir] });
      const { stdout } = await run(process.execPath, [tsxCli, path.join(appDir, 'prisma', 'seed.ts')], { cwd: appDir, env: process.env, timeout: 60_000 });
      return { ok: true, seedOutput: stdout.trim(), ms: Date.now() - started };
    } catch (err) {
      this.log.error(`reset failed: ${String(err)}`);
      throw apiError(500, ErrorCode.VALIDATION_FAILED, `Reset failed: ${String(err).slice(0, 300)}`);
    }
  }
}

@Module({ controllers: [AdminController] })
export class AdminModule {}
