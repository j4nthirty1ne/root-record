import { execSync } from 'node:child_process';
import path from 'node:path';
import { Client } from 'pg';

export const ROOT = path.resolve(__dirname, '..', '..');
export const SCHEMAS = ['gateway', 'moh', 'moi', 'camdigikey', 'portal', 'moeys', 'gdi', 'passport', 'police'];

function run(cmd: string, cwd: string, env: NodeJS.ProcessEnv, quiet: boolean): void {
  execSync(cmd, { cwd, env, stdio: quiet ? 'pipe' : 'inherit' });
}

/** Create the database named in `url` if it does not exist (used for the e2e test DB). */
export async function ensureDatabase(url: string): Promise<void> {
  const u = new URL(url);
  const name = u.pathname.slice(1);
  u.pathname = '/postgres';
  u.search = '';
  const c = new Client({ connectionString: u.toString() });
  await c.connect();
  try {
    const exists = await c.query('SELECT 1 FROM pg_database WHERE datname = $1', [name]);
    if (exists.rowCount === 0) await c.query(`CREATE DATABASE "${name.replace(/"/g, '')}"`);
  } finally {
    await c.end();
  }
}

export async function dropSchemas(url: string): Promise<void> {
  const c = new Client({ connectionString: url });
  await c.connect();
  try {
    for (const s of SCHEMAS) await c.query(`DROP SCHEMA IF EXISTS "${s}" CASCADE`);
  } finally {
    await c.end();
  }
}

export interface ResetOptions {
  drop?: boolean;
  migrate?: boolean;
  seed?: boolean;
  env?: NodeJS.ProcessEnv;
  quiet?: boolean;
}

/** Drop → migrate (each schema with its own Prisma project) → seed. */
export async function resetDatabase(opts: ResetOptions = {}): Promise<void> {
  const env = { ...process.env, ...opts.env };
  const quiet = opts.quiet ?? false;
  const gateway = path.join(ROOT, 'apps', 'gateway');
  const inst = path.join(ROOT, 'apps', 'institutions');
  if (opts.drop) {
    const url = env.DIRECT_URL || env.DATABASE_URL;
    if (!url) throw new Error('DIRECT_URL / DATABASE_URL not set');
    await dropSchemas(url);
    if (!quiet) console.log(`dropped schemas: ${SCHEMAS.join(', ')}`);
  }
  if (opts.migrate) {
    run('pnpm exec prisma migrate deploy', gateway, env, quiet);
    run('node prisma/each.js migrate deploy', inst, env, quiet);
  }
  if (opts.seed) {
    run('pnpm exec tsx prisma/seed.ts --wipe-runtime', gateway, env, quiet);
    run('pnpm exec tsx prisma/seed.ts', inst, env, quiet);
  }
}
