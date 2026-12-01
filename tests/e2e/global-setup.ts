import { ChildProcess, spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { ROOT, ensureDatabase, resetDatabase } from '../../scripts/lib/db';
import { waitFor } from '../../scripts/lib/http';
import { GW, INST, testEnv } from './env';

declare global {
  var __RR_PROCS__: ChildProcess[] | undefined;
}

export default async function globalSetup(): Promise<void> {
  const env = testEnv();
  for (const entry of ['apps/gateway/dist/main.js', 'apps/institutions/dist/main.js']) {
    if (!existsSync(path.join(ROOT, entry))) throw new Error(`${entry} missing — run \`pnpm build\` before \`pnpm test:e2e\``);
  }
  await ensureDatabase(env.DIRECT_URL!);
  await resetDatabase({ drop: true, migrate: true, seed: true, env, quiet: true });

  const logs: string[] = [];
  globalThis.__RR_PROCS__ = ['apps/gateway/dist/main.js', 'apps/institutions/dist/main.js'].map((entry) => {
    const child = spawn(process.execPath, [path.join(ROOT, entry)], { cwd: ROOT, env: { ...process.env, ...env } });
    child.stdout?.on('data', (d: Buffer) => logs.push(d.toString()));
    child.stderr?.on('data', (d: Buffer) => logs.push(d.toString()));
    return child;
  });

  const up = await waitFor(async () => {
    try {
      const [a, b] = await Promise.all([fetch(`${GW}/health`), fetch(`${INST}/health`)]);
      return a.ok && b.ok;
    } catch {
      return false;
    }
  }, 30_000);
  if (!up) throw new Error(`apps did not start:\n${logs.join('').slice(-3000)}`);
}
