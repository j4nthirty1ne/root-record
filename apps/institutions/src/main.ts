import 'reflect-metadata';
import { Logger, ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { SwaggerModule } from '@nestjs/swagger';
import { writeFileSync } from 'node:fs';
import { AppModule } from './app.module';
import { instConfig } from './common/config';
import { buildOpenApi } from './openapi';

async function bootstrap(): Promise<void> {
  // `node dist/main.js --openapi <file>`: write the spec for the typed frontend client and exit (no DB needed).
  const outIdx = process.argv.indexOf('--openapi');
  if (outIdx > 0) {
    const app = await NestFactory.create(AppModule, { logger: false, abortOnError: false });
    writeFileSync(process.argv[outIdx + 1]!, JSON.stringify(buildOpenApi(app), null, 2));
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
