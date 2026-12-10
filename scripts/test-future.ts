/**
 * pnpm test:future — the prototype features outside the MVP (today: the family book), with FEATURE_FAMILY_BOOK=true:
 *   1. unit tests of every package, the family-book ones included
 *   2. the e2e suite against servers started with the family book on (the core tests + the family-book tests)
 *   3. the CLI demo against those servers, with its family-book checks
 * The default runs (`pnpm test`, `pnpm test:e2e`, and `pnpm demo` against `pnpm start:all`) cover the MVP with it off.
 * Needs what `pnpm test:e2e` needs: `pnpm build` and the database up.
 */
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { GW, INST } from '../tests/e2e/env';
import globalSetup from '../tests/e2e/global-setup';
import globalTeardown from '../tests/e2e/global-teardown';

const ROOT = path.resolve(__dirname, '..');

function run(label: string, command: string, env: NodeJS.ProcessEnv = {}): void {
  console.log(`\n━━━ test:future · ${label} ━━━  ${command}`);
  const r = spawnSync(command, { cwd: ROOT, env: { ...process.env, ...env }, stdio: 'inherit', shell: true });
  if (r.status !== 0) {
    console.error(`\n✘ test:future · ${label} failed (exit ${r.status ?? r.signal})`);
    process.exit(r.status ?? 1);
  }
  console.log(`✔ test:future · ${label}`);
}

async function main(): Promise<void> {
  // Read by the e2e set-up (servers get FEATURE_FAMILY_BOOK=true) and by the family-book tests.
  process.env.RR_TEST_FUTURE = '1';
  process.env.FEATURE_FAMILY_BOOK = 'true';

  run('unit (family book on)', 'pnpm --filter @rr/shared --filter @rr/gateway --filter @rr/institutions test');
  run('e2e (servers with FEATURE_FAMILY_BOOK=true)', 'pnpm exec jest -c tests/jest.config.js --runInBand');

  // The demo, against fresh test servers with the family book on (same set-up as the e2e suite).
  await portsFree([GW, INST]);
  await globalSetup();
  try {
    run('demo (family-book checks included)', 'pnpm exec tsx scripts/demo.ts', { GATEWAY_URL: GW, INSTITUTIONS_URL: INST });
  } finally {
    await globalTeardown();
  }
  console.log('\n✔ test:future: unit, e2e and demo all passed with FEATURE_FAMILY_BOOK=true');
}

/** The e2e run has just stopped its servers: wait until their ports answer no more. */
async function portsFree(urls: string[], timeoutMs = 15_000): Promise<void> {
  const until = Date.now() + timeoutMs;
  for (;;) {
    const up = await Promise.all(urls.map((u) => fetch(`${u}/health`).then(() => true, () => false)));
    if (!up.some(Boolean)) return;
    if (Date.now() > until) throw new Error(`still running: ${urls.filter((_, i) => up[i]).join(', ')}`);
    await new Promise((r) => setTimeout(r, 300));
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
