import { execFileSync } from "node:child_process";
import pg from "pg";
import type { TestProject } from "vitest/node";
import { runMigrations } from "../../src/migrate";
import { databaseUrl, TEMPLATE_DB } from "./db-url";

declare module "vitest" {
  export interface ProvidedContext {
    testAdminDatabaseUrl: string;
  }
}

const DEFAULT_URL = "postgres://postgres:test@localhost:55432/postgres";
const CONTAINER = "hobbystall-api-test-pg";

async function reachable(url: string): Promise<boolean> {
  const client = new pg.Client({
    connectionString: url,
    connectionTimeoutMillis: 2000,
  });
  try {
    await client.connect();
    await client.query("select 1");
    return true;
  } catch {
    return false;
  } finally {
    await client.end().catch(() => undefined);
  }
}

async function waitFor(url: string, timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await reachable(url)) return;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error("Postgres did not become ready at " + new URL(url).host);
}

/** Resolves a Postgres (TEST_DATABASE_URL or a throwaway container) and builds a migrated template database. */
export default async function setup(
  project: TestProject,
): Promise<() => Promise<void>> {
  const adminUrl = process.env.TEST_DATABASE_URL || DEFAULT_URL;
  let started = false;
  if (!(await reachable(adminUrl))) {
    if (process.env.TEST_DATABASE_URL)
      throw new Error("TEST_DATABASE_URL is not reachable.");
    execFileSync(
      "docker",
      [
        "run",
        "-d",
        "--rm",
        "--name",
        CONTAINER,
        "-p",
        "55432:5432",
        "-e",
        "POSTGRES_PASSWORD=test",
        "postgres:16-alpine",
      ],
      {
        stdio: "ignore",
      },
    );
    started = true;
    await waitFor(adminUrl, 60_000);
  }

  const admin = new pg.Client({ connectionString: adminUrl });
  await admin.connect();
  await admin.query(`DROP DATABASE IF EXISTS ${TEMPLATE_DB} WITH (FORCE)`);
  await admin.query(`CREATE DATABASE ${TEMPLATE_DB}`);
  await admin.end();

  const pool = new pg.Pool({
    connectionString: databaseUrl(adminUrl, TEMPLATE_DB),
    max: 1,
  });
  await runMigrations(pool);
  await pool.end();

  project.provide("testAdminDatabaseUrl", adminUrl);
  return async () => {
    if (started)
      execFileSync("docker", ["stop", CONTAINER], { stdio: "ignore" });
  };
}
