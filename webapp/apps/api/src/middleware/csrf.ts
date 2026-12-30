import { CSRF_HEADER } from "@hobbystall/shared";
import type { MiddlewareHandler } from "hono";
import type { AppEnv } from "../context";
import { AppError } from "../lib/errors";

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);
export const CSRF_MESSAGE =
  "This request was blocked. Reload the page and try again.";

export function isAllowedOrigin(
  origin: string,
  appOrigin: string,
  isDev: boolean,
): boolean {
  if (origin === appOrigin) return true;
  if (!isDev) return false;
  try {
    const url = new URL(origin);
    return (
      url.hostname === "localhost" ||
      url.hostname === "127.0.0.1" ||
      url.hostname === "[::1]"
    );
  } catch {
    return false;
  }
}

/** Non-GET requests need `X-HobbyStall-CSRF: 1`, and an Origin header (when sent) equal to APP_ORIGIN. */
export function csrf(): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    if (!SAFE_METHODS.has(c.req.method)) {
      if (c.req.header(CSRF_HEADER) !== "1")
        throw new AppError("CSRF", CSRF_MESSAGE);
      const origin = c.req.header("origin");
      const env = c.get("app").env;
      if (
        origin !== undefined &&
        !isAllowedOrigin(origin, env.APP_ORIGIN, env.NODE_ENV === "development")
      ) {
        throw new AppError("CSRF", CSRF_MESSAGE);
      }
    }
    await next();
  };
}
