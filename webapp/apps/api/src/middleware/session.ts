import { SESSION_COOKIE } from "@hobbystall/shared";
import type { Context, MiddlewareHandler } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import type { AppEnv } from "../context";
import type { Env } from "../env";
import { resolveSession, type SessionPolicy } from "../services/auth";

export function sessionPolicy(env: Env): SessionPolicy {
  return { ttlDays: env.SESSION_TTL_DAYS, idleDays: env.SESSION_IDLE_DAYS };
}

export function setSessionCookie(
  c: Context<AppEnv>,
  token: string,
  expiresAt: Date,
): void {
  setCookie(c, SESSION_COOKIE, token, {
    httpOnly: true,
    secure: c.get("app").env.COOKIE_SECURE,
    sameSite: "Lax",
    path: "/",
    expires: expiresAt,
  });
}

export function clearSessionCookie(c: Context<AppEnv>): void {
  deleteCookie(c, SESSION_COOKIE, {
    path: "/",
    secure: c.get("app").env.COOKIE_SECURE,
  });
}

/** Loads the signed-in user from the `hobbystall_sid` cookie; clears a dead cookie. */
export function session(): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const token = getCookie(c, SESSION_COOKIE);
    if (token) {
      const { db, env, now } = c.get("app");
      const resolved =
        token.length <= 128
          ? await resolveSession(db, token, sessionPolicy(env), now())
          : null;
      if (resolved) {
        c.set("user", resolved.user);
        c.set("sessionId", resolved.sessionId);
      } else {
        clearSessionCookie(c);
      }
    }
    await next();
  };
}
