import { sql } from "drizzle-orm";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { createDb, type DbHandle } from "../../src/db/client";
import { createTestDb, type TestDb } from "../helpers";

let testDb: TestDb;
let handle: DbHandle;
const lost = vi.fn<(error: Error) => void>();
beforeAll(async () => {
  testDb = await createTestDb();
  handle = createDb(testDb.url, 2, lost);
});
afterAll(async () => {
  await handle.close();
  await testDb.destroy();
});

/** Ends every connection of `handle`, as a Postgres restart does. */
async function dropConnections(expected: number): Promise<void> {
  const { rows } = await testDb.db.execute(sql`
    select pg_terminate_backend(pid) from pg_stat_activity
    where datname = current_database() and pid <> pg_backend_pid()`);
  expect(rows).toHaveLength(expected);
}

// Without a listener Node throws the "error" event, which ends the API process and fails this test run.
it("reports connections that Postgres closes and answers the next query", async () => {
  await handle.db.execute(sql`select 1`);
  await dropConnections(1);
  await vi.waitFor(() => expect(lost).toHaveBeenCalledTimes(1));
  expect(lost.mock.calls[0]?.[0]).toBeInstanceOf(Error);
  expect((await handle.db.execute(sql`select 1 as n`)).rows).toEqual([
    { n: 1 },
  ]);
});

it("fails only the open transaction when its connection is closed", async () => {
  lost.mockClear();
  await expect(
    handle.db.transaction(async (tx) => {
      await tx.execute(sql`select 1`);
      await dropConnections(1);
      await vi.waitFor(() => expect(lost).toHaveBeenCalled());
      await tx.execute(sql`select 1`);
    }),
  ).rejects.toThrow();
  expect((await handle.db.execute(sql`select 1 as n`)).rows).toEqual([
    { n: 1 },
  ]);
});
