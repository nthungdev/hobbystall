import { Hono } from "hono";
import { describe, expect, it } from "vitest";
import type { AppEnv } from "../../src/context";
import { securityHeaders } from "../../src/middleware/security-headers";

const headersFor = async (HSTS?: string) => {
  const app = new Hono<AppEnv>();
  app.use("*", securityHeaders({ HSTS }));
  app.get("/", (c) => c.text("ok"));
  return (await app.request("/")).headers;
};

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
