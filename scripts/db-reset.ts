/**
 * pnpm db:reset          drop all 7 schemas → migrate → seed
 * pnpm db:migrate        migrate deploy only (each schema's own Prisma project)
 * pnpm db:seed           seed only
 */
import { loadRootEnv } from '@rr/shared';
import { resetDatabase } from './lib/db';

loadRootEnv();
const migrateOnly = process.argv.includes('--migrate-only');
const seedOnly = process.argv.includes('--seed-only');

resetDatabase({
  drop: !migrateOnly && !seedOnly,
  migrate: !seedOnly,
  seed: !migrateOnly,
})
  .then(() => console.log('database ready'))
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
