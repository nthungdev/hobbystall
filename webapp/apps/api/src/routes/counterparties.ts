import {
  counterpartyListQuerySchema,
  createCounterpartyRequestSchema,
  idParamSchema,
  updateCounterpartyRequestSchema,
} from "@hobbystall/shared";
import { Hono } from "hono";
import { type AppEnv, serviceCtx } from "../context";
import { created, ok, parseJson, parseParams, parseQuery } from "../lib/http";
import { requireRole } from "../middleware/require-role";
import {
  createCounterparty,
  listCounterparties,
  updateCounterparty,
} from "../services/counterparties";

export const counterpartiesRoutes = new Hono<AppEnv>()
  .get("/", requireRole("viewer"), async (c) =>
    ok(
      c,
      await listCounterparties(
        c.get("db"),
        parseQuery(c, counterpartyListQuerySchema),
      ),
    ),
  )
  .post("/", requireRole("editor"), async (c) => {
    const body = await parseJson(c, createCounterpartyRequestSchema);
    return created(
      c,
      await c
        .get("db")
        .transaction((tx) =>
          createCounterparty(tx, body.kind, body.name, serviceCtx(c)),
        ),
    );
  })
  .patch("/:id", requireRole("editor"), async (c) => {
    const { id } = parseParams(c, idParamSchema);
    const body = await parseJson(c, updateCounterpartyRequestSchema);
    return ok(
      c,
      await c
        .get("db")
        .transaction((tx) => updateCounterparty(tx, id, body, serviceCtx(c))),
    );
  });
