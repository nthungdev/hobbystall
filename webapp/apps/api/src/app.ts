import { API_BASE_PATH } from "@hobbystall/shared";
import { serveStatic } from "@hono/node-server/serve-static";
import { Hono, type MiddlewareHandler } from "hono";
import { bodyLimit } from "hono/body-limit";
import type { AppDeps, AppEnv, AppServices } from "./context";
import { AppError } from "./lib/errors";
import { createRateLimiters } from "./lib/rate-limit";
import { csrf } from "./middleware/csrf";
import { errorHandler, notFoundHandler } from "./middleware/error-handler";
import { requestContext } from "./middleware/request-context";
import { noStore, securityHeaders } from "./middleware/security-headers";
import { session } from "./middleware/session";
import { PokewalletClient } from "./pokewallet/client";
import { auditRoutes } from "./routes/audit";
import { authRoutes } from "./routes/auth";
import { conversionsRoutes } from "./routes/conversions";
import { counterpartiesRoutes } from "./routes/counterparties";
import { dashboardRoutes } from "./routes/dashboard";
import { entryPayRoutes } from "./routes/entry-pay";
import { exportsRoutes } from "./routes/exports";
import { healthRoutes } from "./routes/health";
import { importsRoutes } from "./routes/imports";
import { inventoryRoutes } from "./routes/inventory";
import { marketLimitsRoutes } from "./routes/market-limits";
import { pokewalletRoutes } from "./routes/pokewallet";
import { productsRoutes } from "./routes/products";
import { settingsRoutes } from "./routes/settings";
import { thumbnailsRoutes } from "./routes/thumbnails";
import { transactionsRoutes } from "./routes/transactions";
import { usersRoutes } from "./routes/users";
import { ThumbnailSetting } from "./services/thumbnails";

export type { AppDeps, AppEnv, AppServices } from "./context";

/** JSON bodies; only the multipart import upload sets its own larger limit. */
export const JSON_BODY_LIMIT = 1024 * 1024;
const IMPORT_UPLOAD_PATH = API_BASE_PATH + "/imports";

export function resolveServices(deps: AppDeps): AppServices {
  const now = deps.now ?? (() => new Date());
  return {
    env: deps.env,
    db: deps.db,
    logger: deps.logger,
    readiness: deps.readiness ?? { migrations: true },
    now,
    limiters: deps.limiters ?? createRateLimiters(),
    thumbnails:
      deps.thumbnails ??
      new ThumbnailSetting({ db: deps.db, logger: deps.logger, now }),
    oauthFetch: deps.oauthFetch ?? fetch,
    googleKeySet: deps.googleKeySet,
    pokewallet: new PokewalletClient({
      db: deps.db,
      baseUrl: deps.env.POKEWALLET_BASE_URL,
      keyConfig: {
        envKey: deps.env.POKEWALLET_API_KEY,
        encryptionKey: deps.env.SETTINGS_ENCRYPTION_KEY,
      },
      logger: deps.logger,
      fetch: deps.fetch,
      now,
    }),
  };
}

function jsonBodyLimit(): MiddlewareHandler<AppEnv> {
  const limit = bodyLimit({
    maxSize: JSON_BODY_LIMIT,
    onError: () => {
      throw new AppError("VALIDATION_ERROR", "The request is too large.");
    },
  });
  return (c, next) =>
    c.req.method === "POST" && c.req.path === IMPORT_UPLOAD_PATH
      ? next()
      : limit(c, next);
}

/** SPA hosting for single-service deploys: hashed assets cached for a year, everything else falls back to index.html. */
function mountStatic(app: Hono<AppEnv>, root: string): void {
  app.use(
    "/assets/*",
    serveStatic({
      root,
      onFound: (_path, c) => {
        c.header("Cache-Control", "public, max-age=31536000, immutable");
      },
    }),
  );
  app.use("*", serveStatic({ root }));
  app.get("*", async (c, next) => {
    if (
      c.req.path === API_BASE_PATH ||
      c.req.path.startsWith(API_BASE_PATH + "/")
    )
      return next();
    c.header("Cache-Control", "no-cache");
    return serveStatic<AppEnv>({ root, path: "index.html" })(c, next);
  });
}

/** The whole HTTP app. `deps.db` must point at a migrated database. */
export function createApp(deps: AppDeps): Hono<AppEnv> {
  const services = resolveServices(deps);
  const app = new Hono<AppEnv>();
  app.onError(errorHandler);
  app.notFound(notFoundHandler);
  app.use("*", requestContext(services), securityHeaders(services));

  const api = new Hono<AppEnv>();
  api.use("*", noStore(), csrf(), jsonBodyLimit(), session());
  api.route("/", healthRoutes);
  api.route("/auth", authRoutes);
  api.route("/users", usersRoutes);
  api.route("/entry-pay", entryPayRoutes);
  api.route("/market-limits", marketLimitsRoutes);
  api.route("/pokewallet", pokewalletRoutes);
  api.route("/products", productsRoutes);
  api.route("/counterparties", counterpartiesRoutes);
  api.route("/transactions", transactionsRoutes);
  api.route("/conversions", conversionsRoutes);
  api.route("/inventory", inventoryRoutes);
  api.route("/dashboard", dashboardRoutes);
  api.route("/imports", importsRoutes);
  api.route("/exports", exportsRoutes);
  api.route("/audit", auditRoutes);
  api.route("/settings", settingsRoutes);
  api.route("/thumbnails", thumbnailsRoutes);
  app.route(API_BASE_PATH, api);

  if (services.env.STATIC_DIR) mountStatic(app, services.env.STATIC_DIR);
  return app;
}
