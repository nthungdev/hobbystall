import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { users } from "../../src/db/schema";
import { loginWithGoogle } from "../../src/services/auth";
import { createTestApp, type TestApp } from "../helpers";

describe.each([
  [undefined, "USD"],
  ["VND", "VND"],
] as const)("ENTRY_PAY_DEFAULT_CURRENCY=%s", (setting, expected) => {
  let t: TestApp;
  beforeAll(async () => {
    t = await createTestApp({ env: { ENTRY_PAY_DEFAULT_CURRENCY: setting } });
  });
  afterAll(async () => {
    await t.close();
  });

  const currencyOf = async (email: string) =>
    (await t.db.select().from(users).where(eq(users.email, email)))[0]
      ?.entryPayCurrency;

  it(`gives the first admin and an invited user ${expected}`, async () => {
    await loginWithGoogle(
      t.db,
      { subject: "first", email: "first@example.com" },
      { userId: null, ip: null, requestId: "first", userAgent: null },
      { ttlDays: 30, idleDays: 7 },
      new Date(),
      { entryPayCurrency: t.env.ENTRY_PAY_DEFAULT_CURRENCY },
    );
    expect(await currencyOf("first@example.com")).toBe(expected);

    const res = await t.request("POST", "/api/users", {
      body: { email: "new@example.com", displayName: "New", role: "editor" },
      as: await t.loginAs("admin"),
    });
    expect(res.status).toBe(201);
    expect(await currencyOf("new@example.com")).toBe(expected);
  });
});
