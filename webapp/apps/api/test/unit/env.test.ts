import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { API_BASE, DEFAULT_MARKET_LIMITS } from "@hobbystall/shared";
import { describe, expect, it } from "vitest";
import {
  findEnvFiles,
  loadEnv,
  loadEnvFiles,
  parseEnvContent,
} from "../../src/env";

const base = { DATABASE_URL: "postgres://u:p@localhost/db" };
const production = {
  ...base,
  NODE_ENV: "production",
  APP_ORIGIN: "https://shop.example.com",
};

describe("loadEnv", () => {
  it("applies defaults", () => {
    const env = loadEnv(base);
    expect(env).toMatchObject({
      NODE_ENV: "development",
      PORT: 3000,
      SESSION_TTL_DAYS: 30,
      SESSION_IDLE_DAYS: 7,
      COOKIE_SECURE: false,
      TRUST_PROXY: false,
      APP_TIMEZONE: "UTC",
      POKEWALLET_BASE_URL: API_BASE,
    });
    expect(env.POKEWALLET_API_KEY).toBeUndefined();
  });

  it("defaults COOKIE_SECURE on in production and normalizes APP_ORIGIN", () => {
    const env = loadEnv({
      ...production,
      APP_ORIGIN: "https://hobbystall.example/app/",
    });
    expect(env.COOKIE_SECURE).toBe(true);
    expect(env.APP_ORIGIN).toBe("https://hobbystall.example");
    expect(
      loadEnv({ ...production, COOKIE_SECURE: "false" }).COOKIE_SECURE,
    ).toBe(false);
  });

  it("rejects bad values without echoing secrets", () => {
    expect(() => loadEnv({})).toThrow("DATABASE_URL");
    expect(() =>
      loadEnv({ ...base, SETTINGS_ENCRYPTION_KEY: "c2hvcnQ=" }),
    ).toThrow("32 bytes");
    expect(() => loadEnv({ ...base, APP_TIMEZONE: "Mars/Base" })).toThrow(
      "APP_TIMEZONE",
    );
    expect(() => loadEnv({ ...base, GOOGLE_CLIENT_ID: "client" })).toThrow(
      "must be set together",
    );
    try {
      loadEnv({ ...base, SETTINGS_ENCRYPTION_KEY: "c2VjcmV0LXZhbHVl" });
    } catch (error) {
      expect(String(error)).not.toContain("c2VjcmV0LXZhbHVl");
    }
  });

  it("allows OAuth to remain unconfigured until the project owner adds all three API settings", () => {
    expect(
      loadEnv({
        ...base,
        GOOGLE_CLIENT_ID: "",
        GOOGLE_CLIENT_SECRET: "",
        GOOGLE_REDIRECT_URI: "",
      }).GOOGLE_CLIENT_SECRET,
    ).toBeUndefined();
    expect(() => loadEnv({ ...base, GOOGLE_CLIENT_ID: "client" })).toThrow(
      "must be set together",
    );
    expect(() =>
      loadEnv({
        ...production,
        GOOGLE_CLIENT_ID: "client",
        GOOGLE_CLIENT_SECRET: "secret",
        GOOGLE_REDIRECT_URI:
          "http://hobbystall.example/api/auth/google/callback",
      }),
    ).toThrow("HTTPS");
  });

  it.each([
    ["http://localhost:8080/api/auth/google/callback", true],
    ["http://127.0.0.1:8080/api/auth/google/callback", true],
    ["http://[::1]:8080/api/auth/google/callback", true],
    ["https://shop.example.com/api/auth/google/callback", true],
    ["http://localhost.example.com/api/auth/google/callback", false],
    ["http://localhost@shop.example.com/api/auth/google/callback", false],
    ["http://192.168.1.5:8080/api/auth/google/callback", false],
    ["ftp://localhost/api/auth/google/callback", false],
  ])("in production, callback %s is allowed: %s", (uri, allowed) => {
    const load = () =>
      loadEnv({
        ...production,
        GOOGLE_CLIENT_ID: "client",
        GOOGLE_CLIENT_SECRET: "secret",
        GOOGLE_REDIRECT_URI: uri,
      });
    if (allowed) expect(load().GOOGLE_REDIRECT_URI).toBe(uri);
    else expect(load).toThrow("HTTPS");
  });

  it("reads FIRST_ADMIN_EMAIL as an optional address", () => {
    expect(
      loadEnv({ ...base, FIRST_ADMIN_EMAIL: "" }).FIRST_ADMIN_EMAIL,
    ).toBeUndefined();
    expect(
      loadEnv({ ...base, FIRST_ADMIN_EMAIL: " Owner@Example.com " })
        .FIRST_ADMIN_EMAIL,
    ).toBe("owner@example.com");
    expect(() => loadEnv({ ...base, FIRST_ADMIN_EMAIL: "owner" })).toThrow(
      "FIRST_ADMIN_EMAIL",
    );
  });

  it("reads the app name and the entry pay currency, with neutral defaults", () => {
    expect(
      loadEnv({ ...base, APP_NAME: "", ENTRY_PAY_DEFAULT_CURRENCY: "" }),
    ).toMatchObject({
      APP_NAME: "HobbyStall",
      ENTRY_PAY_DEFAULT_CURRENCY: "USD",
    });
    expect(
      loadEnv({
        ...base,
        APP_NAME: "Card Shop",
        ENTRY_PAY_DEFAULT_CURRENCY: "VND",
      }),
    ).toMatchObject({
      APP_NAME: "Card Shop",
      ENTRY_PAY_DEFAULT_CURRENCY: "VND",
    });
    expect(() =>
      loadEnv({ ...base, ENTRY_PAY_DEFAULT_CURRENCY: "EUR" }),
    ).toThrow("ENTRY_PAY_DEFAULT_CURRENCY");
  });

  it("reads the market limits, and falls back to the built-in ones", () => {
    expect(loadEnv({ ...base, MARKET_PERCENT_BUY_LIMITS: "" })).toMatchObject({
      MARKET_PERCENT_BUY_LIMITS: DEFAULT_MARKET_LIMITS.buy,
      MARKET_PERCENT_SELL_LIMITS: DEFAULT_MARKET_LIMITS.sell,
    });
    expect(
      loadEnv({ ...base, MARKET_PERCENT_SELL_LIMITS: "11, 22,33.5,44" }),
    ).toMatchObject({
      MARKET_PERCENT_BUY_LIMITS: DEFAULT_MARKET_LIMITS.buy,
      MARKET_PERCENT_SELL_LIMITS: [11, 22, 33.5, 44],
    });
  });

  it.each([
    "11,22,33",
    "11,22,33,44,55",
    "11,33,22,44",
    "11,,33,44",
    "a,b,c,d",
  ])("refuses to start with the market limits %s", (value) => {
    for (const key of [
      "MARKET_PERCENT_BUY_LIMITS",
      "MARKET_PERCENT_SELL_LIMITS",
    ])
      expect(() => loadEnv({ ...base, [key]: value })).toThrow(
        `${key}: Enter four rising percents`,
      );
  });

  it("strips a trailing slash from POKEWALLET_BASE_URL", () => {
    expect(
      loadEnv({ ...base, POKEWALLET_BASE_URL: "http://mock:4010/" })
        .POKEWALLET_BASE_URL,
    ).toBe("http://mock:4010");
  });

  it("rejects placeholders in production", () => {
    expect(() =>
      loadEnv({
        ...production,
        GOOGLE_CLIENT_ID: "client",
        GOOGLE_CLIENT_SECRET: "change-me-google-secret",
        GOOGLE_REDIRECT_URI:
          "https://hobbystall.example/api/auth/google/callback",
      }),
    ).toThrow("placeholder");
    expect(() =>
      loadEnv({
        ...production,
        DATABASE_URL: "postgres://hobbystall:change-me@db:5432/hobbystall",
      }),
    ).toThrow("placeholder");
  });

  it("rejects a replace-with placeholder in production", () => {
    expect(() =>
      loadEnv({
        ...production,
        POSTGRES_PASSWORD: "replace-with-a-unique-random-password",
      }),
    ).toThrow("POSTGRES_PASSWORD");
  });

  describe("a setting without a value", () => {
    const names = [
      ...readFileSync(
        new URL("../../src/env.ts", import.meta.url),
        "utf8",
      ).matchAll(/^ {2}([A-Z][A-Z_]+): /gm),
    ].map((match) => match[1]!);
    const REQUIRED = ["DATABASE_URL", "APP_ORIGIN"];

    it("covers every setting", () => {
      expect(names).toContain("LOG_LEVEL");
      expect(names.length).toBeGreaterThan(20);
    });

    it.each(names.filter((name) => !REQUIRED.includes(name)))(
      "%s blank is the same as missing",
      (name) => {
        const { [name]: _, ...without } = production as Record<string, string>;
        for (const blank of ["", "  "])
          expect(loadEnv({ ...without, [name]: blank })).toEqual(
            loadEnv(without),
          );
      },
    );

    it.each(REQUIRED)("%s stops with a message that names it", (name) => {
      for (const value of [undefined, "", "  "])
        expect(() => loadEnv({ ...production, [name]: value })).toThrow(
          `${name}: required`,
        );
    });

    it("uses the address of the dev server without APP_ORIGIN outside production", () => {
      expect(loadEnv({ ...base, APP_ORIGIN: "" }).APP_ORIGIN).toBe(
        "http://localhost:5173",
      );
    });

    it("still refuses wrong values", () => {
      for (const [name, value] of [
        ["LOG_LEVEL", "loud"],
        ["SESSION_TTL_DAYS", "0"],
        ["TRUST_PROXY", "yes"],
        ["APP_ORIGIN", "shop"],
      ])
        expect(() => loadEnv({ ...production, [name!]: value })).toThrow(name);
    });
  });

  describe("HSTS", () => {
    it.each([
      "max-age=0",
      "max-age=15552000",
      "max-age=15552000; includeSubDomains",
      "max-age=31536000; includeSubDomains; preload",
    ])("accepts %s", (HSTS) => {
      expect(loadEnv({ ...production, HSTS }).HSTS).toBe(HSTS);
    });

    it.each([
      "true",
      "15552000",
      "includeSubDomains",
      'max-age=1" always; return 200 "x',
      "max-age=1\nX-Other: 1",
    ])("refuses %j, which nginx would put in its settings", (HSTS) => {
      expect(() => loadEnv({ ...production, HSTS })).toThrow("HSTS: must look");
    });

    it("stops on the old HSTS_DIRECTIVE instead of dropping the rule", () => {
      expect(() =>
        loadEnv({
          ...production,
          HSTS_DIRECTIVE:
            'add_header Strict-Transport-Security "max-age=1" always;',
        }),
      ).toThrow("HSTS_DIRECTIVE: was replaced by HSTS");
    });
  });

  describe("example files", () => {
    const example = (name: string) =>
      parseEnvContent(
        readFileSync(new URL(`../../../../${name}`, import.meta.url), "utf8"),
      );

    it("starts in development with .env.development.example as it is", () => {
      expect(loadEnv(example(".env.development.example"))).toMatchObject({
        NODE_ENV: "development",
        APP_ORIGIN: "http://localhost:5173",
        COOKIE_SECURE: false,
      });
    });

    it("does not start with .env.example until its passwords are replaced", () => {
      const env: Record<string, string> = {
        ...example(".env.example"),
        NODE_ENV: "production",
      };
      expect(() => loadEnv(env)).toThrow("placeholder");
      env.POSTGRES_PASSWORD = "x";
      env.DATABASE_URL = "postgres://hobbystall:x@db:5432/hobbystall";
      expect(loadEnv(env).NODE_ENV).toBe("production");
    });
  });

  describe("dotenv file loading", () => {
    it("parses env file content including comments and quotes", () => {
      const parsed = parseEnvContent(`
        # comment line
        KEY1=val1
        export KEY2="quoted val"
        KEY3='single quoted'
        EMPTY=
        INVALID_NO_EQUALS
      `);
      expect(parsed).toEqual({
        KEY1: "val1",
        KEY2: "quoted val",
        KEY3: "single quoted",
        EMPTY: "",
      });
    });

    it("loads env files into process.env without overriding existing keys", () => {
      const tempDir = mkdtempSync(path.join(tmpdir(), "hobbystall-env-test-"));
      try {
        writeFileSync(
          path.join(tempDir, ".env"),
          "TEST_ENV_VAR=from_env\nTEST_OVERRIDE=original\n",
        );
        writeFileSync(
          path.join(tempDir, ".env.local"),
          "TEST_OVERRIDE=local_override\n",
        );

        const found = findEnvFiles(tempDir);
        expect(found.some((f) => f.endsWith(".env"))).toBe(true);

        process.env.TEST_EXISTING = "do_not_touch";

        const loaded = loadEnvFiles({ cwd: tempDir });
        expect(loaded.length).toBeGreaterThan(0);
        expect(process.env.TEST_ENV_VAR).toBe("from_env");
        expect(process.env.TEST_OVERRIDE).toBe("local_override");
        expect(process.env.TEST_EXISTING).toBe("do_not_touch");
      } finally {
        delete process.env.TEST_ENV_VAR;
        delete process.env.TEST_OVERRIDE;
        delete process.env.TEST_EXISTING;
        rmSync(tempDir, { recursive: true, force: true });
      }
    });
  });
});
