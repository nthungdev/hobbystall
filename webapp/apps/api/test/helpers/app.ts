import {
  CSRF_HEADER,
  type Role,
  SESSION_COOKIE,
  type SessionUser,
} from "@hobbystall/shared";
import type { Hono } from "hono";
import { type AppEnv, createApp } from "../../src/app";
import type { Db } from "../../src/db/client";
import { users } from "../../src/db/schema";
import { type Env, loadEnv } from "../../src/env";
import {
  allLimiters,
  createRateLimiters,
  type RateLimiters,
} from "../../src/lib/rate-limit";
import { createLogger } from "../../src/logger";
import { createSession } from "../../src/services/auth";
import type { GoogleKeySet } from "../../src/services/google-oidc";
import { ThumbnailSetting } from "../../src/services/thumbnails";
import { toSessionUser } from "../../src/services/users";
import { createTestDb, type TestDb } from "./db";
import { MOCK_BASE_URL, PokewalletMock } from "./pokewallet-mock";

export const TEST_ORIGIN = "http://localhost:8080";
// Fixed test-only key (32 zero-ish bytes), never used outside tests.
export const TEST_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64");

export interface Session {
  user: SessionUser;
  /** Cookie, CSRF header and JSON content type for mutating requests. */
  headers: Record<string, string>;
}

export interface RequestOptions {
  body?: unknown;
  headers?: Record<string, string>;
  as?: Session;
}

export interface TestApp {
  app: Hono<AppEnv>;
  db: Db;
  testDb: TestDb;
  env: Env;
  pokewallet: PokewalletMock;
  limiters: RateLimiters;
  /** Creates an invited user of `role` with a live session. */
  loginAs(role: Role, email?: string): Promise<Session>;
  request(
    method: string,
    path: string,
    options?: RequestOptions,
  ): Promise<Response>;
  /** Truncates every table and clears the mock, the rate limiter and what the app remembers of the settings. */
  reset(): Promise<void>;
  close(): Promise<void>;
}

export function testEnv(
  databaseUrl: string,
  overrides: Record<string, string | undefined> = {},
): Env {
  return loadEnv({
    NODE_ENV: "test",
    DATABASE_URL: databaseUrl,
    APP_ORIGIN: TEST_ORIGIN,
    COOKIE_SECURE: "false",
    SETTINGS_ENCRYPTION_KEY: TEST_ENCRYPTION_KEY,
    POKEWALLET_API_KEY: "test-env-key",
    POKEWALLET_BASE_URL: MOCK_BASE_URL,
    LOG_LEVEL: "silent",
    ...overrides,
  });
}

let counter = 0;

export async function createTestApp(
  options: {
    env?: Record<string, string | undefined>;
    now?: () => Date;
    oauthFetch?: typeof fetch;
    googleKeySet?: GoogleKeySet;
  } = {},
): Promise<TestApp> {
  const testDb = await createTestDb();
  const env = testEnv(testDb.url, options.env);
  const pokewallet = new PokewalletMock();
  const limiters = createRateLimiters();
  const thumbnails = new ThumbnailSetting({
    db: testDb.db,
    logger: createLogger("silent"),
    now: options.now,
  });
  const app = createApp({
    env,
    db: testDb.db,
    logger: createLogger("silent"),
    fetch: pokewallet.fetch,
    oauthFetch: options.oauthFetch,
    googleKeySet: options.googleKeySet,
    limiters,
    thumbnails,
    now: options.now,
  });

  const loginAs = async (
    role: Role,
    email = role + "-" + ++counter + "@example.com",
  ): Promise<Session> => {
    const [row] = await testDb.db
      .insert(users)
      .values({
        email,
        displayName: role[0]?.toUpperCase() + role.slice(1),
        role,
      })
      .returning();
    if (!row) throw new Error("user insert failed");
    const session = await createSession(
      testDb.db,
      row.id,
      { ip: null, userAgent: "vitest" },
      { ttlDays: 30, idleDays: 7 },
      new Date(),
    );
    return {
      user: toSessionUser(row),
      headers: {
        Cookie: SESSION_COOKIE + "=" + session.token,
        [CSRF_HEADER]: "1",
        "Content-Type": "application/json",
      },
    };
  };

  const request = (
    method: string,
    path: string,
    opts: RequestOptions = {},
  ): Promise<Response> => {
    const headers: Record<string, string> = {
      ...(opts.as?.headers ?? {}),
      ...(opts.headers ?? {}),
    };
    if (opts.body !== undefined && !headers["Content-Type"])
      headers["Content-Type"] = "application/json";
    if (method !== "GET" && headers[CSRF_HEADER] === undefined)
      headers[CSRF_HEADER] = "1";
    const init: RequestInit = { method, headers };
    if (opts.body !== undefined) init.body = JSON.stringify(opts.body);
    return Promise.resolve(app.request(path, init));
  };

  return {
    app,
    db: testDb.db,
    testDb,
    env,
    pokewallet,
    limiters,
    loginAs,
    request,
    reset: async () => {
      await testDb.truncate();
      thumbnails.clear();
      pokewallet.reset();
      for (const l of allLimiters(limiters)) l.reset();
    },
    close: () => testDb.destroy(),
  };
}
