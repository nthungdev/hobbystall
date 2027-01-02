import { Hono } from "hono";
import { describe, expect, it, vi } from "vitest";
import type { AppEnv } from "../../src/context";
import type { Db } from "../../src/db/client";
import { securityHeaders } from "../../src/middleware/security-headers";
import { ThumbnailSetting } from "../../src/services/thumbnails";

/** The setting as the page headers read it. */
const settingIs = (tcgplayer: boolean) => ({
  get: vi.fn(async () => ({ tcgplayer })),
});

const headersFor = async (HSTS?: string) => {
  const app = new Hono<AppEnv>();
  app.use(
    "*",
    securityHeaders({
      env: { HSTS, STATIC_DIR: undefined },
      thumbnails: settingIs(false),
    }),
  );
  app.get("/", (c) => c.text("ok"));
  return (await app.request("/")).headers;
};

const USUAL_IMAGES = "img-src 'self' data:;";
const WITH_PICTURES =
  "img-src 'self' data: https://tcgplayer-cdn.tcgplayer.com;";

const policyFor = async (
  path: string,
  value: boolean,
  { STATIC_DIR }: { STATIC_DIR?: string } = { STATIC_DIR: "/app/public" },
) => {
  const app = new Hono<AppEnv>();
  const thumbnails = settingIs(value);
  app.use("*", securityHeaders({ env: { STATIC_DIR }, thumbnails }));
  app.all("*", (c) => c.text("ok"));
  const response = await app.request(path);
  return {
    policy: response.headers.get("content-security-policy"),
    reads: thumbnails.get.mock.calls.length,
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

  it("are not asked about for /branding/favicon.png and keep the sandbox policy", async () => {
    const answer = await policyFor("/branding/favicon.png", true);
    expect(answer.policy).toBe("default-src 'none'; sandbox");
    expect(answer.reads).toBe(0);
  });

  it("do not hold up a page while the database does not answer", async () => {
    const stalled = {
      select: () => ({ from: () => ({ where: () => new Promise(() => {}) }) }),
    } as unknown as Db;
    const app = new Hono<AppEnv>();
    const thumbnails = new ThumbnailSetting({
      db: stalled,
      logger: { warn: vi.fn() },
      timeoutMs: 20,
    });
    app.use(
      "*",
      securityHeaders({ env: { STATIC_DIR: "/app/public" }, thumbnails }),
    );
    app.get("/prices", (c) => c.text("ok"));
    const response = await app.request("/prices");
    expect(response.status).toBe(200);
    expect(response.headers.get("content-security-policy")).toContain(
      USUAL_IMAGES,
    );
  });

  it("are not asked about where nginx sends the pages", async () => {
    const answer = await policyFor("/prices", true, {});
    expect(answer.policy).toContain(USUAL_IMAGES);
    expect(answer.reads).toBe(0);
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
