import 'reflect-metadata';
import { Logger, ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { AppModule } from './app.module';
import { gatewayConfig } from './config';
import { writeFileSync } from 'node:fs';

const opts = { operationIdFactory: (controller: string, method: string) => `${controller.replace(/Controller$/, '')}_${method}` };
const docConfig = () =>
  new DocumentBuilder()
    .setTitle('CamDX Gateway (mock security server)')
    .setDescription(
      'X-Road style exchange: /r1/{instance}/{class}/{member}/{subsystem}/{service}. ' +
        'ACL + consent enforced, field-level minimisation, signed responses, audit log, masked live feed, event outbox.',
    )
    .setVersion('0.2.0')
    .build();

async function bootstrap(): Promise<void> {
  // `node dist/main.js --openapi <file>`: write the spec for the typed frontend client and exit.
  const outIdx = process.argv.indexOf('--openapi');
  if (outIdx > 0) {
    const docApp = await NestFactory.create(AppModule, { logger: false, abortOnError: false });
    writeFileSync(process.argv[outIdx + 1]!, JSON.stringify(SwaggerModule.createDocument(docApp, docConfig(), opts), null, 2));
    await docApp.close();
    return;
  }
  const cfg = gatewayConfig();
  const app = await NestFactory.create(AppModule, { logger: ['error', 'warn', 'log'] });
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
  app.enableShutdownHooks();
  // Demo frontend runs on another origin; expose the signed X-Road headers to it.
  app.enableCors({ origin: true, exposedHeaders: ['x-road-request-id', 'x-road-timestamp', 'x-road-signature'] });

  SwaggerModule.setup('docs', app, SwaggerModule.createDocument(app, docConfig(), opts));

  await app.listen(cfg.port);
  Logger.log(`Gateway listening on http://localhost:${cfg.port} (docs: /docs)`, 'Bootstrap');
}

void bootstrap();
