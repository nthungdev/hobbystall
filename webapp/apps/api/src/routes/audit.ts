import { auditListQuerySchema } from "@hobbystall/shared";
import { Hono } from "hono";
import type { AppEnv } from "../context";
import { ok, parseQuery } from "../lib/http";
import { requireRole } from "../middleware/require-role";
import { listAudit } from "../services/audit";

export const auditRoutes = new Hono<AppEnv>().get(
  "/",
  requireRole("admin"),
  async (c) => {
    const query = parseQuery(c, auditListQuerySchema);
    const { rows, total } = await listAudit(c.get("db"), query);
    return ok(c, rows, { page: query.page, pageSize: query.pageSize, total });
  },
);
