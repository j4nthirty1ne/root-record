import { All, Controller, Param, Req, Res } from '@nestjs/common';
import { ApiHeader, ApiOperation, ApiParam, ApiTags } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { ProxyService } from './proxy.service';

@ApiTags('camdx')
@Controller('r1')
export class ProxyController {
  constructor(private readonly proxy: ProxyService) {}

  @All(':instance/:memberClass/:member/:subsystem/:service{/*path}')
  @ApiOperation({
    summary: 'CamDX service call: /r1/{instance}/{class}/{member}/{subsystem}/{service}[/{path}]',
    description:
      'Authenticates the client, checks the ACL, verifies consent for personal data, forwards the signed request ' +
      'to the provider, strips fields not allowed by ACL ∩ consent, signs the response and writes an audit row.',
  })
  @ApiParam({ name: 'instance', example: 'CAMBODIA' })
  @ApiParam({ name: 'memberClass', example: 'GOV' })
  @ApiParam({ name: 'member', example: 'MOI' })
  @ApiParam({ name: 'subsystem', example: 'CIVIL_REGISTRY' })
  @ApiParam({ name: 'service', example: 'getRecord' })
  @ApiHeader({ name: 'X-Road-Client', example: 'CAMBODIA/GOV/MOEYS/SIS', required: true })
  @ApiHeader({ name: 'Authorization', description: 'Bearer <member API key>', required: true })
  @ApiHeader({ name: 'X-Consent-Token', description: 'Consent JWT signed by the citizen portal (personal-data services)', required: false })
  async call(
    @Req() req: Request,
    @Res() res: Response,
    @Param('instance') instance: string,
    @Param('memberClass') memberClass: string,
    @Param('member') member: string,
    @Param('subsystem') subsystem: string,
    @Param('service') service: string,
  ): Promise<void> {
    const rawPath = (req.params as Record<string, string | string[] | undefined>)['path'];
    const path = Array.isArray(rawPath) ? rawPath.join('/') : (rawPath ?? '');
    const q = req.originalUrl.indexOf('?');
    const result = await this.proxy.handle({
      method: req.method,
      instance,
      memberClass,
      member,
      subsystem,
      service,
      path,
      query: q >= 0 ? req.originalUrl.slice(q + 1) : '',
      headers: req.headers,
      body: req.body,
    });
    res.status(result.status).set(result.headers).send(result.body);
  }
}
