import {
  conversionListQuerySchema,
  EXPORT_CONTENT_TYPE,
  exportParamsSchema,
  inventoryListQuerySchema,
  transactionListQuerySchema,
} from "@hobbystall/shared";
import { Hono } from "hono";
import type { AppEnv } from "../context";
import { parseParams, parseQuery } from "../lib/http";
import { today } from "../lib/today";
import { requireRole } from "../middleware/require-role";
import {
  conversionsCsv,
  exportFilename,
  inventoryCsv,
  transactionsCsv,
} from "../services/exports";

export const exportsRoutes = new Hono<AppEnv>().get(
  "/:kind{[a-z]+\\.csv}",
  requireRole("viewer"),
  async (c) => {
    const { kind } = parseParams(c, exportParamsSchema);
    const db = c.get("db");
    let csv: string;
    if (kind === "transactions")
      csv = await transactionsCsv(
        db,
        parseQuery(c, transactionListQuerySchema),
      );
    else if (kind === "conversions")
      csv = await conversionsCsv(db, parseQuery(c, conversionListQuerySchema));
    else csv = await inventoryCsv(db, parseQuery(c, inventoryListQuerySchema));
    return c.body(csv, 200, {
      "Content-Type": EXPORT_CONTENT_TYPE,
      "Content-Disposition":
        'attachment; filename="' +
        exportFilename(c.get("app").env.APP_NAME, kind, today(c)) +
        '"',
      "Cache-Control": "no-store",
    });
  },
);
