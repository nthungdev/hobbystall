import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { auditLog, products, transactions } from "../../src/db/schema";
import { createTestApp, errorOf, type Session, type TestApp } from "../helpers";
import { uploadCsv } from "./import-helpers";

let t: TestApp;
let admin: Session;
beforeAll(async () => {
  t = await createTestApp();
});
beforeEach(async () => {
  await t.reset();
  admin = await t.loginAs("admin");
});
afterAll(async () => {
  await t.close();
});

const NUL = "a\0b";
const buy = (extra: Record<string, unknown>) => ({
  type: "BUY",
  product: { name: "Badmon 001" },
  quantity: 1,
  unitPrice: 1,
  ...extra,
});
const conversion = (extra: Record<string, unknown>) => ({
  fromProduct: { name: "Badmon 001" },
  fromQty: 1,
  targets: [{ product: { name: "Badmon 002" }, toQty: 1, costTransferred: 1 }],
  ...extra,
});
const payments = () => `/api/entry-pay/users/${admin.user.id}/payments`;

async function expectRefused(
  method: string,
  path: string,
  body: unknown,
  field: string,
) {
  const res = await t.request(method, path, { as: admin, body });
  expect(res.status, `${method} ${path}`).toBe(400);
  const { error } = await errorOf(res);
  expect(error.code).toBe("VALIDATION_ERROR");
  expect(error.message).not.toBe("");
  expect(Object.keys(error.fields ?? {})).toEqual([field]);
}

describe("a NUL character", () => {
  it.each<[string, string, unknown, string]>([
    ["POST", "/api/transactions", buy({ note: NUL }), "note"],
    [
      "POST",
      "/api/transactions",
      buy({ product: { name: NUL } }),
      "product.name",
    ],
    [
      "POST",
      "/api/transactions",
      buy({ counterpartyName: NUL }),
      "counterpartyName",
    ],
    ["POST", "/api/conversions", conversion({ note: NUL }), "note"],
    [
      "POST",
      "/api/conversions",
      conversion({
        targets: [{ product: { name: NUL }, toQty: 1, costTransferred: 1 }],
      }),
      "targets.0.product.name",
    ],
    ["POST", "/api/products", { name: NUL }, "name"],
    ["POST", "/api/counterparties", { kind: "supplier", name: NUL }, "name"],
    [
      "POST",
      "/api/users",
      { email: "nul@example.com", displayName: NUL },
      "displayName",
    ],
  ])("in %s %s is a 400 that names the field", (method, path, body, field) =>
    expectRefused(method, path, body, field),
  );

  it.each([
    "/api/transactions?q=a%00b",
    "/api/conversions?q=a%00b",
    "/api/products?q=a%00b",
    "/api/products/review?q=a%00b",
    "/api/inventory?q=a%00b",
  ])("in %s is a 400", (path) => expectRefused("GET", path, undefined, "q"));

  it("saves nothing", async () => {
    await expectRefused(
      "POST",
      "/api/transactions",
      buy({ note: NUL }),
      "note",
    );
    for (const table of [products, transactions, auditLog])
      expect(await t.db.select().from(table)).toEqual([]);
  });

  it("is only refused as a character, not as the text \\u0000", async () => {
    const res = await t.request("POST", "/api/transactions", {
      as: admin,
      body: buy({ note: String.raw`a\u0000b` }),
    });
    expect(res.status).toBe(201);
  });

  it("is found in deeply nested input without failing", async () => {
    const res = await t.app.request("/api/products", {
      method: "POST",
      headers: admin.headers,
      body: `{"name":${"[".repeat(5000)}"a\\u0000b"${"]".repeat(5000)}}`,
    });
    expect(res.status).toBe(400);
  });
});

describe("a day Postgres does not have", () => {
  it("is a 400 in every request that saves a date", async () => {
    for (const day of ["0000-01-01", "0000-12-31"]) {
      await expectRefused(
        "POST",
        "/api/transactions",
        buy({ date: day }),
        "date",
      );
      await expectRefused(
        "POST",
        "/api/conversions",
        conversion({ date: day }),
        "date",
      );
      await expectRefused(
        "POST",
        payments(),
        { paidOn: day, amount: 1 },
        "paidOn",
      );
    }
  });

  it.each([
    "/api/transactions",
    "/api/conversions",
    "/api/dashboard/summary",
    "/api/dashboard/timeseries",
    "/api/dashboard/top-products",
    "/api/audit",
  ])("is a 400 as a filter of %s", async (path) => {
    await expectRefused("GET", `${path}?from=0000-01-01`, undefined, "from");
    await expectRefused("GET", `${path}?to=0000-01-01`, undefined, "to");
  });

  it("is a row error in an import", async () => {
    const res = await uploadCsv(
      t,
      admin,
      "buy",
      "Date,Where,Product name,Qty,Price/Item\n1/1/0000,,Badmon 001,1,2",
    );
    expect(res.status).toBe(201);
    expect(await res.json()).toMatchObject({ data: { errorCount: 1 } });
  });

  it("is a 400 when the period before the summary would need it", async () => {
    const summary = (from: string, to: string) =>
      t.request("GET", `/api/dashboard/summary?from=${from}&to=${to}`, {
        as: admin,
      });
    await expectRefused(
      "GET",
      "/api/dashboard/summary?from=0001-01-01&to=0001-01-31",
      undefined,
      "from",
    );
    expect((await summary("0001-01-31", "0001-03-02")).status).toBe(400);
    expect((await summary("0001-02-01", "0001-03-03")).status).toBe(200);
  });

  it("does not limit the first and last days that work", async () => {
    for (const path of [
      "/api/transactions?from=0001-01-01&to=9999-12-31",
      "/api/audit?from=0001-01-01&to=9999-12-31",
      "/api/dashboard/timeseries?from=0001-01-01&to=0001-01-31",
      "/api/dashboard/summary?from=9999-12-01&to=9999-12-31",
    ])
      expect((await t.request("GET", path, { as: admin })).status, path).toBe(
        200,
      );
  });
});
