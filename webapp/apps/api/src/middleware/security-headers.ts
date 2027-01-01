import { API_BASE_PATH, TCGPLAYER_IMAGE_ORIGIN } from "@hobbystall/shared";
import type { MiddlewareHandler } from "hono";
import { secureHeaders } from "hono/secure-headers";
import type { AppEnv } from "../context";
import type { Executor } from "../db/client";
import type { Env } from "../env";
import type { Logger } from "../logger";
import { getThumbnails } from "../services/thumbnails";
import { errorForLog } from "./error-handler";

function headers(HSTS: string | undefined, pictureHosts: string[]) {
  return secureHeaders({
    contentSecurityPolicy: {
      defaultSrc: ["'self'"],
      imgSrc: ["'self'", "data:", ...pictureHosts],
      connectSrc: ["'self'"],
      styleSrc: ["'self'", "'unsafe-inline'"],
      frameAncestors: ["'none'"],
      baseUri: ["'none'"],
      objectSrc: ["'none'"],
      formAction: ["'self'"],
    },
    referrerPolicy: "strict-origin-when-cross-origin",
    crossOriginEmbedderPolicy: false,
    // Hono sends a rule for all subdomains unless this is set.
    strictTransportSecurity: HSTS ?? false,
  });
}

/** True for a request that the SPA hosting of a single-service deploy may answer with the page. */
function mayBePage(method: string, path: string): boolean {
  return (
    (method === "GET" || method === "HEAD") &&
    path !== API_BASE_PATH &&
    !path.startsWith(API_BASE_PATH + "/") &&
    !path.startsWith("/assets/")
  );
}

/**
 * Same headers as the nginx front, so a single-service deploy (STATIC_DIR) is equally locked down. Its pages may also
 * load pictures from TCGplayer while that setting is on.
 */
export function securityHeaders({
  env: { HSTS, STATIC_DIR },
  db,
  logger,
}: {
  env: Pick<Env, "HSTS" | "STATIC_DIR">;
  db: Executor;
  logger: Pick<Logger, "warn">;
}): MiddlewareHandler<AppEnv> {
  const usual = headers(HSTS, []);
  const withPictures = headers(HSTS, [TCGPLAYER_IMAGE_ORIGIN]);
  const showsPictures = async () => {
    try {
      return (await getThumbnails(db)).tcgplayer;
    } catch (error) {
      // The page still loads, without the pictures.
      logger.warn(errorForLog(error), "could not read the thumbnail setting");
      return false;
    }
  };
  return async (c, next) => {
    const pictures =
      !!STATIC_DIR &&
      mayBePage(c.req.method, c.req.path) &&
      (await showsPictures());
    return (pictures ? withPictures : usual)(c, next);
  };
}

/** API responses carry user data, so shared caches must not keep them unless a route opts in. */
export function noStore(): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    await next();
    if (!c.res.headers.has("Cache-Control"))
      c.header("Cache-Control", "no-store");
  };
}
