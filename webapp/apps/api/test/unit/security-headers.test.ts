import { Hono } from "hono";
import { describe, expect, it, vi } from "vitest";
import type { AppEnv } from "../../src/context";
import type { Executor } from "../../src/db/client";
import { securityHeaders } from "../../src/middleware/security-headers";

/** A database whose thumbnail setting is `value`, or one that fails. */
const dbWith = (value: boolean | Error) => {
  const select = vi.fn(() => ({
    from: () => ({
      where: async () => {
        if (value instanceof Error) throw value;
        return [{ value }];
      },
    }),
  }));
  return { db: { select } as unknown as Executor, select };
};

const logger = { warn: vi.fn() };

const headersFor = async (HSTS?: string) => {
  const app = new Hono<AppEnv>();
  const { db } = dbWith(false);
  app.use(
    "*",
    securityHeaders({ env: { HSTS, STATIC_DIR: undefined }, db, logger }),
  );
  app.get("/", (c) => c.text("ok"));
  return (await app.request("/")).headers;
};

const USUAL_IMAGES = "img-src 'self' data:;";
const WITH_PICTURES =
  "img-src 'self' data: https://tcgplayer-cdn.tcgplayer.com;";

const policyFor = async (
  path: string,
  value: boolean | Error,
  { STATIC_DIR }: { STATIC_DIR?: string } = { STATIC_DIR: "/app/public" },
) => {
  const app = new Hono<AppEnv>();
  const { db, select } = dbWith(value);
  app.use("*", securityHeaders({ env: { STATIC_DIR }, db, logger }));
  app.all("*", (c) => c.text("ok"));
  const response = await app.request(path);
  return {
    policy: response.headers.get("content-security-policy"),
    reads: select.mock.calls.length,
  };
};

describe("pictures from TCGplayer on a single-service deploy", () => {
  it.each(["/", "/prices", "/settings/integrations"])(
    "are allowed on %s only while the setting is on",
    async (path) => {
      const off = await policyFor(path, false);
      expect(off.policy).toContain(USUAL_IMAGES);
      const on = await policyFor(path, true);
      expect(on.policy).toContain(WITH_PICTURES);
      // Nothing else about the policy changes.
      expect(on.policy?.replace(WITH_PICTURES, USUAL_IMAGES)).toBe(off.policy);
    },
  );

  it.each(["/api/healthz", "/api", "/assets/index.js"])(
    "are not asked about for %s",
    async (path) => {
      const answer = await policyFor(path, true);
      expect(answer.policy).toContain(USUAL_IMAGES);
      expect(answer.reads).toBe(0);
    },
  );

  it("are not asked about where nginx sends the pages", async () => {
    const answer = await policyFor("/prices", true, {});
    expect(answer.policy).toContain(USUAL_IMAGES);
    expect(answer.reads).toBe(0);
  });

  it("stay off when the setting cannot be read", async () => {
    const answer = await policyFor("/prices", new Error("database is down"));
    expect(answer.policy).toContain(USUAL_IMAGES);
    expect(logger.warn).toHaveBeenCalled();
  });
});

describe("HTTPS rule of the API", () => {
  it("is not sent unless HSTS is set", async () => {
    const headers = await headersFor();
    expect(headers.has("strict-transport-security")).toBe(false);
    expect(headers.get("x-content-type-options")).toBe("nosniff");
  });

  it("is exactly the value of HSTS", async () => {
    const value = "max-age=15552000";
    expect((await headersFor(value)).get("strict-transport-security")).toBe(
      value,
    );
  });
});
