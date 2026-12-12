import { Injectable } from '@nestjs/common';
import { ErrorCode, dateOnly, fullNameEn, fullNameKh } from '@rr/shared';
import { apiError } from '../common/api-error';
import type { ConsentRequest } from './generated/prisma/client';
import { MoiPrisma } from './moi-prisma.service';

/** A consent request as MoI stores it for the portal (tokens are never listed). */
export function presentConsent(r: ConsentRequest & { consent?: { id: string; expiresAt: Date; revokedAt: Date | null; collectedAt: Date | null } | null }) {
  return {
    id: r.id,
    requesterMember: r.requesterMember,
    purpose: r.purpose,
    fields: r.fields,
    subjectRootRecordId: r.subjectRootRecordId,
    subjectNameKh: r.subjectNameKh,
    subjectNameLatin: r.subjectNameLatin,
    subjectDateOfBirth: r.subjectDateOfBirth,
    approverRule: r.approverRule,
    guardianNids: r.guardianNids,
    status: r.status,
    approverAccountId: r.approverAccountId,
    approverName: r.approverName,
    approverRole: r.approverRole,
    decidedAt: r.decidedAt?.toISOString() ?? null,
    createdAt: r.createdAt.toISOString(),
    consentId: r.consent?.id ?? null,
    consentExpiresAt: r.consent?.expiresAt.toISOString() ?? null,
  };
}
export type StoredConsent = ReturnType<typeof presentConsent>;

/**
 * Consent requests and decisions: the family decides in the citizen portal, MoI stores them (the portal keeps no
 * personal data). The subject's name, date of birth and guardians come from MoI's own root record.
 */
@Injectable()
export class ConsentStoreService {
  constructor(private readonly db: MoiPrisma) {}

  /** Each subject's own ID card number, read now (a young person may have got a card since the request). */
  private async withSubjectNid(rows: StoredConsent[]) {
    const kidcs = [...new Set(rows.map((r) => r.subjectRootRecordId))];
    const cards = kidcs.length ? await this.db.nationalIdCitizen.findMany({ where: { rootRecordId: { in: kidcs } }, select: { nid: true, rootRecordId: true } }) : [];
    const nidOf = new Map(cards.map((c) => [c.rootRecordId, c.nid]));
    return rows.map((r) => ({ ...r, subjectNid: nidOf.get(r.subjectRootRecordId) ?? null }));
  }

  async create(input: { requesterMember: string; purpose: string; fields: string[]; subjectRootRecordId: string; approverRule: string }) {
    const rec = await this.db.rootRecord.findUnique({ where: { rootRecordId: input.subjectRootRecordId } });
    if (!rec || rec.status !== 'ACTIVE') throw apiError(404, ErrorCode.NOT_FOUND, `Root record ${input.subjectRootRecordId} not found`);
    const r = await this.db.consentRequest.create({
      data: {
        requesterMember: input.requesterMember,
        purpose: input.purpose,
        fields: [...new Set(input.fields)],
        subjectRootRecordId: input.subjectRootRecordId,
        subjectNameKh: fullNameKh(rec),
        subjectNameLatin: fullNameEn(rec),
        subjectDateOfBirth: dateOnly(rec.dob),
        approverRule: input.approverRule,
        guardianNids: [rec.motherIdNumber, rec.fatherIdNumber].filter((n): n is string => !!n),
      },
      include: { consent: true },
    });
    return presentConsent(r);
  }

  async get(id: string) {
    const r = await this.db.consentRequest.findUnique({ where: { id }, include: { consent: true } });
    if (!r) throw apiError(404, ErrorCode.NOT_FOUND, `Consent request ${id} not found`);
    return (await this.withSubjectNid([presentConsent(r)]))[0]!;
  }

