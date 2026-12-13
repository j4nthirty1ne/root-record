import { Injectable, Logger } from '@nestjs/common';
import {
  ErrorCode,
  H,
  RecordField,
  MEMBER_CLASS,
  XROAD_INSTANCE,
  ageInYears,
  canonicalRequest,
  canonicalResponse,
  describePick,
  intersectPaths,
  isValidKidc,
  signEd25519,
} from '@rr/shared';
import { randomUUID } from 'node:crypto';
import { AuditEntry, AuditService } from '../audit/audit.service';
import { bodyFieldPaths } from '../audit/hash-chain';
import { effectiveFields, filterBody } from '../common/field-filter';
import { GatewayError } from '../common/gateway-error';
import { gatewayConfig } from '../config';
import { verifyConsentToken } from '../consent/consent-verifier';
import { PrismaService } from '../prisma.service';
import { RegistryService } from '../registry/registry.service';

export interface ProxyInput {
  method: string;
  instance: string;
  memberClass: string;
  member: string;
  subsystem: string;
  service: string;
  /** Trailing path after the service code (without leading slash). */
  path: string;
  /** Raw query string without '?'. */
  query: string;
  headers: Record<string, string | string[] | undefined>;
  body: unknown;
}

export interface SignedResponse {
  status: number;
  body: string;
  headers: Record<string, string>;
}

@Injectable()
export class ProxyService {
  private readonly log = new Logger('Proxy');

  constructor(
    private readonly registry: RegistryService,
    private readonly audit: AuditService,
    private readonly prisma: PrismaService,
  ) {}

  async handle(input: ProxyInput): Promise<SignedResponse> {
    const requestId = randomUUID();
    const clientHeader = input.headers[H.client];
    const entry: AuditEntry = {
      requestId,
      client: (Array.isArray(clientHeader) ? clientHeader[0] : clientHeader) ?? 'UNKNOWN',
      service: `${input.member}/${input.subsystem}/${input.service}`,
      status: 'ERROR',
      httpStatus: 500,
      kind: 'REQUEST',
      providerMember: input.member,
      // Names of the fields the client sent (never their values).
      fieldsSent: ['GET', 'HEAD'].includes(input.method.toUpperCase()) ? [] : bodyFieldPaths(input.body),
    };
    let result: SignedResponse | null = null;

    try {
      result = await this.process(input, entry, requestId);
      return result;
    } finally {
      if (result) {
        entry.responseTimestamp = result.headers[H.timestamp] ?? null;
        entry.responseSignature = result.headers[H.responseSignature] ?? null;
      }
      await this.audit.write(entry);
    }
  }

