import { randomBytes, timingSafeEqual } from "node:crypto";
import { AUTH_MESSAGES } from "@hobbystall/shared";
import { type Context, Hono } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { type AppEnv, currentUser, serviceCtx } from "../context";
import { ok } from "../lib/http";
import { errorForLog } from "../middleware/error-handler";
import { requireRole } from "../middleware/require-role";
import {
  clearSessionCookie,
  sessionPolicy,
  setSessionCookie,
} from "../middleware/session";
import { recordAudit } from "../services/audit";
import { deleteSession, loginWithGoogle } from "../services/auth";
import {
  authorizationUrl,
  type GoogleState,
  safeNext,
  verifiedGoogleIdentity,
} from "../services/google-oidc";

const OAUTH_COOKIE = "hobbystall_google_oauth";
const OAUTH_COOKIE_PATH = "/api/auth/google/callback";
const randomValue = () => randomBytes(32).toString("base64url");

function clearOAuthCookie(c: Context<AppEnv>): void {
  deleteCookie(c, OAUTH_COOKIE, {
    path: OAUTH_COOKIE_PATH,
    secure: c.get("app").env.COOKIE_SECURE,
    httpOnly: true,
    sameSite: "Lax",
  });
}

function decodeState(value: string | undefined): GoogleState | null {
  if (!value || value.length > 2048) return null;
  try {
    const parsed: unknown = JSON.parse(
      Buffer.from(value, "base64url").toString("utf8"),
    );
    if (!parsed || typeof parsed !== "object") return null;
    const candidate = parsed as Partial<GoogleState>;
    if (
      typeof candidate.state !== "string" ||
      typeof candidate.nonce !== "string" ||
      typeof candidate.next !== "string"
    )
      return null;
    return {
      state: candidate.state,
      nonce: candidate.nonce,
      next: safeNext(candidate.next),
    };
  } catch {
    return null;
  }
}

function statesMatch(expected: string, actual: string | undefined): boolean {
  if (!actual || expected.length !== actual.length) return false;
  return timingSafeEqual(Buffer.from(expected), Buffer.from(actual));
}

function safeUrlHost(value: string | undefined): string | null {
  if (!value) return null;
  try {
    return new URL(value).host;
  } catch {
    return null;
  }
}

function loginUrl(origin: string, next: string, error: string): string {
  const url = new URL("/login", origin);
  if (next !== "/") url.searchParams.set("next", next);
  url.searchParams.set("error", error);
  return url.toString();
}

function publicOAuthError(error: unknown): string {
  if (error instanceof Error && error.message === AUTH_MESSAGES.disabledAccount)
    return "disabled";
  if (error instanceof Error && error.message === AUTH_MESSAGES.unknownInvite)
    return "unknown";
  if (error instanceof Error && error.message === AUTH_MESSAGES.unverifiedEmail)
    return "unverified";
  return "google";
}

function hasGoogleOAuthEnv(env: AppEnv["Variables"]["app"]["env"]): boolean {
  return Boolean(
    env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET && env.GOOGLE_REDIRECT_URI,
  );
}

function validateCallbackState(
  c: Context<AppEnv>,
): { ok: true; state: GoogleState } | { ok: false; response: Response } {
  const { env, logger } = c.get("app");
  const requestId = c.get("requestId");
  const rawStateCookie = getCookie(c, OAUTH_COOKIE);
  const state = decodeState(rawStateCookie);
  const returnedState = c.req.query("state");
  clearOAuthCookie(c);
  if (state && statesMatch(state.state, returnedState)) {
    return { ok: true, state };
  }
  const reason = !rawStateCookie
    ? "missing_oauth_cookie"
    : !state
      ? "invalid_oauth_cookie"
      : "state_mismatch";
  logger.warn(
    {
      requestId,
      reason,
      hasReturnedState: Boolean(returnedState),
      cookieSecure: env.COOKIE_SECURE,
      requestProto: c.req.header("x-forwarded-proto") ?? null,
      requestHost: c.req.header("host") ?? null,
      appOrigin: env.APP_ORIGIN,
      redirectUriHost: safeUrlHost(env.GOOGLE_REDIRECT_URI),
    },
    "Google sign-in callback state validation failed",
  );
  return {
    ok: false,
    response: c.redirect(
      loginUrl(env.APP_ORIGIN, state?.next ?? "/", "google"),
      302,
    ),
  };
}

