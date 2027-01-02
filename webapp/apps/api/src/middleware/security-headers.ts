import {
  API_BASE_PATH,
  BRANDING_CSP,
  TCGPLAYER_IMAGE_ORIGIN,
} from "@hobbystall/shared";
import type { MiddlewareHandler } from "hono";
import { secureHeaders } from "hono/secure-headers";
import type { AppEnv } from "../context";
import type { Env } from "../env";
import type { ThumbnailSetting } from "../services/thumbnails";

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
    !path.startsWith("/assets/") &&
    !path.startsWith("/branding/")
  );
}

/**
 * Same headers as the nginx front, so a single-service deploy (STATIC_DIR) is equally locked down. Its pages may also
 * load pictures from TCGplayer while that setting is on.
 */
export function securityHeaders({
  env: { HSTS, STATIC_DIR },
  thumbnails,
}: {
  env: Pick<Env, "HSTS" | "STATIC_DIR">;
  thumbnails: Pick<ThumbnailSetting, "get">;
}): MiddlewareHandler<AppEnv> {
  const usual = headers(HSTS, []);
  const withPictures = headers(HSTS, [TCGPLAYER_IMAGE_ORIGIN]);
  const branding = secureHeaders({
    referrerPolicy: "strict-origin-when-cross-origin",
    xFrameOptions: "DENY",
    crossOriginEmbedderPolicy: false,
    strictTransportSecurity: HSTS ?? false,
  });
  return async (c, next) => {
    if (STATIC_DIR && c.req.path.startsWith("/branding/")) {
      await branding(c, next);
      c.res.headers.set("Content-Security-Policy", BRANDING_CSP);
      return;
    }
    const pictures =
      !!STATIC_DIR &&
      mayBePage(c.req.method, c.req.path) &&
      (await thumbnails.get()).tcgplayer;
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
