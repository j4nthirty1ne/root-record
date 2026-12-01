import { signEd25519, verifyEd25519 } from './crypto';

/**
 * Minimal EdDSA (Ed25519) JWT. Implemented on node:crypto so it works the same
 * under Nest (CommonJS), tsx and Jest without ESM-only dependencies.
 */
const HEADER = { alg: 'EdDSA', typ: 'JWT' } as const;

function b64urlJson(value: unknown): string {
  return Buffer.from(JSON.stringify(value), 'utf8').toString('base64url');
}

export function signJwt(claims: object, privateKeyB64: string): string {
  const signingInput = `${b64urlJson(HEADER)}.${b64urlJson(claims)}`;
  return `${signingInput}.${signEd25519(privateKeyB64, signingInput)}`;
}

export type JwtVerifyResult<T> =
  | { ok: true; claims: T }
  | { ok: false; reason: 'MALFORMED' | 'BAD_ALGORITHM' | 'BAD_SIGNATURE' | 'EXPIRED' };

export function verifyJwt<T extends { exp?: number }>(
  token: string,
  publicKeyB64: string,
  nowSec = Math.floor(Date.now() / 1000),
): JwtVerifyResult<T> {
  const parts = token.split('.');
  if (parts.length !== 3) return { ok: false, reason: 'MALFORMED' };
  const [h, p, s] = parts as [string, string, string];
  let header: { alg?: string };
  let claims: T;
  try {
    header = JSON.parse(Buffer.from(h, 'base64url').toString('utf8')) as { alg?: string };
    claims = JSON.parse(Buffer.from(p, 'base64url').toString('utf8')) as T;
  } catch {
    return { ok: false, reason: 'MALFORMED' };
  }
  if (header.alg !== 'EdDSA') return { ok: false, reason: 'BAD_ALGORITHM' };
  if (!verifyEd25519(publicKeyB64, `${h}.${p}`, s)) return { ok: false, reason: 'BAD_SIGNATURE' };
  if (typeof claims.exp !== 'number' || claims.exp <= nowSec) return { ok: false, reason: 'EXPIRED' };
  return { ok: true, claims };
}

/** Decode without verifying — only for display/debugging. */
export function decodeJwtUnsafe<T>(token: string): T | null {
  try {
    const payload = token.split('.')[1];
    return payload ? (JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as T) : null;
  } catch {
    return null;
  }
}
