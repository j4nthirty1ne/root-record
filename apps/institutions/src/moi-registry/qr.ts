import { requireEnv, signEd25519, verifyEd25519 } from '@rr/shared';

/**
 * QR token printed on the birth certificate. It carries NO personal data: only an
 * opaque token id, the issuing commune code, issue date and record version, signed by MOI.
 * Format: base64url(json).signature
 */
export interface QrPayload {
  /** Opaque id → RootRecord.qrTokenId */
  q: string;
  /** Issuing commune code */
  c: string;
  /** Issue date YYYY-MM-DD */
  d: string;
  /** Record version printed on this copy (absent = 1); a later correction supersedes it. */
  r?: number;
  v: 1;
}

/** What the public verify page says about a genuine certificate copy. */
export type CertificateStatus = 'valid' | 'revoked' | 'superseded';

/**
 * Status of the copy a (signature-checked) QR describes: revoked when the record was cancelled, superseded when
 * the record was corrected after this copy was printed, else valid. Null = the QR does not match the record.
 */
export function certificateStatus(rec: { status: string; version: number; communeCode: string }, p: QrPayload): CertificateStatus | null {
  if (rec.status !== 'ACTIVE') return 'revoked';
  if ((p.r ?? 1) < rec.version) return 'superseded';
  return rec.communeCode === p.c && (p.r ?? 1) === rec.version ? 'valid' : null;
}

export function signQr(payload: QrPayload): string {
  const body = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  return `${body}.${signEd25519(requireEnv('MOI_QR_PRIVATE_KEY'), body)}`;
}

export function verifyQr(token: string): QrPayload | null {
  const [body, sig] = token.split('.');
  if (!body || !sig || !verifyEd25519(requireEnv('MOI_QR_PUBLIC_KEY'), body, sig)) return null;
  try {
    const p = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as QrPayload;
    return p.v === 1 && p.q && p.c && p.d && (p.r === undefined || (Number.isInteger(p.r) && p.r >= 1)) ? p : null;
  } catch {
    return null;
  }
}
