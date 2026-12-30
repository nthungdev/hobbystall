import { serve } from "@hono/node-server";
import { createApp } from "./app";
import type { Readiness } from "./context";
import { createDb } from "./db/client";
import { loadEnv } from "./env";
import { createRateLimiters } from "./lib/rate-limit";
import { createLogger } from "./logger";
import { startMaintenance } from "./maintenance";
import { errorForLog } from "./middleware/error-handler";
import { runMigrations } from "./migrate";

/** env → migrate → serve. /api/readyz answers 503 until migrations finish. */
async function main(): Promise<void> {
  const env = loadEnv();
  const logger = createLogger(env.LOG_LEVEL);
  if (!env.HSTS && env.APP_ORIGIN.startsWith("https:"))
    logger.warn(
      "HSTS is not set, so browsers are not told to always use HTTPS. See HSTS in .env.example.",
    );
  const handle = createDb(env.DATABASE_URL, undefined, (error) =>
    logger.warn({ err: errorForLog(error) }, "database connection lost"),
  );
  const readiness: Readiness = { migrations: false };
  const limiters = createRateLimiters();

  await runMigrations(handle.pool, env.MIGRATIONS_DIR);
  readiness.migrations = true;
  logger.info("migrations applied");
  const app = createApp({ env, db: handle.db, logger, readiness, limiters });
  const server = serve({ fetch: app.fetch, port: env.PORT }, (info) =>
    logger.info({ port: info.port }, "api listening"),
  );
  const stopMaintenance = startMaintenance({
    db: handle.db,
    env,
    logger,
    limiters,
  });

  const shutdown = (signal: string): void => {
    logger.info({ signal }, "shutting down");
    stopMaintenance();
    server.close(() => {
      handle
        .close()
        .catch((error: unknown) =>
          logger.error({ err: error }, "pool close failed"),
        )
        .finally(() => process.exit(0));
    });
  };
  process.once("SIGTERM", () => shutdown("SIGTERM"));
  process.once("SIGINT", () => shutdown("SIGINT"));
}

main().catch((error: unknown) => {
  // The logger may not exist yet (bad env), so fall back to stderr.
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
