import {
  dashboardSummaryQuerySchema,
  dashboardTimeseriesQuerySchema,
  dashboardTopProductsQuerySchema,
} from "@hobbystall/shared";
import { Hono } from "hono";
import type { AppEnv } from "../context";
import { ok, parseQuery } from "../lib/http";
import { today } from "../lib/today";
import { requireRole } from "../middleware/require-role";
import {
  dashboardSummary,
  dashboardTimeseries,
  dashboardTopProducts,
} from "../services/dashboard";

export const dashboardRoutes = new Hono<AppEnv>()
  .use(requireRole("viewer"))
  .get("/summary", async (c) =>
    ok(
      c,
      await dashboardSummary(
        c.get("db"),
        parseQuery(c, dashboardSummaryQuerySchema),
        today(c),
      ),
    ),
  )
  .get("/timeseries", async (c) =>
    ok(
      c,
      await dashboardTimeseries(
        c.get("db"),
        parseQuery(c, dashboardTimeseriesQuerySchema),
        today(c),
      ),
    ),
  )
  .get("/top-products", async (c) =>
    ok(
      c,
      await dashboardTopProducts(
        c.get("db"),
        parseQuery(c, dashboardTopProductsQuerySchema),
        today(c),
      ),
    ),
  );
