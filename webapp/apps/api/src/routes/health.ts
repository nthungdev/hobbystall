import type { Ready } from "@hobbystall/shared";
import { sql } from "drizzle-orm";
import { Hono } from "hono";
import type { AppEnv } from "../context";

export const healthRoutes = new Hono<AppEnv>()
  .get("/healthz", (c) => c.json({ ok: true }))
  .get("/readyz", async (c) => {
    const { db, readiness } = c.get("app");
    let dbOk = false;
    try {
      await db.execute(sql`select 1`);
      dbOk = true;
    } catch {
      dbOk = false;
    }
    const body: Ready = {
      ok: dbOk && readiness.migrations,
      db: dbOk,
      migrations: readiness.migrations,
    };
    return c.json(body, body.ok ? 200 : 503);
  });
