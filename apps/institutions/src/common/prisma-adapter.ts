import { PrismaPg } from '@prisma/adapter-pg';
import { instConfig } from './config';

/**
 * Runtime adapter over the pooled DATABASE_URL. Each institution module creates its
 * own client (and pool) from its own generated Prisma client, which only knows its schema.
 */
export function pgAdapter(): PrismaPg {
  return new PrismaPg({ connectionString: instConfig.databaseUrl(), max: 5 });
}