  private async process(input: ProxyInput, entry: AuditEntry, requestId: string): Promise<SignedResponse> {
    const cfg = gatewayConfig();
    try {
      if (input.path && !/^[A-Za-z0-9_-]+$/.test(input.path)) {
        throw new GatewayError(400, ErrorCode.INVALID_PATH, 'Trailing path must be a single identifier segment', 'BAD_REQUEST');
      }
      if (input.instance !== XROAD_INSTANCE || input.memberClass !== MEMBER_CLASS) {
        throw new GatewayError(404, ErrorCode.UNKNOWN_INSTANCE, `Unknown instance ${input.instance}/${input.memberClass}`, 'NOT_FOUND');
      }

      // 1. Who is calling?
      const client = await this.registry.authenticateClient(input.headers);
      entry.client = client.clientId;

      // 2. Which service?
      const svc = await this.registry.findService(input.member, input.subsystem, input.service, input.method);
      if (!svc) {
        throw new GatewayError(404, ErrorCode.SERVICE_NOT_FOUND, `No ${input.method} service ${entry.service}`, 'NOT_FOUND');
      }

      let subject: string | null = null;
      if (svc.subjectInPath) {
        if (!input.path || input.path.includes('/')) {
          throw new GatewayError(400, ErrorCode.INVALID_PATH, 'Expected exactly one path segment: the rootRecordId', 'BAD_REQUEST');
        }
        if (!isValidKidc(input.path)) {
          throw new GatewayError(400, ErrorCode.INVALID_SUBJECT, 'The subject in the path must be a valid KIDC (10 digits, Mod 11 check digit)', 'BAD_REQUEST');
        }
        subject = input.path;
        entry.subjectRootRecordId = subject;
      } else if (input.body && typeof input.body === 'object' && typeof (input.body as Record<string, unknown>).subjectRootRecordId === 'string') {
        // e.g. createConsentRequest: audit it against the child it is about (family view)
        entry.subjectRootRecordId = (input.body as Record<string, string>).subjectRootRecordId;
      }

      // 3. Is this client allowed to call it at all?
      const acl = await this.registry.findAcl(client.member, client.subsystem, svc.id);
      if (!acl) {
        throw new GatewayError(403, ErrorCode.ACCESS_DENIED, `${client.clientId} is not allowed to call ${entry.service}`);
      }

      // 4. Consent for personal data — or, for a holder-only service, proof that the client already holds the record.
      let allowed: string[] | null = svc.filterResponse ? effectiveFields(acl.allowedFields) : null;
      if (svc.holderOnly) {
        const holder = subject
          ? await this.prisma.subjectHolder.findUnique({ where: { memberCode_subjectRootRecordId: { memberCode: client.member, subjectRootRecordId: subject } } })
          : null;
        if (!holder) {
          throw new GatewayError(403, ErrorCode.NOT_A_HOLDER, `${client.member} never received this record, so it cannot pull its corrections`);
        }
        // Only what it already holds (∩ ACL): a correction never widens what a holder has.
        allowed = intersectPaths(holder.fieldsHeld, effectiveFields(acl.allowedFields));
        if (acl.allowedFields.includes(RecordField.kidc) && !allowed.includes(RecordField.kidc)) allowed.unshift(RecordField.kidc);
        entry.fieldsRequested = allowed;
      } else if (svc.returnsPersonalData) {
        const rawToken = input.headers[H.consent];
        const token = Array.isArray(rawToken) ? rawToken[0] : rawToken;
        if (!token) {
          throw new GatewayError(403, ErrorCode.CONSENT_REQUIRED, 'This service returns personal data: an X-Consent-Token from the citizen portal is required');
        }
        const check = verifyConsentToken(token, cfg.portalPublicKey, {
          requesterMember: client.member,
          subjectRootRecordId: subject,
          purposes: acl.purposes,
        });
        if (!check.ok) {
          throw new GatewayError(403, ErrorCode.CONSENT_INVALID, `Consent token rejected: ${check.reason}`);
        }
        // Withdrawn by the family in the citizen portal (consent.revoked): refused even though it has not expired.
        const revoked = await this.prisma.revokedConsent.findUnique({ where: { consentId: check.claims.jti } });
        if (revoked) {
          entry.consentId = check.claims.jti;
          throw new GatewayError(403, ErrorCode.CONSENT_REVOKED, `The family withdrew this consent on ${revoked.revokedAt.toISOString()}`);
        }
        entry.consentId = check.claims.jti;
        entry.purpose = check.claims.purpose;
        entry.fieldsRequested = check.claims.fields;
        allowed = effectiveFields(acl.allowedFields, check.claims.fields);
      } else if (allowed) {
        entry.fieldsRequested = allowed;
      }

      // 5. Forward to the provider, signed by the gateway.
      const upstreamPath = svc.upstreamPath.replace('{path}', encodeURI(input.path)) + (input.query ? `?${input.query}` : '');
      const method = input.method.toUpperCase();
      const bodyStr = method === 'GET' || method === 'HEAD' ? '' : JSON.stringify(input.body ?? {});
      const timestamp = new Date().toISOString();
      const signature = signEd25519(
        cfg.gatewayPrivateKey,
        canonicalRequest({ method, path: upstreamPath, requestId, timestamp, client: client.clientId, body: bodyStr }),
      );
      entry.requestSignature = signature;

      let upstream: Response;
      try {
        upstream = await fetch(svc.subsystem.baseUrl + upstreamPath, {
          method,
          headers: {
            'content-type': 'application/json',
            [H.client]: client.clientId,
            [H.requestId]: requestId,
            [H.timestamp]: timestamp,
            [H.gatewaySignature]: signature,
          },
          body: bodyStr || undefined,
        });
      } catch (err) {
        this.log.warn(`upstream unreachable: ${String(err)}`);
        throw new GatewayError(502, ErrorCode.UPSTREAM_UNREACHABLE, `Provider ${input.member}/${input.subsystem} unreachable`, 'UPSTREAM_ERROR');
      }

      const text = await upstream.text();
      let json: unknown = null;
      try {
        json = text ? JSON.parse(text) : null;
      } catch {
        json = { raw: text };
      }

      if (!upstream.ok) {
        entry.status = 'UPSTREAM_ERROR';
        entry.httpStatus = upstream.status;
        entry.detail = typeof json === 'object' && json && 'error' in json ? String((json as { error: unknown }).error) : null;
        return this.respond(upstream.status, json, requestId);
      }

      // 6. Service-level age policy, checked on the provider's answer BEFORE anything is released.
      if (acl.minSubjectAge !== null) {
        const dob = json && typeof json === 'object' ? (json as { dob?: unknown }).dob : undefined;
        const age = typeof dob === 'string' ? ageInYears(dob) : -1;
        if (age < acl.minSubjectAge) {
          throw new GatewayError(
            403,
            ErrorCode.SUBJECT_TOO_YOUNG,
            `${client.member} may only receive records of subjects aged ${acl.minSubjectAge}+ (subject is ${age < 0 ? 'unknown' : age}) — nothing released`,
          );
        }
      }

      // 7. Field-level minimisation.
      let out = json;
      if (allowed) {
        const picked = filterBody(json, allowed);
        out = picked;
        // Audit at path level: a school that gets the parents' names shows `mother.lastNameKh`, … returned
        // and `mother.idNumber`, `mother.dob`, … stripped.
        const { returned, stripped } = describePick(json, picked);
        entry.fieldsReturned = returned;
        entry.fieldsStripped = stripped;
      }
      if (svc.returnsPersonalData && !svc.holderOnly && subject) {
        await this.rememberHolder(client.member, subject, entry.fieldsReturned ?? []);
      }

      entry.status = 'OK';
      entry.httpStatus = upstream.status;
      return this.respond(upstream.status, out, requestId);
    } catch (err) {
      if (err instanceof GatewayError) {
        entry.status = err.auditStatus;
        entry.httpStatus = err.status;
        entry.detail = err.code;
        return this.respond(err.status, { error: err.code, message: err.message, requestId }, requestId);
      }
      this.log.error(err);
      entry.status = 'ERROR';
      entry.httpStatus = 500;
      entry.detail = String(err);
      return this.respond(500, { error: 'INTERNAL', message: 'Gateway error', requestId }, requestId);
    }
  }

