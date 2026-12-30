import {
  API_BASE_PATH,
  apiRoutes,
  hasRole,
  ROLES,
  type Role,
  type RouteDef,
} from "@hobbystall/shared";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../../src/app";
import { createLogger } from "../../src/logger";
import { createTestApp, type Session, type TestApp } from "../helpers";

const SAMPLE_ID = "6f1d2c3b-4a5e-4f60-8a71-b2c3d4e5f601";

function concretePath(path: string): string {
  return (
    API_BASE_PATH +
    path
      .replace(/:kind\{[^}]+\}/, "transactions.csv")
      .replace(":setId", "23237")
      .replace(":side", "buy")
      .replace(":productId", SAMPLE_ID)
      .replace(":id", SAMPLE_ID)
  );
}

const routes: [string, RouteDef][] = Object.entries(apiRoutes);
const protectedRoutes = routes.filter(([, r]) => r.access !== "public");

let t: TestApp;
let sessions: Record<Role, Session>;
beforeAll(async () => {
  t = await createTestApp();
});
beforeEach(async () => {
  await t.reset();
  sessions = {
    admin: await t.loginAs("admin"),
    editor: await t.loginAs("editor"),
    viewer: await t.loginAs("viewer"),
  };
});
afterAll(async () => {
  await t.close();
});

describe("roles × routes", () => {
  it.each(protectedRoutes)("%s requires a session", async (_key, route) => {
    const res = await t.request(route.method, concretePath(route.path), {
      body: route.method === "GET" ? undefined : {},
    });
    expect(res.status).toBe(401);
    expect(await res.json()).toMatchObject({
      error: { code: "UNAUTHENTICATED" },
    });
  });

  it.each(protectedRoutes)(
    "%s enforces its minimum role",
    async (_key, route) => {
      if (route.access === "public") return;
      for (const role of ROLES) {
        const res = await t.request(route.method, concretePath(route.path), {
          as: sessions[role],
          body: route.method === "GET" ? undefined : {},
        });
        if (hasRole(role, route.access))
          expect([401, 403]).not.toContain(res.status);
        else {
          expect(res.status).toBe(403);
          expect(await res.json()).toMatchObject({
            error: { code: "FORBIDDEN" },
          });
        }
      }
    },
  );
});

describe("readiness gating", () => {
  it("readyz is 503 until migrations ran", async () => {
    const readiness = { migrations: false };
    const app = createApp({
      env: t.env,
      db: t.db,
      logger: createLogger("silent"),
      readiness,
    });
    const before = await app.request("/api/readyz");
    expect(before.status).toBe(503);
    expect(await before.json()).toEqual({
      ok: false,
      db: true,
      migrations: false,
    });
    readiness.migrations = true;
    expect((await app.request("/api/readyz")).status).toBe(200);
    expect((await app.request("/api/healthz")).status).toBe(200);
  });
});
