import type { MiddlewareHandler } from "hono";
import { secureHeaders } from "hono/secure-headers";
import type { AppEnv } from "../context";
import type { Env } from "../env";

/** Same headers as the nginx front, so a single-service deploy (STATIC_DIR) is equally locked down. */
export function securityHeaders({
  HSTS,
}: Pick<Env, "HSTS">): MiddlewareHandler<AppEnv> {
  return secureHeaders({
    contentSecurityPolicy: {
      defaultSrc: ["'self'"],
      imgSrc: ["'self'", "data:"],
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

/** API responses carry user data, so shared caches must not keep them unless a route opts in. */
export function noStore(): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    await next();
    if (!c.res.headers.has("Cache-Control"))
      c.header("Cache-Control", "no-store");
  };
}
