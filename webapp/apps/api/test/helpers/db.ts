import { randomBytes } from "node:crypto";
import { sql } from "drizzle-orm";
import pg from "pg";
import { inject } from "vitest";
import { createDb, type DbHandle } from "../../src/db/client";
import { databaseUrl, TEMPLATE_DB } from "./db-url";

export interface TestDb extends DbHandle {
  url: string;
  /** Empties every app table (migrations bookkeeping is kept). */
  truncate(): Promise<void>;
  /** Closes the pool and drops the database. */
  destroy(): Promise<void>;
}

const TABLES = [
  "audit_log",
  "product_merge_moves",
  "product_merges",
  "entry_payments",
  "price_snapshots",
  "pokewallet_cache",
  "pokewallet_quota",
  "settings",
  "conversion_lines",
  "conversions",
  "transactions",
  "import_batches",
  "counterparties",
  "products",
  "sessions",
  "users",
];

async function adminQuery(text: string): Promise<void> {
  const client = new pg.Client({
    connectionString: inject("testAdminDatabaseUrl"),
  });
  await client.connect();
  try {
    await client.query(text);
  } finally {
    await client.end();
  }
}

/** A fresh database cloned from the migrated template (one per test file, so workers never share). */
export async function createTestDb(): Promise<TestDb> {
  const name =
    "hobbystall_test_" +
    (process.env.VITEST_POOL_ID ?? "0") +
    "_" +
    randomBytes(4).toString("hex");
  await adminQuery(`CREATE DATABASE ${name} TEMPLATE ${TEMPLATE_DB}`);
  const url = databaseUrl(inject("testAdminDatabaseUrl"), name);
  const handle = createDb(url, 5);
  return {
    ...handle,
    url,
    truncate: async () => {
      await handle.db.execute(
        sql.raw("TRUNCATE " + TABLES.join(", ") + " RESTART IDENTITY CASCADE"),
      );
    },
    destroy: async () => {
      await handle.close();
      await adminQuery(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
    },
  };
}
