import { AUTH_MESSAGES } from "@hobbystall/shared";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { auditLog, sessions, users } from "../../src/db/schema";
import { loginWithGoogle } from "../../src/services/auth";
import { createTestApp, type TestApp } from "../helpers";

describe("first Google sign-in bootstrap", () => {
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

  it("creates the first verified Google user as admin and rejects later uninvited users", async () => {
    const admin = await loginWithGoogle(
      t.db,
      {
        subject: "first-google-subject",
        email: "owner@example.com",
        displayName: "Owner",
      },
      {
        userId: null,
        ip: null,
        requestId: "bootstrap-test",
        importBatchId: null,
        userAgent: null,
      },
      { ttlDays: 30, idleDays: 7 },
      new Date(),
    );
    expect(admin.user).toMatchObject({
      email: "owner@example.com",
      role: "admin",
      displayName: "Owner",
    });
    expect(await t.db.select().from(users)).toHaveLength(1);
    expect(await t.db.select().from(sessions)).toHaveLength(1);
    const [created] = await t.db
      .select()
      .from(auditLog)
      .where(eq(auditLog.action, "user.create"));
    expect(created?.after).toMatchObject({ bootstrap: "first_google_sign_in" });

    await expect(
      loginWithGoogle(
        t.db,
        { subject: "later-google-subject", email: "later@example.com" },
        {
          userId: null,
          ip: null,
          requestId: "later-login",
          importBatchId: null,
          userAgent: null,
        },
        { ttlDays: 30, idleDays: 7 },
        new Date(),
      ),
    ).rejects.toMatchObject({ message: AUTH_MESSAGES.unknownInvite });
    expect(await t.db.select().from(users)).toHaveLength(1);
  });

  it("allows only one concurrent first sign-in to claim the empty database", async () => {
    const policy = { ttlDays: 30, idleDays: 7 };
    const first = loginWithGoogle(
      t.db,
      { subject: "first-subject", email: "first@example.com" },
      { userId: null, ip: null, requestId: "first", userAgent: null },
      policy,
      new Date(),
    );
    const second = loginWithGoogle(
      t.db,
      { subject: "second-subject", email: "second@example.com" },
      { userId: null, ip: null, requestId: "second", userAgent: null },
      policy,
      new Date(),
    );
    const outcomes = await Promise.allSettled([first, second]);
    expect(
      outcomes.filter((outcome) => outcome.status === "fulfilled"),
    ).toHaveLength(1);
    expect(
      outcomes.filter((outcome) => outcome.status === "rejected"),
    ).toHaveLength(1);
    const [admin] = await t.db.select().from(users);
    expect(admin?.role).toBe("admin");
    expect(await t.db.select().from(sessions)).toHaveLength(1);
  });

  it("lets only FIRST_ADMIN_EMAIL claim the empty database", async () => {
    const signIn = (email: string, subject: string) =>
      loginWithGoogle(
        t.db,
        { subject, email },
        { userId: null, ip: null, requestId: subject, userAgent: null },
        { ttlDays: 30, idleDays: 7 },
        new Date(),
        { firstAdminEmail: "owner@example.com" },
      );
    await expect(
      signIn("stranger@example.com", "stranger"),
    ).rejects.toMatchObject({ message: AUTH_MESSAGES.unknownInvite });
    expect(await t.db.select().from(users)).toHaveLength(0);
    expect(await t.db.select().from(sessions)).toHaveLength(0);
    const [failed] = await t.db
      .select()
      .from(auditLog)
      .where(eq(auditLog.action, "auth.login_failed"));
    expect(failed?.after).toMatchObject({
      email: "stranger@example.com",
      reason: "not_invited",
    });

    const owner = await signIn("Owner@example.com", "owner");
    expect(owner.user.role).toBe("admin");
    await expect(
      signIn("stranger@example.com", "stranger"),
    ).rejects.toMatchObject({ message: AUTH_MESSAGES.unknownInvite });
  });
});
