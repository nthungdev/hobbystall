import { AUTH_MESSAGES, SESSION_COOKIE } from "@hobbystall/shared";
import { eq } from "drizzle-orm";
import { generateKeyPair, SignJWT } from "jose";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { auditLog, sessions, users } from "../../src/db/schema";
import { sha256Hex } from "../../src/lib/crypto";
import { loginWithGoogle } from "../../src/services/auth";
import { createTestApp, type TestApp } from "../helpers";

let t: TestApp;
beforeAll(async () => {
  t = await createTestApp();
});
beforeEach(async () => {
  await t.reset();
});
afterAll(async () => {
  await t.close();
});

const loginCtx = {
  userId: null,
  ip: "127.0.0.1",
  requestId: "google-test",
  importBatchId: null,
  userAgent: "vitest",
};
const policy = { ttlDays: 30, idleDays: 7 };

describe("Google account linking and sessions", () => {
  it("links an invited active user by verified email and creates the existing opaque session", async () => {
    const invited = await t.loginAs("editor", "editor@example.com");
    const result = await loginWithGoogle(
      t.db,
      { subject: "google-sub-1", email: "editor@example.com" },
      loginCtx,
      policy,
      new Date(),
    );
    expect(result.user).toEqual(invited.user);
    expect(result.session.token).toHaveLength(43);
    const [row] = await t.db
      .select()
      .from(users)
      .where(eq(users.id, invited.user.id));
    expect(row?.googleSubject).toBe("google-sub-1");
    const stored = await t.db.select().from(sessions);
    expect(stored.some((session) => session.id === result.session.token)).toBe(
      false,
    );
    expect(stored.some((session) => session.userId === invited.user.id)).toBe(
      true,
    );
    expect(
      await t.db
        .select()
        .from(auditLog)
        .where(eq(auditLog.action, "auth.login")),
    ).toHaveLength(1);
  });

  it("rejects unknown emails after the first admin exists without provisioning another user", async () => {
    await loginWithGoogle(
      t.db,
      { subject: "initial-admin", email: "owner@example.com" },
      loginCtx,
      policy,
      new Date(),
    );
    await expect(
      loginWithGoogle(
        t.db,
        { subject: "unknown-sub", email: "stranger@example.com" },
        loginCtx,
        policy,
        new Date(),
      ),
    ).rejects.toMatchObject({ message: AUTH_MESSAGES.unknownInvite });
    expect(await t.db.select().from(users)).toHaveLength(1);
  });

  it("rejects disabled accounts and a linked subject presented with a different email", async () => {
    const disabled = await t.loginAs("viewer", "disabled@example.com");
    await t.db
      .update(users)
      .set({ disabledAt: new Date() })
      .where(eq(users.id, disabled.user.id));
    await expect(
      loginWithGoogle(
        t.db,
        { subject: "disabled-sub", email: "disabled@example.com" },
        loginCtx,
        policy,
        new Date(),
      ),
    ).rejects.toMatchObject({ message: AUTH_MESSAGES.disabledAccount });

    const linked = await t.loginAs("viewer", "linked@example.com");
    await t.db
      .update(users)
      .set({ googleSubject: "linked-sub" })
      .where(eq(users.id, linked.user.id));
    await expect(
      loginWithGoogle(
        t.db,
        { subject: "linked-sub", email: "other@example.com" },
        loginCtx,
        policy,
        new Date(),
      ),
    ).rejects.toMatchObject({ message: AUTH_MESSAGES.unknownInvite });
  });
});

