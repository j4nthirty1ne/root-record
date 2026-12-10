import 'reflect-metadata';
import { Logger, ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { SwaggerModule } from '@nestjs/swagger';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { AppModule } from './app.module';
import { instConfig } from './common/config';
import { buildOpenApi, SPLIT, splitOpenApi } from './openapi';

async function bootstrap(): Promise<void> {
  // `node dist/main.js --openapi <file>`: write the spec for the typed frontend client and exit (no DB needed).
  // `--openapi-split <dir>`: one file per mock service (docs/openapi), each marked with its contract status.
  const outIdx = process.argv.indexOf('--openapi');
  const splitIdx = process.argv.indexOf('--openapi-split');
  if (outIdx > 0 || splitIdx > 0) {
    const app = await NestFactory.create(AppModule, { logger: false, abortOnError: false });
    const doc = buildOpenApi(app);
    if (outIdx > 0) writeFileSync(process.argv[outIdx + 1]!, JSON.stringify(doc, null, 2));
    if (splitIdx > 0) {
      const dir = process.argv[splitIdx + 1]!;
      mkdirSync(dir, { recursive: true });
      for (const part of SPLIT) writeFileSync(join(dir, part.file), `${JSON.stringify(splitOpenApi(doc, part), null, 2)}
`);
    }
    await app.close();
    return;
  }

  // rawBody: provider guards verify the gateway signature over the exact bytes received.
  const app = await NestFactory.create(AppModule, { rawBody: true, logger: ['error', 'warn', 'log'] });
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
  app.enableShutdownHooks();
  // The demo frontend (apps/web) runs on another origin.
  app.enableCors({ origin: true });
  SwaggerModule.setup('docs', app, buildOpenApi(app));

  const port = instConfig.port();
  await app.listen(port);
  Logger.log(`Institutions listening on http://localhost:${port} (docs: /docs)`, 'Bootstrap');
}

void bootstrap();
