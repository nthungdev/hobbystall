import {
  createUserRequestSchema,
  idParamSchema,
  pageQuerySchema,
  updateUserRequestSchema,
} from "@hobbystall/shared";
import { Hono } from "hono";
import { type AppEnv, serviceCtx } from "../context";
import { created, ok, parseJson, parseParams, parseQuery } from "../lib/http";
import { requireRole } from "../middleware/require-role";
import { createUser, listUsers, updateUser } from "../services/users";

export const usersRoutes = new Hono<AppEnv>()
  .use(requireRole("admin"))
  .get("/", async (c) => {
    const paging = parseQuery(c, pageQuerySchema);
    const { rows, total } = await listUsers(c.get("db"), paging);
    return ok(c, rows, { page: paging.page, pageSize: paging.pageSize, total });
  })
  .post("/", async (c) => {
    const body = await parseJson(c, createUserRequestSchema);
    const user = await c
      .get("db")
      .transaction((tx) =>
        createUser(
          tx,
          body,
          serviceCtx(c),
          c.get("app").env.ENTRY_PAY_DEFAULT_CURRENCY,
        ),
      );
    return created(c, user);
  })
  .patch("/:id", async (c) => {
    const { id } = parseParams(c, idParamSchema);
    const body = await parseJson(c, updateUserRequestSchema);
    const user = await c
      .get("db")
      .transaction((tx) => updateUser(tx, id, body, serviceCtx(c)));
    return ok(c, user);
  });