describe("Google OAuth routes", () => {
  it("creates the initial admin on a valid Google callback when the database has no users", async () => {
    const { privateKey, publicKey } = await generateKeyPair("RS256");
    let idToken = "";
    const oauth = await createTestApp({
      env: {
        GOOGLE_CLIENT_ID: "test-client.apps.googleusercontent.com",
        GOOGLE_CLIENT_SECRET: "test-only-secret",
        GOOGLE_REDIRECT_URI: "http://localhost:3000/api/auth/google/callback",
      },
      googleKeySet: publicKey,
      oauthFetch: async () => Response.json({ id_token: idToken }),
    });
    try {
      const start = await oauth.request("GET", "/api/auth/google");
      const oauthCookie = start.headers.get("set-cookie")?.split(";")[0] ?? "";
      const state = JSON.parse(
        Buffer.from(oauthCookie.split("=")[1] ?? "", "base64url").toString(),
      ) as { state: string; nonce: string };
      idToken = await new SignJWT({
        email: "first@example.com",
        email_verified: true,
        name: "First Admin",
        nonce: state.nonce,
      })
        .setProtectedHeader({ alg: "RS256" })
        .setIssuer("https://accounts.google.com")
        .setAudience("test-client.apps.googleusercontent.com")
        .setSubject("first-admin-google-subject")
        .setIssuedAt()
        .setExpirationTime("5m")
        .sign(privateKey);

      const callback = await oauth.request(
        "GET",
        `/api/auth/google/callback?state=${state.state}&code=first-login`,
        {
          headers: { Cookie: oauthCookie },
        },
      );
      expect(callback.status).toBe(302);
      expect(callback.headers.get("location")).toBe("http://localhost:8080/");
      const [admin] = await oauth.db.select().from(users);
      expect(admin).toMatchObject({
        email: "first@example.com",
        displayName: "First Admin",
        role: "admin",
        googleSubject: "first-admin-google-subject",
      });
      const sessionCookie =
        callback.headers
          .getSetCookie()
          .find((cookie) => cookie.startsWith(SESSION_COOKIE + "="))
          ?.split(";")[0] ?? "";
      expect(sessionCookie).toMatch(new RegExp(`^${SESSION_COOKIE}=`));
      const me = await oauth.request("GET", "/api/auth/me", {
        headers: { Cookie: sessionCookie },
      });
      expect(me.status).toBe(200);
    } finally {
      await oauth.close();
    }
  });

  it("sends only the OIDC scopes and validates state before processing callbacks", async () => {
    const oauth = await createTestApp({
      env: {
        GOOGLE_CLIENT_ID: "test-client.apps.googleusercontent.com",
        GOOGLE_CLIENT_SECRET: "test-secret",
        GOOGLE_REDIRECT_URI: "http://localhost:3000/api/auth/google/callback",
      },
    });
    try {
      const start = await oauth.request(
        "GET",
        "/api/auth/google?next=%2Ftransactions%3Fpage%3D2",
      );
      expect(start.status).toBe(302);
      const authorization = new URL(start.headers.get("location") ?? "");
      expect(authorization.searchParams.get("scope")).toBe(
        "openid email profile",
      );
      const cookie = start.headers.get("set-cookie")?.split(";")[0] ?? "";
      const callback = await oauth.request(
        "GET",
        "/api/auth/google/callback?state=forged&code=ignored",
        { headers: { Cookie: cookie } },
      );
      expect(callback.status).toBe(302);
      expect(
        new URL(callback.headers.get("location") ?? "").searchParams.get(
          "error",
        ),
      ).toBe("google");
      expect(await oauth.db.select().from(users)).toHaveLength(0);
    } finally {
      await oauth.close();
    }
  });

  it("validates the callback, links the invite, sets the session cookie and rotates an existing session", async () => {
    const { privateKey, publicKey } = await generateKeyPair("RS256");
    let idToken = "";
    const oauth = await createTestApp({
      env: {
        GOOGLE_CLIENT_ID: "test-client.apps.googleusercontent.com",
        GOOGLE_CLIENT_SECRET: "test-only-secret",
        GOOGLE_REDIRECT_URI: "http://localhost:3000/api/auth/google/callback",
      },
      googleKeySet: publicKey,
      oauthFetch: async () => Response.json({ id_token: idToken }),
    });
    try {
      const invited = await oauth.loginAs("viewer", "callback@example.com");
      const priorCookie = invited.headers.Cookie?.split(";")[0] ?? "";
      const start = await oauth.request(
        "GET",
        "/api/auth/google?next=%2Ftransactions%3Fpage%3D2",
        { headers: { Cookie: priorCookie } },
      );
      const oauthCookie = start.headers.get("set-cookie")?.split(";")[0] ?? "";
      const state = JSON.parse(
        Buffer.from(oauthCookie.split("=")[1] ?? "", "base64url").toString(),
      ) as { state: string; nonce: string };
      idToken = await new SignJWT({
        email: "callback@example.com",
        email_verified: true,
        nonce: state.nonce,
      })
        .setProtectedHeader({ alg: "RS256" })
        .setIssuer("https://accounts.google.com")
        .setAudience("test-client.apps.googleusercontent.com")
        .setSubject("google-callback-subject")
        .setIssuedAt()
        .setExpirationTime("5m")
        .sign(privateKey);

      const callback = await oauth.request(
        "GET",
        `/api/auth/google/callback?state=${state.state}&code=one-time-code`,
        {
          headers: { Cookie: `${priorCookie}; ${oauthCookie}` },
        },
      );
      expect(callback.status).toBe(302);
      expect(callback.headers.get("location")).toBe(
        "http://localhost:8080/transactions?page=2",
      );
      const sessionCookie = callback.headers.get("set-cookie") ?? "";
      expect(sessionCookie).toMatch(new RegExp(`${SESSION_COOKIE}=`));
      expect(sessionCookie).toMatch(/HttpOnly/i);
      expect(sessionCookie).toMatch(/SameSite=Lax/i);
      const oldSessionId = sha256Hex(priorCookie.split("=")[1] ?? "");
      expect(
        await oauth.db
          .select()
          .from(sessions)
          .where(eq(sessions.id, oldSessionId)),
      ).toHaveLength(0);
      expect(await oauth.db.select().from(sessions)).toHaveLength(1);
      const [linked] = await oauth.db
        .select()
        .from(users)
        .where(eq(users.email, "callback@example.com"));
      expect(linked?.googleSubject).toBe("google-callback-subject");
    } finally {
      await oauth.close();
    }
  });

  it("keeps logout and CSRF protection on the session routes", async () => {
    const viewer = await t.loginAs("viewer");
    const logout = await t.request("POST", "/api/auth/logout", { as: viewer });
    expect(logout.status).toBe(200);
    expect(
      (
        await t.request("GET", "/api/auth/me", {
          headers: {
            Cookie: `${SESSION_COOKIE}=${viewer.headers.Cookie?.split("=")[1]}`,
          },
        })
      ).status,
    ).toBe(401);
    const missingCsrf = await t.app.request("/api/auth/logout", {
      method: "POST",
    });
    expect(missingCsrf.status).toBe(403);
    const originSession = await t.loginAs("viewer", "origin@example.com");
    expect(
      (
        await t.request("POST", "/api/auth/logout", {
          as: originSession,
          headers: { Origin: "https://evil.example" },
        })
      ).status,
    ).toBe(403);
    const expired = await t.loginAs("viewer", "expired@example.com");
    await t.db.update(sessions).set({ expiresAt: new Date(Date.now() - 1000) });
    expect(
      (await t.request("GET", "/api/auth/me", { as: expired })).status,
    ).toBe(401);
  });
});
