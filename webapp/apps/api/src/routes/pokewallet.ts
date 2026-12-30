import {
  type Meta,
  pokewalletCardParamsSchema,
  pokewalletCardQuerySchema,
  pokewalletSearchQuerySchema,
  pokewalletSetCardsParamsSchema,
  pokewalletSetCardsQuerySchema,
} from "@hobbystall/shared";
import { Hono, type MiddlewareHandler } from "hono";
import type { AppContext, AppEnv } from "../context";
import { AppError } from "../lib/errors";
import { ok, parseParams, parseQuery } from "../lib/http";
import { requireRole } from "../middleware/require-role";
import type { PwResult } from "../pokewallet/client";
import { readQuota } from "../pokewallet/quota";

async function withQuota<T>(
  c: AppContext,
  result: PwResult<T>,
): Promise<Response> {
  const meta: Meta = { quota: await c.get("app").pokewallet.quota() };
  if (result.stale) meta.stale = true;
  return ok(c, result.data, meta);
}

function pokewalletRateLimit(): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    if (c.req.path.endsWith("/quota") || c.req.path.includes("/images/")) {
      return next();
    }
    const user = c.get("user");
    if (user && !c.get("app").limiters.pokewallet.consume(user.id)) {
      c.header("Retry-After", "60");
      throw new AppError(
        "RATE_LIMITED",
        "Too many PokeWallet requests. Wait a minute and try again.",
      );
    }
    await next();
  };
}

export const pokewalletRoutes = new Hono<AppEnv>()
  .use(requireRole("viewer"))
  .use(pokewalletRateLimit())
  .get("/search", async (c) => {
    const query = parseQuery(c, pokewalletSearchQuerySchema);
    return withQuota(
      c,
      await c.get("app").pokewallet.search(query.q, query.page, query.lang),
    );
  })
  .get("/sets", async (c) => withQuota(c, await c.get("app").pokewallet.sets()))
  .get("/set-names", async (c) => {
    const result = await c.get("app").pokewallet.sets();
    const names = [...new Set(result.data.map((set) => set.name))];
    return withQuota(c, { data: names, stale: result.stale });
  })
  .get("/sets/:setId/cards", async (c) => {
    const { setId } = parseParams(c, pokewalletSetCardsParamsSchema);
    const query = parseQuery(c, pokewalletSetCardsQuerySchema);
    return withQuota(
      c,
      await c.get("app").pokewallet.setCards(setId, query.page, query.lang),
    );
  })
  .get("/cards/:id", async (c) => {
    const { id } = parseParams(c, pokewalletCardParamsSchema);
    const query = parseQuery(c, pokewalletCardQuerySchema);
    return withQuota(
      c,
      await c.get("app").pokewallet.card(id, query.lang, query.background),
    );
  })
  .get("/images/:id", async (c) => {
    const { id } = parseParams(c, pokewalletCardParamsSchema);
    const image = await c.get("app").pokewallet.image(id);
    return c.body(new Uint8Array(image.bytes), 200, {
      "Content-Type": image.contentType,
      "Cache-Control": "private, max-age=86400",
      "X-Content-Type-Options": "nosniff",
    });
  })
  .get("/quota", async (c) => {
    const quota = await readQuota(c.get("db"));
    return ok(c, {
      hour: quota.hour,
      day: quota.day,
      updatedAt: quota.updatedAt ? quota.updatedAt.toISOString() : null,
    });
  });
