import { ALL_RECORD_FIELDS, ConsentClaims, verifyJwt } from '@rr/shared';

export type ConsentCheck = { ok: true; claims: ConsentClaims } | { ok: false; reason: string };

/**
 * Verify a CamDigiKey consent token for one gateway call:
 * signature, expiry, issuer, requester (aud), subject and field list.
 */
export function verifyConsentToken(
  token: string,
  camdigikeyPublicKey: string,
  expected: { requesterMember: string; subjectRootRecordId: string | null },
  nowSec?: number,
): ConsentCheck {
  const res = verifyJwt<ConsentClaims>(token, camdigikeyPublicKey, nowSec);
  if (!res.ok) return { ok: false, reason: res.reason };
  const c = res.claims;
  if (c.iss !== 'CAMDIGIKEY') return { ok: false, reason: 'WRONG_ISSUER' };
  if (c.aud !== expected.requesterMember) return { ok: false, reason: 'WRONG_REQUESTER' };
  if (!expected.subjectRootRecordId || c.sub !== expected.subjectRootRecordId) return { ok: false, reason: 'WRONG_SUBJECT' };
  if (!c.purpose) return { ok: false, reason: 'MISSING_PURPOSE' };
  if (!Array.isArray(c.fields) || c.fields.some((f) => !ALL_RECORD_FIELDS.includes(f))) {
    return { ok: false, reason: 'BAD_FIELDS' };
  }
  return { ok: true, claims: c };
}
