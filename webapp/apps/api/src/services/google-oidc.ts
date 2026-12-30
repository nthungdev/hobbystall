import { AUTH_MESSAGES } from "@hobbystall/shared";
import { createRemoteJWKSet, type JWTVerifyGetKey, jwtVerify } from "jose";
import type { Env } from "../env";
import { AppError } from "../lib/errors";
import type { Logger } from "../logger";
import { errorForLog } from "../middleware/error-handler";

const GOOGLE_AUTH = "https://accounts.google.com/o/oauth2/v2/auth";
const GOOGLE_TOKEN = "https://oauth2.googleapis.com/token";
const GOOGLE_ISSUERS = ["https://accounts.google.com", "accounts.google.com"];
const jwks = createRemoteJWKSet(
  new URL("https://www.googleapis.com/oauth2/v3/certs"),
);

export interface GoogleState {
  state: string;
  nonce: string;
  next: string;
}

export type GoogleKeySet = Parameters<typeof jwtVerify>[1];

export function safeNext(value: string | null | undefined): string {
  if (!value) return "/";
  if (
    !value.startsWith("/") ||
    value.startsWith("//") ||
    value.includes("\\") ||
    value.startsWith("/login")
  )
    return "/";
  const target = new URL(value, "https://app.invalid");
  return target.origin === "https://app.invalid"
    ? `${target.pathname}${target.search}${target.hash}`
    : "/";
}

export function authorizationUrl(env: Env, oauth: GoogleState): string {
  if (!(env.GOOGLE_CLIENT_ID && env.GOOGLE_REDIRECT_URI))
    throw new AppError("INTERNAL", AUTH_MESSAGES.googleUnavailable);
  const url = new URL(GOOGLE_AUTH);
  url.search = new URLSearchParams({
    client_id: env.GOOGLE_CLIENT_ID,
    redirect_uri: env.GOOGLE_REDIRECT_URI,
    response_type: "code",
    scope: "openid email profile",
    state: oauth.state,
    nonce: oauth.nonce,
    prompt: "select_account",
  }).toString();
  return url.toString();
}

async function readGoogleErrorBody(response: Response): Promise<{
  googleError?: string;
  googleErrorDescription?: string;
}> {
  try {
    const errBody: unknown = await response.json();
    if (!errBody || typeof errBody !== "object") return {};
    const record = errBody as Record<string, unknown>;
    return {
      googleError: typeof record.error === "string" ? record.error : undefined,
      googleErrorDescription:
        typeof record.error_description === "string"
          ? record.error_description
          : undefined,
    };
  } catch {
    // Non-JSON error body from Google token endpoint.
    return {};
  }
}

async function exchangeCodeForIdToken(
  code: string,
  config: { clientId: string; clientSecret: string; redirectUri: string },
  fetcher: typeof fetch,
  logger?: Logger,
): Promise<string> {
  let response: Response;
  try {
    response = await fetcher(GOOGLE_TOKEN, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Accept: "application/json",
      },
      body: new URLSearchParams({
        code,
        client_id: config.clientId,
        client_secret: config.clientSecret,
        redirect_uri: config.redirectUri,
        grant_type: "authorization_code",
      }),
    });
  } catch (error) {
    logger?.warn(
      { stage: "token_exchange", err: errorForLog(error) },
      "Google OIDC token request failed",
    );
    throw new AppError("UNAUTHENTICATED", AUTH_MESSAGES.googleUnavailable);
  }
  if (!response.ok) {
    const { googleError, googleErrorDescription } =
      await readGoogleErrorBody(response);
    logger?.warn(
      {
        stage: "token_exchange",
        status: response.status,
        googleError,
        googleErrorDescription,
      },
      "Google OIDC token endpoint returned non-OK status",
    );
    throw new AppError("UNAUTHENTICATED", AUTH_MESSAGES.googleUnavailable);
  }
  let tokens: unknown;
  try {
    tokens = await response.json();
  } catch (error) {
    logger?.warn(
      {
        stage: "token_response",
        reason: "invalid_json",
        err: errorForLog(error),
      },
      "Google OIDC response was not valid JSON",
    );
    throw new AppError("UNAUTHENTICATED", AUTH_MESSAGES.googleUnavailable);
  }
  if (
    !tokens ||
    typeof tokens !== "object" ||
    !("id_token" in tokens) ||
    typeof tokens.id_token !== "string"
  ) {
    logger?.warn(
      { stage: "token_response", reason: "missing_id_token" },
      "Google OIDC response missing id_token",
    );
    throw new AppError("UNAUTHENTICATED", AUTH_MESSAGES.googleUnavailable);
  }
  return tokens.id_token;
}

