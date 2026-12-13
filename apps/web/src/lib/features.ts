import { INST_URL } from './env';

/**
 * Prototype features kept out of the MVP demo (see README, "Future plan").
 *
 * VITE_FEATURE_FAMILY_BOOK=true|false fixes the flag when the app is built. Left empty (the default), the app
 * follows the institutions server (GET /health → features), so `FEATURE_FAMILY_BOOK=true` in the root .env and a
 * restart of `pnpm start:all` are enough: no rebuild.
 */
export interface Features {
  /** Family book (សៀវភៅគ្រួសារ) at the commune police post. */
  familyBook: boolean;
  /** Commune screen: import a birth from the CamDX Hackathon sandbox (server: SANDBOX_ENABLED + team token). */
  camdxSandbox: boolean;
}

const fixed = (v: string | undefined): boolean | undefined => (v === 'true' ? true : v === 'false' ? false : undefined);
const FIXED_FAMILY_BOOK = fixed(import.meta.env.VITE_FEATURE_FAMILY_BOOK as string | undefined);

/** Read once at start-up (loadFeatures), before the first render. Off until the server says otherwise. */
export const FEATURES: Features = { familyBook: FIXED_FAMILY_BOOK ?? false, camdxSandbox: false };

/** Ask the institutions server which prototype features are on. Short timeout: if it does not answer, stay on the MVP. */
export async function loadFeatures(): Promise<Features> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 1500);
  try {
    const res = await fetch(`${INST_URL}/health`, { signal: ctl.signal });
    const body = (await res.json()) as { features?: Partial<Features> };
    if (FIXED_FAMILY_BOOK === undefined) FEATURES.familyBook = body.features?.familyBook === true;
    FEATURES.camdxSandbox = body.features?.camdxSandbox === true;
  } catch {
    /* server not reachable yet: keep the MVP default */
  } finally {
    clearTimeout(timer);
  }
  return FEATURES;
}
