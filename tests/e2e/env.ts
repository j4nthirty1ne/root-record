import { loadRootEnv } from '@rr/shared';

loadRootEnv();

/**
 * `pnpm test:future` (RR_TEST_FUTURE=1): the servers run with the prototype features on (FEATURE_FAMILY_BOOK=true) and
 * the family-book tests run. Otherwise the MVP: the family book is off, whatever the root .env says.
 */
export const isFuture = (): boolean => process.env.RR_TEST_FUTURE === '1';

export const TEST_GATEWAY_PORT = 4500;
export const TEST_INSTITUTIONS_PORT = 4600;
export const GW = `http://127.0.0.1:${TEST_GATEWAY_PORT}`;
export const INST = `http://127.0.0.1:${TEST_INSTITUTIONS_PORT}`;

/** Same server as DATABASE_URL, different database (TEST_DATABASE_NAME). */
export function testDbUrl(base: string | undefined): string {
  if (!base) throw new Error('DATABASE_URL is not set (copy .env.example to .env and run pnpm keys:gen)');
  const u = new URL(base);
  u.pathname = `/${process.env.TEST_DATABASE_NAME || 'rootrecord_test'}`;
  return u.toString();
}

export function testEnv(): NodeJS.ProcessEnv {
  return {
    DATABASE_URL: testDbUrl(process.env.DATABASE_URL),
    DIRECT_URL: testDbUrl(process.env.DIRECT_URL || process.env.DATABASE_URL),
    GATEWAY_PORT: String(TEST_GATEWAY_PORT),
    INSTITUTIONS_PORT: String(TEST_INSTITUTIONS_PORT),
    GATEWAY_URL: GW,
    INSTITUTIONS_URL: INST,
    OUTBOX_INTERVAL_MS: '300',
    DEMO_PROBES: 'true',
    FEATURE_FAMILY_BOOK: isFuture() ? 'true' : 'false',
  };
}
