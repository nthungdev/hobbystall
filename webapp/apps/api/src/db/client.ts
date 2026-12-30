import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import pg from "pg";
import * as schema from "./schema";

export { schema };
export type Schema = typeof schema;
export type Db = NodePgDatabase<Schema> & { $client: pg.Pool };
export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
/** Anything that can run queries: the pool-backed db or an open transaction. */
export type Executor = Db | Tx;

export interface DbHandle {
  db: Db;
  pool: pg.Pool;
  close(): Promise<void>;
}

/**
 * `onConnectionError` hears about connections that Postgres closes, for example when it restarts. Without a listener
 * Node ends the process. The pool drops the connection and opens a new one for the next query.
 */
export function createDb(
  connectionString: string,
  max = 10,
  onConnectionError: (error: Error) => void = () => undefined,
): DbHandle {
  const pool = new pg.Pool({ connectionString, max });
  // Every client reports its own loss, also while it is in use, such as inside a transaction. The pool repeats the
  // error of an idle client and needs a listener too.
  pool.on("connect", (client) => {
    client.on("error", onConnectionError);
  });
  pool.on("error", () => undefined);
  const db = drizzle(pool, { schema });
  return { db, pool, close: () => pool.end() };
}

/** Postgres SQLSTATE of a driver error, if any. */
export function pgErrorCode(error: unknown): string | undefined {
  let current: unknown = error;
  // drizzle wraps driver errors, so the SQLSTATE may sit on `cause`.
  for (
    let depth = 0;
    depth < 4 && current !== null && typeof current === "object";
    depth++
  ) {
    const code = "code" in current ? current.code : undefined;
    if (typeof code === "string" && /^[0-9A-Z]{5}$/.test(code)) return code;
    current = "cause" in current ? current.cause : undefined;
  }
  return undefined;
}

export const UNIQUE_VIOLATION = "23505";
export const DEADLOCK_DETECTED = "40P01";
