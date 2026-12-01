import { existsSync } from 'node:fs';
import path from 'node:path';
import { config } from 'dotenv';

/** Walk up from `start` to the monorepo root (the folder with pnpm-workspace.yaml). */
export function findRepoRoot(start: string = process.cwd()): string {
  let dir = path.resolve(start);
  for (;;) {
    if (existsSync(path.join(dir, 'pnpm-workspace.yaml'))) return dir;
    const parent = path.dirname(dir);
    if (parent === dir) return path.resolve(start);
    dir = parent;
  }
}

let loaded = false;

/** Load the single root .env once. Real environment variables always win. */
export function loadRootEnv(): void {
  if (loaded) return;
  loaded = true;
  const file = path.join(findRepoRoot(__dirname), '.env');
  if (existsSync(file)) config({ path: file, quiet: true });
}

export function requireEnv(name: string): string {
  loadRootEnv();
  const value = process.env[name];
  if (!value) throw new Error(`Missing required environment variable ${name} (run \`pnpm keys:gen\` and check .env)`);
  return value;
}

export function optionalEnv(name: string, fallback: string): string {
  loadRootEnv();
  return process.env[name] || fallback;
}
