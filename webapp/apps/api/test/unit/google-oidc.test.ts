import { generateKeyPair, SignJWT } from "jose";
import { describe, expect, it, vi } from "vitest";
import { loadEnv } from "../../src/env";
import type { Logger } from "../../src/logger";
import {
  safeNext,
  verifiedGoogleIdentity,
} from "../../src/services/google-oidc";

const clientId = "test-client.apps.googleusercontent.com";
const env = loadEnv({
  NODE_ENV: "test",
  DATABASE_URL: "postgres://u:p@localhost/db",
  GOOGLE_CLIENT_ID: clientId,
  GOOGLE_CLIENT_SECRET: "test-only-secret",
  GOOGLE_REDIRECT_URI: "http://localhost:3000/api/auth/google/callback",
});

describe("Google OIDC validation", () => {
  it("keeps the post-login destination on the app origin", () => {
    expect(safeNext("/transactions?page=2#latest")).toBe(
      "/transactions?page=2#latest",
    );
    expect(safeNext("//evil.example/path")).toBe("/");
    expect(safeNext("/\\\\evil.example/path")).toBe("/");
    expect(safeNext("/login?next=%2F")).toBe("/");
  });

  it("accepts a correctly signed Google ID token with matching issuer, audience, expiry, nonce and verified email", async () => {
    const { privateKey, publicKey } = await generateKeyPair("RS256");
    const token = await new SignJWT({
      email: "Invited@Example.com",
      email_verified: true,
      name: "Invitee",
      nonce: "expected-nonce",
    })
      .setProtectedHeader({ alg: "RS256" })
      .setIssuer("https://accounts.google.com")
      .setAudience(clientId)
      .setSubject("google-subject")
      .setIssuedAt()
      .setExpirationTime("5m")
      .sign(privateKey);
    const fetcher: typeof fetch = async (_input, init) => {
      expect(init?.method).toBe("POST");
      expect(String(init?.body)).toContain("client_secret=test-only-secret");
      return Response.json({ id_token: token });
    };

    await expect(
      verifiedGoogleIdentity(
        "auth-code",
        "expected-nonce",
        env,
        fetcher,
        publicKey,
      ),
    ).resolves.toEqual({
      subject: "google-subject",
      email: "invited@example.com",
      displayName: "Invitee",
    });
  });

  it("rejects unverified email and a mismatched nonce", async () => {
    const { privateKey, publicKey } = await generateKeyPair("RS256");
    const signedToken = (emailVerified: boolean, nonce: string) =>
      new SignJWT({
        email: "invited@example.com",
        email_verified: emailVerified,
        nonce,
      })
        .setProtectedHeader({ alg: "RS256" })
        .setIssuer("https://accounts.google.com")
        .setAudience(clientId)
        .setSubject("google-subject")
        .setIssuedAt()
        .setExpirationTime("5m")
        .sign(privateKey);
    const fetchToken =
      async (idToken: string): Promise<typeof fetch> =>
      async () =>
        Response.json({ id_token: idToken });

    await expect(
      verifiedGoogleIdentity(
        "code",
        "n",
        env,
        await fetchToken(await signedToken(false, "n")),
        publicKey,
      ),
    ).rejects.toMatchObject({
      message: "Google did not verify this email address.",
    });
    await expect(
      verifiedGoogleIdentity(
        "code",
        "expected",
        env,
        await fetchToken(await signedToken(true, "wrong")),
        publicKey,
      ),
    ).rejects.toMatchObject({ code: "UNAUTHENTICATED" });
  });

  it("logs structured token-exchange and id-token verification failures when logger is provided", async () => {
    const warn = vi.fn();
    const logger = { warn } as unknown as Logger;
    const errorFetch: typeof fetch = async () =>
      Response.json(
        { error: "redirect_uri_mismatch", error_description: "URI mismatch" },
        { status: 400 },
      );

    await expect(
      verifiedGoogleIdentity(
        "code",
        "nonce",
        env,
        errorFetch,
        undefined,
        logger,
      ),
    ).rejects.toMatchObject({
      code: "UNAUTHENTICATED",
    });
    expect(warn).toHaveBeenCalledWith(
      expect.objectContaining({
        stage: "token_exchange",
        status: 400,
        googleError: "redirect_uri_mismatch",
        googleErrorDescription: "URI mismatch",
      }),
      expect.any(String),
    );
  });
});
