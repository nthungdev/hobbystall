import { fileURLToPath } from "node:url";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import type pg from "pg";

export const MIGRATION_LOCK_ID = 727901;

/** `apps/api/drizzle`, from both `src/*.ts` (tsx, vitest) and the bundled `dist/*.js`. */
export function defaultMigrationsDir(): string {
  return fileURLToPath(new URL("../drizzle", import.meta.url));
}

/** Runs pending drizzle migrations under a session advisory lock so concurrent replicas migrate once. */
export async function runMigrations(
  pool: pg.Pool,
  migrationsFolder = defaultMigrationsDir(),
): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query("SELECT pg_advisory_lock($1)", [MIGRATION_LOCK_ID]);
    try {
      await migrate(drizzle(client), { migrationsFolder });
    } finally {
      await client.query("SELECT pg_advisory_unlock($1)", [MIGRATION_LOCK_ID]);
    }
  } finally {
    client.release();
  }
}
