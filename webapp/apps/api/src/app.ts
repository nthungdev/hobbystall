import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import {
  API_BASE_PATH,
  BRANDING_CSP,
  BRANDING_FILES,
  isBrandingFile,
} from "@hobbystall/shared";
import { serveStatic } from "@hono/node-server/serve-static";
import { Hono, type MiddlewareHandler } from "hono";
import { bodyLimit } from "hono/body-limit";
import type { AppDeps, AppEnv, AppServices } from "./context";
import { AppError } from "./lib/errors";
import { createRateLimiters } from "./lib/rate-limit";
import type { Logger } from "./logger";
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

const FALLBACK_FS_CODES = new Set(["ENOENT", "ENOTDIR", "EACCES", "EPERM"]);

async function readFirstBrandingFile(
  candidates: readonly string[],
  logger: Logger,
): Promise<Uint8Array<ArrayBuffer> | null> {
  for (const candidate of candidates) {
    try {
      const info = await stat(candidate);
      if (!info.isFile()) continue;
      return new Uint8Array(await readFile(candidate));
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code ?? "";
      if (!FALLBACK_FS_CODES.has(code)) throw error;
      if (code === "EACCES" || code === "EPERM") {
        logger.warn(
          { err: error, path: candidate },
          "branding file unreadable",
        );
      }
    }
  }
  return null;
}

/** SPA hosting for single-service deploys: allowlisted branding, hashed assets cached for a year, fallback to index.html. */
function mountStatic(
  app: Hono<AppEnv>,
  root: string,
  brandingDir: string | undefined,
  logger: Logger,
): void {
  const brandingNotFound = (c: Parameters<MiddlewareHandler<AppEnv>>[0]) =>
    c.text("Not found", 404, {
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": BRANDING_CSP,
    });
  app.get("/branding/:file", async (c) => {
    const file = c.req.param("file");
    if (!isBrandingFile(file)) return brandingNotFound(c);
    const candidates = [
      ...(brandingDir ? [path.resolve(brandingDir, file)] : []),
      path.resolve(root, "default-branding", file),
    ];
    const body = await readFirstBrandingFile(candidates, logger);
    if (!body) return brandingNotFound(c);
    c.header("Content-Type", BRANDING_FILES[file]);
    c.header("Cache-Control", "no-cache");
    c.header("X-Content-Type-Options", "nosniff");
    c.header("Content-Security-Policy", BRANDING_CSP);
    return c.body(body, 200);
  });
  app.all("/branding/*", brandingNotFound);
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

  if (services.env.STATIC_DIR)
    mountStatic(
      app,
      services.env.STATIC_DIR,
      services.env.BRANDING_DIR,
      services.logger,
    );
  return app;
}
