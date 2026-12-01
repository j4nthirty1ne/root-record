import type { INestApplication } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';

export function buildOpenApi(app: INestApplication) {
  const doc = new DocumentBuilder()
    .setTitle('Root Record — institution mocks')
    .setDescription(
      'MOH, MOI civil registry (root record owner), CamDigiKey (consent), MOEYS school, GDI national ID, Passport. ' +
        'Endpoints marked [gateway only] reject calls that do not carry a CamDX gateway signature.',
    )
    .setVersion('0.2.0')
    .addBearerAuth()
    .addApiKey({ type: 'apiKey', in: 'header', name: 'X-Gateway-Signature' }, 'gateway-signature')
    .build();
  return SwaggerModule.createDocument(app, doc, { operationIdFactory: (controller, method) => `${controller.replace(/Controller$/, '')}_${method}` });
}
