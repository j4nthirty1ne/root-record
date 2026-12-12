/**
 * Creates/updates the root .env from .env.example, filling in any empty key:
 * Ed25519 key pairs (gateway, camdigikey, portal, MOI QR) and per-member gateway API keys.
 * Existing non-empty values are kept, so it is safe to re-run.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { ALL_MEMBER_CODES, generateEd25519KeyPair, randomToken } from '@rr/shared';

const root = path.resolve(__dirname, '..');
const examplePath = path.join(root, '.env.example');
const envPath = path.join(root, '.env');

const generated: Record<string, string> = {};
for (const name of ['GATEWAY', 'CAMDIGIKEY', 'PORTAL', 'MOI_QR']) {
  const kp = generateEd25519KeyPair();
  generated[`${name}_PRIVATE_KEY`] = kp.privateKey;
  generated[`${name}_PUBLIC_KEY`] = kp.publicKey;
}
for (const m of ALL_MEMBER_CODES) generated[`MEMBER_KEY_${m}`] = `mk_${m.toLowerCase()}_${randomToken(24)}`;

const source = existsSync(envPath) ? readFileSync(envPath, 'utf8') : readFileSync(examplePath, 'utf8');
const seen = new Set<string>();
let filled = 0;
const lines = source.split(/\r?\n/).map((line) => {
  const m = /^([A-Z0-9_]+)=(.*)$/.exec(line);
  if (!m) return line;
  const [, key, value] = m as unknown as [string, string, string];
  seen.add(key);
  if (!value && generated[key]) {
    filled++;
    return `${key}=${generated[key]}`;
  }
  return line;
});
// Add keys that are in .env.example but missing from an older .env
for (const [key, value] of Object.entries(generated)) {
  if (!seen.has(key)) {
    lines.push(`${key}=${value}`);
    filled++;
  }
}
writeFileSync(envPath, lines.join('\n'));
console.log(`.env written (${filled} key(s) generated) → ${envPath}`);
