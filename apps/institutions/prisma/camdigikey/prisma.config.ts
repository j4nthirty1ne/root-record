import path from 'node:path';
import { config } from 'dotenv';
import { defineConfig } from 'prisma/config';

config({ path: path.resolve(process.cwd(), '../../.env'), quiet: true });

const SCHEMA = 'camdigikey';

/** Migrations use the DIRECT connection, with ?schema= so _prisma_migrations lives in this schema. */
function migrationUrl(): string {
  const raw = process.env.DIRECT_URL || process.env.DATABASE_URL || 'postgresql://placeholder:5432/placeholder';
  const url = new URL(raw);
  url.searchParams.delete('pgbouncer');
  url.searchParams.set('schema', SCHEMA);
  return url.toString();
}

export default defineConfig({
  schema: path.resolve(process.cwd(), `prisma/${SCHEMA}/schema.prisma`),
  migrations: { path: path.resolve(process.cwd(), `prisma/${SCHEMA}/migrations`) },
  datasource: { url: migrationUrl() },
});
