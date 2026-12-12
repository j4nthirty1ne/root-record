import { HttpException, Logger } from '@nestjs/common';
import {
  EventType,
  H,
  MEMBER_CLASS,
  MEMBER_SUBSYSTEM,
  MemberCode,
  XROAD_INSTANCE,
  canonicalResponse,
  formatClientId,
  verifyEd25519,
} from '@rr/shared';
import { apiError } from './api-error';
import { instConfig } from './config';

export interface GatewayCall {
  method: 'GET' | 'POST' | 'PATCH';
  member: MemberCode;
  service: string;
  /** Trailing path, e.g. the rootRecordId. */
  path?: string;
  /** Query string parameters (e.g. `since` for getRecordUpdate). */
  query?: Record<string, string | number>;
  body?: unknown;
  consentToken?: string;
}

export interface GatewayResult<T> {
  status: number;
  body: T;
  requestId: string;
}

/**
 * The ONLY way an institution talks to another institution: HTTP via the CamDX gateway,
 * identified as its own member/subsystem. Every response signature is verified.
 */
export class GatewayClient {
  private readonly log: Logger;
  readonly clientId: string;

  constructor(readonly member: MemberCode) {
    this.clientId = formatClientId(member, MEMBER_SUBSYSTEM[member]);
    this.log = new Logger(`GatewayClient:${member}`);
  }

  private headers(consentToken?: string): Record<string, string> {
    return {
      'content-type': 'application/json',
      [H.client]: this.clientId,
      [H.authorization]: `Bearer ${instConfig.memberApiKey(this.member)}`,
      ...(consentToken ? { [H.consent]: consentToken } : {}),
    };
  }

  /** Calls a service; non-2xx responses are re-thrown with the same status and error body. */
  async call<T>(c: GatewayCall): Promise<GatewayResult<T>> {
    const res = await this.raw(c);
    if (res.status >= 400) throw new HttpException(res.body as object, res.status);
    return res as GatewayResult<T>;
  }

  /** Like call() but never throws on HTTP errors (used by probes / tests). */
  async raw(c: GatewayCall): Promise<GatewayResult<unknown>> {
    const url =
      `${instConfig.gatewayUrl()}/r1/${XROAD_INSTANCE}/${MEMBER_CLASS}/${c.member}/${MEMBER_SUBSYSTEM[c.member]}/${c.service}` +
      (c.path ? `/${encodeURIComponent(c.path)}` : '') +
      (c.query ? `?${new URLSearchParams(Object.entries(c.query).map(([k, v]): [string, string] => [k, String(v)])).toString()}` : '');
    let res: Response;
    try {
      res = await fetch(url, {
        method: c.method,
        headers: this.headers(c.consentToken),
        body: c.method === 'GET' ? undefined : JSON.stringify(c.body ?? {}),
      });
    } catch (err) {
      this.log.warn(`gateway unreachable: ${String(err)}`);
      throw apiError(502, 'GATEWAY_UNREACHABLE', 'CamDX gateway unreachable');
    }
    return this.verify(res);
  }

  /** Publish an event to the gateway outbox (record owner only). */
  async publish(eventType: EventType, subjectRootRecordId: string | null, data: unknown): Promise<{ eventId: string }> {
    const res = await fetch(`${instConfig.gatewayUrl()}/events`, {
      method: 'POST',
      headers: this.headers(),
      body: JSON.stringify({ eventType, subjectRootRecordId, data }),
    });
    const out = await this.verify(res);
    if (out.status >= 400) throw new HttpException(out.body as object, out.status);
    return out.body as { eventId: string };
  }

  private async verify(res: Response): Promise<GatewayResult<unknown>> {
    const text = await res.text();
    const requestId = res.headers.get(H.requestId) ?? '';
    const timestamp = res.headers.get(H.timestamp) ?? '';
    const signature = res.headers.get(H.responseSignature) ?? '';
    const ok = verifyEd25519(
      instConfig.gatewayPublicKey(),
      canonicalResponse({ requestId, timestamp, status: res.status, body: text }),
      signature,
    );
    if (!ok) throw apiError(502, 'GATEWAY_RESPONSE_UNSIGNED', 'Gateway response signature invalid');
    return { status: res.status, body: text ? (JSON.parse(text) as unknown) : null, requestId };
  }
}
