import {
  inventoryDetailParamsSchema,
  inventoryListQuerySchema,
} from "@hobbystall/shared";
import { Hono } from "hono";
import type { AppEnv } from "../context";
import { offsetOf, ok, parseParams, parseQuery } from "../lib/http";
import { requireRole } from "../middleware/require-role";
import { getInventoryDetail, listInventory } from "../services/inventory";

export const inventoryRoutes = new Hono<AppEnv>()
  .use(requireRole("viewer"))
  .get("/", async (c) => {
    const query = parseQuery(c, inventoryListQuerySchema);
    const page = await listInventory(
      c.get("db"),
      query,
      query.pageSize,
      offsetOf(query),
    );
    return ok(c, page.rows, {
      page: query.page,
      pageSize: query.pageSize,
      total: page.total,
      totals: { ...page.totals },
    });
  })
  .get("/:productId", async (c) => {
    const { productId } = parseParams(c, inventoryDetailParamsSchema);
    return ok(c, await getInventoryDetail(c.get("db"), productId));
  });