  /** Sign the response body and attach X-Road request id + timestamp headers. */
  respond(status: number, body: unknown, requestId: string): SignedResponse {
    const bodyStr = body === null || body === undefined ? '' : JSON.stringify(body);
    const timestamp = new Date().toISOString();
    const signature = signEd25519(gatewayConfig().gatewayPrivateKey, canonicalResponse({ requestId, timestamp, status, body: bodyStr }));
    return {
      status,
      body: bodyStr,
      headers: {
        'content-type': 'application/json; charset=utf-8',
        [H.requestId]: requestId,
        [H.timestamp]: timestamp,
        [H.responseSignature]: signature,
      },
    };
  }

  private async rememberHolder(memberCode: string, subject: string, fields: string[]): Promise<void> {
    const existing = await this.prisma.subjectHolder.findUnique({
      where: { memberCode_subjectRootRecordId: { memberCode, subjectRootRecordId: subject } },
    });
    const fieldsHeld = [...new Set([...(existing?.fieldsHeld ?? []), ...fields])];
    await this.prisma.subjectHolder.upsert({
      where: { memberCode_subjectRootRecordId: { memberCode, subjectRootRecordId: subject } },
      create: { memberCode, subjectRootRecordId: subject, fieldsHeld },
      update: { fieldsHeld },
    });
  }
}
