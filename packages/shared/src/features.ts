import { optionalEnv } from './env';

/**
 * Prototype features kept out of the MVP demo. Each is off unless the root .env (or the real
 * environment) turns it on, e.g. `FEATURE_FAMILY_BOOK=true`, then restart the servers.
 * The frontend follows the institutions server (GET /health → features) unless VITE_FEATURE_* is set.
 */
export interface Features {
  /** Family book (សៀវភៅគ្រួសារ) at the commune police post, updated after a birth (future plan). */
  familyBook: boolean;
  /**
   * Import births from the CamDX Hackathon sandbox API (read-only, fictional data) on the commune screen.
   * `SANDBOX_ENABLED=true` plus `SANDBOX_API_TOKEN` (the team token) in the root .env.
   */
  camdxSandbox: boolean;
}

const on = (name: string) => /^(1|true|yes|on)$/i.test(optionalEnv(name, 'false').trim());

export function features(): Features {
  return { familyBook: on('FEATURE_FAMILY_BOOK'), camdxSandbox: on('SANDBOX_ENABLED') && optionalEnv('SANDBOX_API_TOKEN', '').trim() !== '' };
}

export function familyBookEnabled(): boolean {
  return features().familyBook;
}
