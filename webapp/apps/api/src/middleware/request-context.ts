import { randomUUID } from "node:crypto";
import { getConnInfo } from "@hono/node-server/conninfo";
import type { MiddlewareHandler } from "hono";
import type { AppEnv, AppServices } from "../context";
import { forwardedClientIp, validIp } from "../lib/client-ip";

const INCOMING_REQUEST_ID = /^[A-Za-z0-9._-]{8,64}$/;

function remoteAddress(
  c: Parameters<MiddlewareHandler<AppEnv>>[0],
): string | null {
  try {
    return getConnInfo(c).remote.address ?? null;
  } catch {
    // app.request() in tests has no Node socket.
    return null;
  }
}

/** Sets request id (echoed as X-Request-Id), client IP and the resolved services on the context. */
export function requestContext(
  services: AppServices,
): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const incoming = c.req.header("x-request-id");
    const requestId =
      incoming && INCOMING_REQUEST_ID.test(incoming) ? incoming : randomUUID();
    c.set("requestId", requestId);
    c.set("app", services);
    c.set("db", services.db);
    c.set("user", null);
    c.set("sessionId", null);
    const { TRUST_PROXY, TRUST_PROXY_HOPS } = services.env;
    const forwarded = TRUST_PROXY
      ? forwardedClientIp(c.req.header("x-forwarded-for"), TRUST_PROXY_HOPS)
      : null;
    c.set("ip", forwarded ?? validIp(remoteAddress(c)));
    c.header("X-Request-Id", requestId);
    const started = performance.now();
    await next();
    services.logger.info(
      {
        requestId,
        method: c.req.method,
        path: c.req.path,
        status: c.res.status,
        ms: Math.round(performance.now() - started),
      },
      "request",
    );
  };
}
