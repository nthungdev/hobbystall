import { AUTH_MESSAGES, type SessionUser } from "@hobbystall/shared";
import type { Context } from "hono";
import type { Db } from "./db/client";
import type { Env } from "./env";
import { AppError } from "./lib/errors";
import type { RateLimiters } from "./lib/rate-limit";
import type { Logger } from "./logger";
import type { PokewalletClient } from "./pokewallet/client";
import type { ServiceCtx } from "./services/context";
import type { GoogleKeySet } from "./services/google-oidc";
import type { ThumbnailSetting } from "./services/thumbnails";

/** Mutable startup state read by /api/readyz. */
export interface Readiness {
  migrations: boolean;
}

/** Everything `createApp` needs; optional members get production defaults. */
export interface AppDeps {
  env: Env;
  db: Db;
  logger: Logger;
  readiness?: Readiness;
  /** Upstream fetch for PokeWallet (tests pass a mock). */
  fetch?: typeof fetch;
  oauthFetch?: typeof fetch;
  googleKeySet?: GoogleKeySet;
  now?: () => Date;
  limiters?: RateLimiters;
  thumbnails?: ThumbnailSetting;
}

/** Resolved dependencies, available to handlers as `c.var.app`. */
export interface AppServices {
  env: Env;
  db: Db;
  logger: Logger;
  readiness: Readiness;
  pokewallet: PokewalletClient;
  limiters: RateLimiters;
  thumbnails: ThumbnailSetting;
  now: () => Date;
  oauthFetch: typeof fetch;
  googleKeySet?: GoogleKeySet;
}

export interface AppVariables {
  requestId: string;
  app: AppServices;
  db: Db;
  /** Client IP (the X-Forwarded-For entry TRUST_PROXY_HOPS from the right, only when TRUST_PROXY). */
  ip: string | null;
  user: SessionUser | null;
  sessionId: string | null;
}

export interface AppEnv {
  Variables: AppVariables;
}

export type AppContext = Context<AppEnv>;

/** The signed-in user, or 401. Routes behind `requireRole` always have one. */
export function currentUser(c: AppContext): SessionUser {
  const user = c.get("user");
  if (!user)
    throw new AppError("UNAUTHENTICATED", AUTH_MESSAGES.sessionExpired);
  return user;
}

export function serviceCtx(
  c: AppContext,
  importBatchId?: string | null,
): ServiceCtx {
  const user = c.get("user");
  return {
    userId: user ? user.id : null,
    ip: c.get("ip"),
    requestId: c.get("requestId"),
    importBatchId: importBatchId ?? null,
  };
}
