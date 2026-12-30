import { readFileSync } from "node:fs";
import { SESSION_COOKIE } from "@hobbystall/shared";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { auditLog, sessions, users } from "../../src/db/schema";
import { randomToken, sha256Hex } from "../../src/lib/crypto";
import { resolveSession } from "../../src/services/auth";
import { createTestApp, type TestApp } from "../helpers";

// The staging-bot script (scripts/staging-bot-session.sh) writes sessions with raw SQL. These tests run that
// SQL against the app's session lookup so the script cannot drift from how the app reads sessions.
const scripts = new URL("../../../../scripts/", import.meta.url);
const read = (name: string) => readFileSync(new URL(name, scripts), "utf8");

/** The subset of psql variable interpolation the SQL files use: :'name' (quoted literal) and :name (raw). */
function interpolate(text: string, vars: Record<string, string>): string {
  return text.replace(
    /:'(\w+)'|:(\w+)\b/g,
    (match, quoted?: string, raw?: string) => {
      const name = (quoted ?? raw)!;
      if (!(name in vars)) return match;
      return quoted ? `'${vars[name]!.replace(/'/g, "''")}'` : vars[name]!;
    },
  );
}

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

const policy = { ttlDays: 30, idleDays: 7 };
const mint = async (ttlDays = 30) => {
  const token = randomToken();
  await t.db.execute(
    sql.raw(
      interpolate(read("sql/staging-bot-mint.sql"), {
        session_hash: sha256Hex(token),
        ttl_days: String(ttlDays),
      }),
    ),
  );
  return token;
};
const bot = async () =>
  (
    await t.db
      .select()
      .from(users)
      .where(eq(users.email, "staging-bot@staging.invalid"))
  )[0];

describe("staging-bot session script", () => {
  it("mints a session the app accepts for an active admin bot, idempotently and with an audit row", async () => {
    const first = await mint();
    const second = await mint(5);
    const now = new Date();
    for (const token of [first, second]) {
      const resolved = await resolveSession(t.db, token, policy, now);
      expect(resolved?.user).toMatchObject({
        email: "staging-bot@staging.invalid",
        displayName: "Staging bot",
        role: "admin",
      });
    }
    expect(
      await t.db
        .select()
        .from(users)
        .where(eq(users.email, "staging-bot@staging.invalid")),
    ).toHaveLength(1);
    expect((await bot())?.googleSubject).toBeNull();
    expect(
      await resolveSession(
        t.db,
        second,
        policy,
        new Date(now.getTime() + 6 * 86_400_000),
      ),
    ).toBeNull();
    expect(
      await t.db
        .select()
        .from(auditLog)
        .where(eq(auditLog.action, "staging_bot.session_minted")),
    ).toHaveLength(2);
  });

  it("revokes every bot session without disabling the bot", async () => {
    const token = await mint();
    await t.db.execute(sql.raw(read("sql/staging-bot-revoke.sql")));
    expect(await resolveSession(t.db, token, policy, new Date())).toBeNull();
    expect((await bot())?.disabledAt).toBeNull();
    expect(
      await resolveSession(t.db, await mint(), policy, new Date()),
    ).not.toBeNull();
  });

  it("keeps a disabled bot disabled: minting refuses until the owner reactivates it by hand", async () => {
    const token = await mint();
    await t.db.execute(sql.raw(read("sql/staging-bot-disable.sql")));
    expect((await bot())?.disabledAt).not.toBeNull();
    expect(await resolveSession(t.db, token, policy, new Date())).toBeNull();

    const sessionsBefore = (await t.db.select().from(sessions)).length;
    const auditBefore = (
      await t.db
        .select()
        .from(auditLog)
        .where(eq(auditLog.action, "staging_bot.session_minted"))
    ).length;
    await expect(mint()).rejects.toThrow(/staging-bot is disabled/);
    expect((await bot())?.disabledAt).not.toBeNull();
    expect(await t.db.select().from(sessions)).toHaveLength(sessionsBefore);
    expect(
      await t.db
        .select()
        .from(auditLog)
        .where(eq(auditLog.action, "staging_bot.session_minted")),
    ).toHaveLength(auditBefore);

    // The documented manual re-enable (Settings > Users > Reactivate does the same).
    await t.db
      .update(users)
      .set({ disabledAt: null })
      .where(eq(users.email, "staging-bot@staging.invalid"));
    expect(
      await resolveSession(t.db, await mint(), policy, new Date()),
    ).not.toBeNull();
  });

  it("prints the app cookie name and passes only the token hash to psql", () => {
    const script = read("staging-bot-session.sh");
    expect(script).toContain(`COOKIE_NAME=${SESSION_COOKIE}`);
    expect(script).toContain("\\\\set session_hash %s");
  });
});
