import {
  createHash,
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  KeyObject,
  randomBytes,
  sign,
  timingSafeEqual,
  verify,
} from 'node:crypto';

/** Ed25519 key pair, each key is a base64-encoded PEM so it fits on one .env line. */
export interface KeyPairB64 {
  privateKey: string;
  publicKey: string;
}

export function generateEd25519KeyPair(): KeyPairB64 {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  return {
    privateKey: Buffer.from(privateKey.export({ type: 'pkcs8', format: 'pem' }) as string).toString('base64'),
    publicKey: Buffer.from(publicKey.export({ type: 'spki', format: 'pem' }) as string).toString('base64'),
  };
}

const keyCache = new Map<string, KeyObject>();

function privateKeyFrom(b64: string): KeyObject {
  const cached = keyCache.get(b64);
  if (cached) return cached;
  const key = createPrivateKey(Buffer.from(b64, 'base64').toString('utf8'));
  keyCache.set(b64, key);
  return key;
}

function publicKeyFrom(b64: string): KeyObject {
  const cached = keyCache.get(b64);
  if (cached) return cached;
  const key = createPublicKey(Buffer.from(b64, 'base64').toString('utf8'));
  keyCache.set(b64, key);
  return key;
}

export function signEd25519(privateKeyB64: string, data: string): string {
  return sign(null, Buffer.from(data, 'utf8'), privateKeyFrom(privateKeyB64)).toString('base64url');
}

export function verifyEd25519(publicKeyB64: string, data: string, signature: string): boolean {
  try {
    const sig = Buffer.from(signature, 'base64url');
    // Reject non-canonical encodings (e.g. altered padding bits in the last char) — one token, one spelling.
    if (sig.toString('base64url') !== signature) return false;
    return verify(null, Buffer.from(data, 'utf8'), publicKeyFrom(publicKeyB64), sig);
  } catch {
    return false;
  }
}

export function sha256Hex(data: string | Buffer): string {
  return createHash('sha256').update(data).digest('hex');
}

export function randomToken(bytes = 32): string {
  return randomBytes(bytes).toString('base64url');
}

export function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && timingSafeEqual(ab, bb);
}

/** String the gateway signs when it forwards a request to a provider. */
export function canonicalRequest(p: {
  method: string;
  path: string;
  requestId: string;
  timestamp: string;
  client: string;
  body: string;
}): string {
  return [p.method.toUpperCase(), p.path, p.requestId, p.timestamp, p.client, sha256Hex(p.body)].join('\n');
}

/** String the gateway signs over every response it returns. */
export function canonicalResponse(p: { requestId: string; timestamp: string; status: number; body: string }): string {
  return [p.requestId, p.timestamp, String(p.status), sha256Hex(p.body)].join('\n');
}

/** Max clock skew accepted on signed gateway requests. */
export const MAX_SKEW_MS = 5 * 60 * 1000;

export function isFresh(timestampIso: string, now = Date.now()): boolean {
  const t = Date.parse(timestampIso);
  return Number.isFinite(t) && Math.abs(now - t) <= MAX_SKEW_MS;
}
