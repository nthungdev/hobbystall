import {
  AUTH_MESSAGES,
  amendTransactionRequestSchema,
  assignTransactionRequestSchema,
  attentionRequestSchema,
  createTransactionRequestSchema,
  idParamSchema,
  transactionListQuerySchema,
  voidRequestSchema,
} from "@hobbystall/shared";
import { Hono } from "hono";
import { type AppEnv, currentUser, serviceCtx } from "../context";
import { AppError } from "../lib/errors";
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
  amendTransaction,
  assignTransaction,
  countUnresolvedTransactions,
  createTransaction,
  getTransaction,
  listTransactions,
  setTransactionAttention,
  unvoidTransaction,
  voidTransaction,
} from "../services/transactions";

export const transactionsRoutes = new Hono<AppEnv>()
  .get("/", requireRole("viewer"), async (c) => {
    const query = parseQuery(c, transactionListQuerySchema);
    const [page, unresolvedCount] = await Promise.all([
      listTransactions(c.get("db"), query, query.pageSize, offsetOf(query)),
      currentUser(c).role === "admin"
        ? countUnresolvedTransactions(c.get("db"))
        : undefined,
    ]);
    return ok(c, page.rows, {
      page: query.page,
      pageSize: query.pageSize,
      total: page.total,
      totals: page.totals,
      unresolvedCount,
    });
  })
  .get("/:id", requireRole("viewer"), async (c) => {
    const { id } = parseParams(c, idParamSchema);
    return ok(c, await getTransaction(c.get("db"), id));
  })
  .post("/", requireRole("editor"), async (c) => {
    const body = await parseJson(c, createTransactionRequestSchema);
    const result = await c
      .get("db")
      .transaction((tx) =>
        createTransaction(tx, body, serviceCtx(c), { today: today(c) }),
      );
    return created(c, result);
  })
  .post("/:id/void", requireRole("editor"), async (c) => {
    const { id } = parseParams(c, idParamSchema);
    const body = await parseJson(c, voidRequestSchema);
    return ok(
      c,
      await c
        .get("db")
        .transaction((tx) =>
          voidTransaction(tx, id, body.reason, serviceCtx(c)),
        ),
    );
  })
  .post("/:id/unvoid", requireRole("admin"), async (c) => {
    const { id } = parseParams(c, idParamSchema);
    return ok(
      c,
      await c
        .get("db")
        .transaction((tx) => unvoidTransaction(tx, id, serviceCtx(c))),
    );
  })
  .patch("/:id/assignment", requireRole("admin"), async (c) => {
    const { id } = parseParams(c, idParamSchema);
    const body = await parseJson(c, assignTransactionRequestSchema);
    return ok(
      c,
      await c
        .get("db")
        .transaction((tx) =>
          assignTransaction(tx, id, body.userId, serviceCtx(c)),
        ),
    );
  })
  .patch("/:id/attention", requireRole("editor"), async (c) => {
    const { id } = parseParams(c, idParamSchema);
    const body = await parseJson(c, attentionRequestSchema);
    if (!body.needsAttention && currentUser(c).role !== "admin")
      throw new AppError("FORBIDDEN", AUTH_MESSAGES.forbidden);
    return ok(
      c,
      await c
        .get("db")
        .transaction((tx) =>
          setTransactionAttention(tx, id, body.needsAttention, serviceCtx(c)),
        ),
    );
  })
  .post("/:id/amend", requireRole("editor"), async (c) => {
    const { id } = parseParams(c, idParamSchema);
    const body = await parseJson(c, amendTransactionRequestSchema);
    const result = await c
      .get("db")
      .transaction((tx) =>
        amendTransaction(tx, id, body, serviceCtx(c), { today: today(c) }),
      );
    return created(c, result);
  });