function validateIdTokenClaims(
  payload: Record<string, unknown>,
  nonce: string,
  logger?: Logger,
): { subject: string; email: string; displayName?: string } {
  if (payload.nonce !== nonce) {
    logger?.warn(
      { stage: "id_token_claims", reason: "nonce_mismatch" },
      "Google OIDC ID token nonce mismatch",
    );
    throw new AppError("UNAUTHENTICATED", AUTH_MESSAGES.googleUnavailable);
  }
  if (payload.email_verified !== true) {
    logger?.warn(
      { stage: "id_token_claims", reason: "email_unverified" },
      "Google OIDC ID token email not verified",
    );
    throw new AppError("UNAUTHENTICATED", AUTH_MESSAGES.unverifiedEmail);
  }
  if (typeof payload.sub !== "string" || typeof payload.email !== "string") {
    logger?.warn(
      { stage: "id_token_claims", reason: "missing_sub_or_email" },
      "Google OIDC ID token missing sub or email",
    );
    throw new AppError("UNAUTHENTICATED", AUTH_MESSAGES.googleUnavailable);
  }
  const email = payload.email.trim().toLowerCase();
  if (!email || email.length > 254) {
    logger?.warn(
      { stage: "id_token_claims", reason: "invalid_email" },
      "Google OIDC ID token email invalid",
    );
    throw new AppError("UNAUTHENTICATED", AUTH_MESSAGES.googleUnavailable);
  }
  return {
    subject: payload.sub,
    email,
    displayName:
      typeof payload.name === "string" ? payload.name.slice(0, 100) : undefined,
  };
}

export async function verifiedGoogleIdentity(
  code: string,
  nonce: string,
  env: Env,
  fetcher: typeof fetch,
  keySet: JWTVerifyGetKey | Parameters<typeof jwtVerify>[1] = jwks,
  logger?: Logger,
): Promise<{ subject: string; email: string; displayName?: string }> {
  if (
    !(
      env.GOOGLE_CLIENT_ID &&
      env.GOOGLE_CLIENT_SECRET &&
      env.GOOGLE_REDIRECT_URI
    )
  ) {
    logger?.warn(
      { stage: "config", reason: "missing_google_env" },
      "Google OIDC aborted: missing env vars",
    );
    throw new AppError("INTERNAL", AUTH_MESSAGES.googleUnavailable);
  }
  const idToken = await exchangeCodeForIdToken(
    code,
    {
      clientId: env.GOOGLE_CLIENT_ID,
      clientSecret: env.GOOGLE_CLIENT_SECRET,
      redirectUri: env.GOOGLE_REDIRECT_URI,
    },
    fetcher,
    logger,
  );
  try {
    const { payload } = await jwtVerify(idToken, keySet, {
      issuer: GOOGLE_ISSUERS,
      audience: env.GOOGLE_CLIENT_ID,
    });
    return validateIdTokenClaims(payload, nonce, logger);
  } catch (error) {
    if (error instanceof AppError) throw error;
    const joseCode =
      error &&
      typeof error === "object" &&
      "code" in error &&
      typeof error.code === "string"
        ? error.code
        : undefined;
    logger?.warn(
      { stage: "id_token_verify", joseCode, err: errorForLog(error) },
      "Google OIDC ID token verification failed",
    );
    throw new AppError("UNAUTHENTICATED", AUTH_MESSAGES.googleUnavailable);
  }
}
