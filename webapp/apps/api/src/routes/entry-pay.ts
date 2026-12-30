import {
  idParamSchema,
  saveEntryPaymentSchema,
  setEntryPayRateSchema,
} from "@hobbystall/shared";
import { Hono } from "hono";
import { type AppEnv, serviceCtx } from "../context";
import { created, ok, parseJson, parseParams } from "../lib/http";
import { requireRole } from "../middleware/require-role";
import {
  createEntryPayment,
  listEntryPay,
  listEntryPayments,
  setEntryPayRate,
  updateEntryPayment,
} from "../services/entry-pay";

export const entryPayRoutes = new Hono<AppEnv>()
  .use(requireRole("admin"))
  .get("/", async (c) => ok(c, await listEntryPay(c.get("db"))))
  .patch("/users/:id/rate", async (c) => {
    const { id } = parseParams(c, idParamSchema);
    const { rate, currency } = await parseJson(c, setEntryPayRateSchema);
    return ok(
      c,
      await c
        .get("db")
        .transaction((tx) =>
          setEntryPayRate(tx, id, rate, currency, serviceCtx(c)),
        ),
    );
  })
  .get("/users/:id/payments", async (c) => {
    const { id } = parseParams(c, idParamSchema);
    return ok(c, await listEntryPayments(c.get("db"), id));
  })
  .post("/users/:id/payments", async (c) => {
    const { id } = parseParams(c, idParamSchema);
    const body = await parseJson(c, saveEntryPaymentSchema);
    return created(
      c,
      await c
        .get("db")
        .transaction((tx) => createEntryPayment(tx, id, body, serviceCtx(c))),
    );
  })
  .patch("/payments/:id", async (c) => {
    const { id } = parseParams(c, idParamSchema);
    const body = await parseJson(c, saveEntryPaymentSchema);
    return ok(
      c,
      await c
        .get("db")
        .transaction((tx) => updateEntryPayment(tx, id, body, serviceCtx(c))),
    );
  });
