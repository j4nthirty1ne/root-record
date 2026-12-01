import { requireEnv, signEd25519, verifyEd25519 } from '@rr/shared';

/**
 * QR token printed on the birth certificate. It carries NO personal data: only an
 * opaque token id, the issuing commune code and issue date, signed by MOI.
 * Format: base64url(json).signature
 */
export interface QrPayload {
  /** Opaque id → RootRecord.qrTokenId */
  q: string;
  /** Issuing commune code */
  c: string;
  /** Issue date YYYY-MM-DD */
  d: string;
  v: 1;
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
    return p.v === 1 && p.q && p.c && p.d ? p : null;
  } catch {
    return null;
  }
}
