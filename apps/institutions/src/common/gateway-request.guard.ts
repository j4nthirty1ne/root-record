import { CanActivate, ExecutionContext, Injectable, RawBodyRequest } from '@nestjs/common';
import { ErrorCode, H, canonicalRequest, isFresh, verifyEd25519 } from '@rr/shared';
import type { Request } from 'express';
import { apiError } from './api-error';
import { instConfig } from './config';

export interface GatewayRequestInfo {
  client: string;
  requestId: string;
}

export type GatewayRequest = RawBodyRequest<Request> & { gateway?: GatewayRequestInfo };

function header(req: Request, name: string): string | undefined {
  const v = req.headers[name];
  return Array.isArray(v) ? v[0] : v;
}

/**
 * Provider-side half of the isolation rule: endpoints guarded by this can only be
 * reached through the CamDX gateway — the request must carry a fresh gateway
 * Ed25519 signature over method, path, request id, timestamp, client and body hash.
 */
@Injectable()
export class GatewayRequestGuard implements CanActivate {
  canActivate(ctx: ExecutionContext): boolean {
    const req = ctx.switchToHttp().getRequest<GatewayRequest>();
    const signature = header(req, H.gatewaySignature);
    const requestId = header(req, H.requestId);
    const timestamp = header(req, H.timestamp);
    const client = header(req, H.client);
    if (!signature || !requestId || !timestamp || !client) {
      throw apiError(403, ErrorCode.GATEWAY_SIGNATURE_REQUIRED, 'This endpoint is only reachable through the CamDX gateway');
    }
    if (!isFresh(timestamp)) {
      throw apiError(403, ErrorCode.GATEWAY_SIGNATURE_INVALID, 'Gateway signature timestamp outside the allowed window');
    }
    const body = req.rawBody ? req.rawBody.toString('utf8') : '';
    const data = canonicalRequest({ method: req.method, path: req.originalUrl, requestId, timestamp, client, body });
    if (!verifyEd25519(instConfig.gatewayPublicKey(), data, signature)) {
      throw apiError(403, ErrorCode.GATEWAY_SIGNATURE_INVALID, 'Gateway signature does not verify');
    }
    req.gateway = { client, requestId };
    return true;
  }
}