  /** For one person: requests where they are a guardian or the subject (pending, and the latest decisions). */
  async forPerson(nid: string | null, rootRecordId: string | null) {
    const mine = [...(nid ? [{ guardianNids: { has: nid } }] : []), ...(rootRecordId ? [{ subjectRootRecordId: rootRecordId }] : [])];
    if (!mine.length) return { pending: [], decided: [] };
    const [pending, decided] = await Promise.all([
      this.db.consentRequest.findMany({ where: { status: 'PENDING', OR: mine }, orderBy: { createdAt: 'desc' }, include: { consent: true } }),
      this.db.consentRequest.findMany({ where: { status: { not: 'PENDING' }, OR: mine }, orderBy: { decidedAt: 'desc' }, take: 20, include: { consent: true } }),
    ]);
    return { pending: await this.withSubjectNid(pending.map(presentConsent)), decided: await this.withSubjectNid(decided.map(presentConsent)) };
  }

  /** Family view: every request about a subject. */
  async forSubject(subject: string) {
    const rows = await this.db.consentRequest.findMany({ where: { subjectRootRecordId: subject }, orderBy: { createdAt: 'asc' }, include: { consent: true } });
    return { requests: await this.withSubjectNid(rows.map(presentConsent)) };
  }

  /** The family decided in the portal. Approved: the portal-signed token is kept here until the requester collects it. */
  async decide(
    id: string,
    d: {
      status: 'APPROVED' | 'REJECTED';
      approverAccountId: string;
      approverName: string;
      approverRole?: string;
      consent?: { id: string; token: string; tokenHash: string; issuedAt: string; expiresAt: string };
    },
  ) {
    const r = await this.db.consentRequest.findUnique({ where: { id } });
    if (!r) throw apiError(404, ErrorCode.NOT_FOUND, `Consent request ${id} not found`);
    if (r.status !== 'PENDING') throw apiError(409, ErrorCode.CONSENT_REQUEST_CLOSED, `Consent request is already ${r.status}`);
    if (d.status === 'APPROVED' && !d.consent) throw apiError(400, ErrorCode.VALIDATION_FAILED, 'An approval carries the signed consent');
    await this.db.$transaction([
      this.db.consentRequest.update({
        where: { id },
        data: { status: d.status, approverAccountId: d.approverAccountId, approverName: d.approverName, approverRole: d.approverRole ?? null, decidedAt: new Date() },
      }),
      ...(d.status === 'APPROVED' && d.consent
        ? [
            this.db.consent.create({
              data: { id: d.consent.id, requestId: id, token: d.consent.token, tokenHash: d.consent.tokenHash, issuedAt: new Date(d.consent.issuedAt), expiresAt: new Date(d.consent.expiresAt) },
            }),
          ]
        : []),
    ]);
    return this.get(id);
  }

  /** Withdrawn by the family (CamDX was told first by the portal). */
  async revoke(id: string, revokedAt: string) {
    const r = await this.db.consentRequest.findUnique({ where: { id }, include: { consent: true } });
    if (!r || !r.consent) throw apiError(404, ErrorCode.NOT_FOUND, `Consent request ${id} not found`);
    if (r.status !== 'APPROVED') throw apiError(409, ErrorCode.CONSENT_REQUEST_CLOSED, `Only an approved consent can be withdrawn (this one is ${r.status})`);
    await this.db.$transaction([
      this.db.consentRequest.update({ where: { id }, data: { status: 'REVOKED' } }),
      this.db.consent.update({ where: { id: r.consent.id }, data: { revokedAt: new Date(revokedAt), token: null } }),
    ]);
    return this.get(id);
  }

  /** The requester collects its token through the portal — once. */
  async collect(id: string, requesterMember: string) {
    const r = await this.db.consentRequest.findUnique({ where: { id }, include: { consent: true } });
    if (!r || r.requesterMember !== requesterMember) throw apiError(404, ErrorCode.NOT_FOUND, 'No such consent request for this requester');
    if (r.status !== 'APPROVED' || !r.consent) throw apiError(409, ErrorCode.CONSENT_REQUEST_CLOSED, `Consent request is ${r.status}`);
    if (!r.consent.token) throw apiError(410, 'TOKEN_ALREADY_COLLECTED', 'The consent token was already collected');
    await this.db.consent.update({ where: { id: r.consent.id }, data: { token: null, collectedAt: new Date() } });
    return { consentId: r.consent.id, consentToken: r.consent.token, expiresAt: r.consent.expiresAt.toISOString() };
  }
}