async function verifyIdentityWithAudit(
  c: Context<AppEnv>,
  code: string,
  nonce: string,
) {
  const { db, env, oauthFetch, googleKeySet, logger } = c.get("app");
  const requestId = c.get("requestId");
  try {
    return await verifiedGoogleIdentity(
      code,
      nonce,
      env,
      oauthFetch,
      googleKeySet,
      logger.child({ requestId }),
    );
  } catch (error) {
    await recordAudit(db, {
      ctx: serviceCtx(c),
      action: "auth.login_failed",
      entityType: "user",
      after: {
        reason:
          error instanceof Error &&
          error.message === AUTH_MESSAGES.unverifiedEmail
            ? "unverified_email"
            : "oidc_validation",
      },
    });
    throw error;
  }
}

export const authRoutes = new Hono<AppEnv>()
  .get("/google", (c) => {
    const env = c.get("app").env;
    const next = safeNext(c.req.query("next"));
    if (!hasGoogleOAuthEnv(env)) {
      c.get("app").logger.warn(
        {
          requestId: c.get("requestId"),
          reason: "missing_google_env",
          hasClientId: Boolean(env.GOOGLE_CLIENT_ID),
          hasClientSecret: Boolean(env.GOOGLE_CLIENT_SECRET),
          hasRedirectUri: Boolean(env.GOOGLE_REDIRECT_URI),
        },
        "Google sign-in unavailable: OAuth environment variables are not configured",
      );
      return c.redirect(loginUrl(env.APP_ORIGIN, next, "google"), 302);
    }
    const state: GoogleState = {
      state: randomValue(),
      nonce: randomValue(),
      next,
    };
    const encoded = Buffer.from(JSON.stringify(state)).toString("base64url");
    setCookie(c, OAUTH_COOKIE, encoded, {
      httpOnly: true,
      secure: c.get("app").env.COOKIE_SECURE,
      sameSite: "Lax",
      path: OAUTH_COOKIE_PATH,
      maxAge: 600,
    });
    return c.redirect(authorizationUrl(c.get("app").env, state), 302);
  })
  .get("/google/callback", async (c) => {
    const { db, env, logger, now } = c.get("app");
    const requestId = c.get("requestId");
    const validated = validateCallbackState(c);
    if (!validated.ok) return validated.response;
    const { state } = validated;

    const googleError = c.req.query("error");
    if (googleError === "access_denied") {
      return c.redirect(loginUrl(env.APP_ORIGIN, state.next, "canceled"), 302);
    }
    const code = c.req.query("code");
    if (!code || code.length > 4096) {
      logger.warn(
        {
          requestId,
          reason: !code ? "missing_code" : "code_too_long",
          googleError: googleError ?? null,
        },
        "Google sign-in callback missing or invalid authorization code",
      );
      return c.redirect(loginUrl(env.APP_ORIGIN, state.next, "google"), 302);
    }
    try {
      const priorSessionId = c.get("sessionId");
      const identity = await verifyIdentityWithAudit(c, code, state.nonce);
      const result = await loginWithGoogle(
        db,
        identity,
        { ...serviceCtx(c), userAgent: c.req.header("user-agent") ?? null },
        sessionPolicy(env),
        now(),
        {
          rotateSessionId: priorSessionId,
          firstAdminEmail: env.FIRST_ADMIN_EMAIL,
          entryPayCurrency: env.ENTRY_PAY_DEFAULT_CURRENCY,
        },
      );
      setSessionCookie(c, result.session.token, result.session.expiresAt);
      return c.redirect(new URL(state.next, env.APP_ORIGIN).toString(), 302);
    } catch (error) {
      logger.warn(
        {
          requestId,
          oauthError: publicOAuthError(error),
          err: errorForLog(error),
        },
        "Google sign-in failed",
      );
      return c.redirect(
        loginUrl(env.APP_ORIGIN, state.next, publicOAuthError(error)),
        302,
      );
    }
  })
  .post("/logout", requireRole("viewer"), async (c) => {
    const sessionId = c.get("sessionId");
    if (sessionId) await deleteSession(c.get("db"), sessionId);
    clearSessionCookie(c);
    return ok(c, null);
  })
  .get("/me", requireRole("viewer"), (c) => ok(c, { user: currentUser(c) }));
