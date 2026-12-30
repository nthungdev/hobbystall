import type { Db } from "./db/client";
import type { Env } from "./env";
import { allLimiters, type RateLimiters } from "./lib/rate-limit";
import type { Logger } from "./logger";
import { purgeCache } from "./pokewallet/cache";
import { purgeSessions } from "./services/auth";
import { purgeStalePreviews } from "./services/imports";

export const MAINTENANCE_INTERVAL_MS = 60 * 60 * 1000;

export interface MaintenanceDeps {
  db: Db;
  env: Env;
  logger: Logger;
  limiters: RateLimiters;
  now?: () => Date;
}

/** One pass: drop long-expired PokeWallet cache rows, dead sessions, uncommitted import previews and idle rate-limit buckets. */
export async function runMaintenance(
  deps: MaintenanceDeps,
): Promise<{ cache: number; sessions: number; importPreviews: number }> {
  const now = (deps.now ?? (() => new Date()))();
  const cache = await purgeCache(deps.db, now);
  const sessions = await purgeSessions(
    deps.db,
    {
      ttlDays: deps.env.SESSION_TTL_DAYS,
      idleDays: deps.env.SESSION_IDLE_DAYS,
    },
    now,
  );
  const importPreviews = await purgeStalePreviews(deps.db, now);
  for (const limiter of allLimiters(deps.limiters)) limiter.prune();
  return { cache, sessions, importPreviews };
}

/** Runs maintenance hourly; returns a stop function. Failures are logged and retried next tick. */
export function startMaintenance(deps: MaintenanceDeps): () => void {
  const timer = setInterval(() => {
    runMaintenance(deps)
      .then((result) => deps.logger.info(result, "maintenance done"))
      .catch((error: unknown) =>
        deps.logger.error({ err: error }, "maintenance failed"),
      );
  }, MAINTENANCE_INTERVAL_MS);
  timer.unref();
  return () => clearInterval(timer);
}
