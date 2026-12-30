import {
  conversionListQuerySchema,
  createConversionRequestSchema,
  idParamSchema,
  voidRequestSchema,
} from "@hobbystall/shared";
import { Hono } from "hono";
import { type AppEnv, serviceCtx } from "../context";
import {
  created,
  offsetOf,
  ok,
  parseJson,
  parseParams,
  parseQuery,
} from "../lib/http";
import { today } from "../lib/today";
import { requireRole } from "../middleware/require-role";
import {
  createConversion,
  getConversion,
  listConversions,
  unvoidConversion,
  voidConversion,
} from "../services/conversions";

export const conversionsRoutes = new Hono<AppEnv>()
  .get("/", requireRole("viewer"), async (c) => {
    const query = parseQuery(c, conversionListQuerySchema);
    const page = await listConversions(
      c.get("db"),
      query,
      query.pageSize,
      offsetOf(query),
    );
    return ok(c, page.rows, {
      page: query.page,
      pageSize: query.pageSize,
      total: page.total,
    });
  })
  .get("/:id", requireRole("viewer"), async (c) => {
    const { id } = parseParams(c, idParamSchema);
    return ok(c, await getConversion(c.get("db"), id));
  })
  .post("/", requireRole("editor"), async (c) => {
    const body = await parseJson(c, createConversionRequestSchema);
    return created(
      c,
      await c
        .get("db")
        .transaction((tx) =>
          createConversion(tx, body, serviceCtx(c), { today: today(c) }),
        ),
    );
  })
  .post("/:id/void", requireRole("editor"), async (c) => {
    const { id } = parseParams(c, idParamSchema);
    const body = await parseJson(c, voidRequestSchema);
    return ok(
      c,
      await c
        .get("db")
        .transaction((tx) =>
          voidConversion(tx, id, body.reason, serviceCtx(c)),
        ),
    );
  })
  .post("/:id/unvoid", requireRole("admin"), async (c) => {
    const { id } = parseParams(c, idParamSchema);
    return ok(
      c,
      await c
        .get("db")
        .transaction((tx) => unvoidConversion(tx, id, serviceCtx(c))),
    );
  });
