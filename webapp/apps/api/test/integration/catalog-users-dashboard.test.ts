import {
  type ApiError,
  AUTH_MESSAGES,
  adminUserSchema,
  counterpartyListResponseSchema,
  counterpartySchema,
  dashboardSummaryResponseSchema,
  dashboardTimeseriesResponseSchema,
  dashboardTopProductsResponseSchema,
  inventoryListResponseSchema,
  productCategoriesResponseSchema,
  productListResponseSchema,
  productSchema,
} from "@hobbystall/shared";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  createTestApp,
  dataOf,
  envelopeOf,
  errorOf,
  type Session,
  type TestApp,
} from "../helpers";

let t: TestApp;
let admin: Session;
let editor: Session;
beforeAll(async () => {
  t = await createTestApp();
});
beforeEach(async () => {
  await t.reset();
  admin = await t.loginAs("admin");
  editor = await t.loginAs("editor");
});
afterAll(async () => {
  await t.close();
});

const call = (
  method: string,
  path: string,
  body?: unknown,
  as: Session = editor,
): Promise<Response> => t.request(method, path, { as, body });

async function errorStatus(
  res: Response,
  status: number,
): Promise<ApiError["error"]> {
  expect(res.status).toBe(status);
  return (await errorOf(res)).error;
}

describe("products", () => {
  it("creates, rejects duplicates with the existing id, patches and archives", async () => {
    const res = await call("POST", "/api/products", {
      name: "Meowth ex 062/088",
      variant: "Holofoil",
      category: "SV2a",
      marketPrice: 2.5,
    });
    expect(res.status).toBe(201);
    const product = await dataOf(res, productSchema);
    expect(product).toMatchObject({
      displayName: "Meowth ex 062/088 (Holofoil)",
      source: "catalog",
      marketPrice: 2.5,
    });
    expect(product.marketPriceAt).not.toBeNull();

    const dup = await errorStatus(
      await call("POST", "/api/products", {
        name: "meowth ex  062/088",
        variant: "Holofoil",
      }),
      409,
    );
    expect(dup.fields).toEqual({ id: product.id });

    const other = await dataOf(
      await call("POST", "/api/products", {
        name: "Pikachu",
        category: "Base",
        kind: "card",
      }),
      productSchema,
    );
    const rename = await errorStatus(
      await call("PATCH", "/api/products/" + other.id, {
        name: "Meowth ex 062/088",
        variant: "Holofoil",
      }),
      409,
    );
    expect(rename.fields).toEqual({ id: product.id });

    const patched = await dataOf(
      await call("PATCH", "/api/products/" + product.id, {
        lowStockThreshold: 3,
        archived: true,
      }),
      productSchema,
    );
    expect(patched.lowStockThreshold).toBe(3);
    expect(patched.archivedAt).not.toBeNull();

    const list = await dataOf(
      await call("GET", "/api/products?q=pika"),
      productListResponseSchema,
    );
    expect(list.map((p) => p.name)).toEqual(["Pikachu"]);
    expect(
      (
        await envelopeOf(
          await call("GET", "/api/products"),
          productListResponseSchema,
        )
      ).meta?.total,
    ).toBe(1);
    expect(
      (
        await envelopeOf(
          await call("GET", "/api/products?includeArchived=true"),
          productListResponseSchema,
        )
      ).meta?.total,
    ).toBe(2);
    expect(
      await dataOf(
        await call("GET", "/api/products/categories"),
        productCategoriesResponseSchema,
      ),
    ).toEqual(["Base"]);
  });

  it("filters PokeWallet links before pagination and counts the complete filtered result", async () => {
    for (const name of ["Linked A", "Linked B"]) {
      await call("POST", "/api/products", {
        name,
        pokewalletCardId: "sv1-1",
        category: "Base",
      });
    }
    await call("POST", "/api/products", { name: "Unlinked", category: "Base" });
    await call("POST", "/api/products", { name: "Other", category: "Other" });
    const linked = await envelopeOf(
      await call(
        "GET",
        "/api/products?pokewalletLink=linked&pageSize=1&page=2",
      ),
      productListResponseSchema,
    );
    expect(linked.meta?.total).toBe(2);
    expect(linked.data.map((p) => p.name)).toEqual(["Linked B"]);
    const unlinked = await envelopeOf(
      await call("GET", "/api/products?pokewalletLink=unlinked&category=Base"),
      productListResponseSchema,
    );
    expect(unlinked.meta?.total).toBe(1);
    expect(unlinked.data.map((p) => p.name)).toEqual(["Unlinked"]);
    const all = await envelopeOf(
      await call("GET", "/api/products?pokewalletLink=all"),
      productListResponseSchema,
    );
    expect(all.meta?.total).toBe(4);
    await errorStatus(
      await call("GET", "/api/products?pokewalletLink=invalid"),
      400,
    );
  });

  it("fills a missing category from the first buy that has one", async () => {
    await call("POST", "/api/transactions", {
      type: "SELL",
      product: { name: "Box" },
      quantity: 1,
      unitPrice: 1,
    });
    await call("POST", "/api/transactions", {
      type: "BUY",
      product: { name: "Box" },
      quantity: 1,
      unitPrice: 1,
    });
    await call("POST", "/api/transactions", {
      type: "BUY",
      product: { name: "Box", category: "First" },
      quantity: 1,
      unitPrice: 1,
    });
    await call("POST", "/api/transactions", {
      type: "BUY",
      product: { name: "Box", category: "Second" },
      quantity: 1,
      unitPrice: 1,
    });
    const rows = await dataOf(
      await call("GET", "/api/inventory"),
      inventoryListResponseSchema,
    );
    expect(rows[0]).toMatchObject({ name: "Box", category: "First" });
  });
});

describe("counterparties", () => {
  it("returns the existing entry for a duplicate name and lists by kind", async () => {
    const list = async (query: string) =>
      dataOf(
        await call("GET", "/api/counterparties" + query),
        counterpartyListResponseSchema,
      );
    const a = await dataOf(
      await call("POST", "/api/counterparties", {
        kind: "supplier",
        name: "Card Shop",
      }),
      counterpartySchema,
    );
    const b = await dataOf(
      await call("POST", "/api/counterparties", {
        kind: "supplier",
        name: "card shop",
      }),
      counterpartySchema,
    );
    expect(b.id).toBe(a.id);
    await call("POST", "/api/counterparties", {
      kind: "customer",
      name: "Card Shop",
    });
    expect(await list("?kind=supplier")).toHaveLength(1);
    await call("PATCH", "/api/counterparties/" + a.id, { archived: true });
    expect(await list("?kind=supplier")).toHaveLength(0);
    expect(await list("?kind=supplier&includeArchived=1")).toHaveLength(1);
  });
});

describe("users (admin)", () => {
  it("creates users, rejects duplicate emails, and protects the last admin", async () => {
    const res = await call(
      "POST",
      "/api/users",
      { email: "New@Example.com", displayName: "New", role: "editor" },
      admin,
    );
    expect(res.status).toBe(201);
    const created = await dataOf(res, adminUserSchema);
    expect(created).toMatchObject({
      email: "new@example.com",
      role: "editor",
      status: "active",
    });
    await errorStatus(
      await call(
        "POST",
        "/api/users",
        { email: "new@example.com", displayName: "X" },
        admin,
      ),
      409,
    );

    const demote = await errorStatus(
      await call(
        "PATCH",
        "/api/users/" + admin.user.id,
        { role: "viewer" },
        admin,
      ),
      409,
    );
    expect(demote.message).toBe(AUTH_MESSAGES.lastAdmin);
    await errorStatus(
      await call(
        "PATCH",
        "/api/users/" + admin.user.id,
        { disabled: true },
        admin,
      ),
      409,
    );

    await call("PATCH", "/api/users/" + created.id, { role: "admin" }, admin);
    expect(
      (
        await call(
          "PATCH",
          "/api/users/" + admin.user.id,
          { role: "viewer" },
          admin,
        )
      ).status,
    ).toBe(200);
    // The demoted admin's own session now reads as a viewer.
    await errorStatus(await call("GET", "/api/users", undefined, admin), 403);
  });

  it("disabling a user ends their sessions", async () => {
    const viewer = await t.loginAs("viewer");
    const user = await dataOf(
      await call(
        "PATCH",
        "/api/users/" + viewer.user.id,
        { disabled: true },
        admin,
      ),
      adminUserSchema,
    );
    expect(user.status).toBe("disabled");
    expect(
      (await t.request("GET", "/api/auth/me", { as: viewer })).status,
    ).toBe(401);
  });
});

describe("dashboard", () => {
  it("summarizes the period with realized profit at the current avg cost", async () => {
    await call("POST", "/api/transactions", {
      type: "BUY",
      date: "2026-10-15",
      product: { name: "Card", marketPrice: 12 },
      quantity: 2,
      unitPrice: 10,
    });
    await call("POST", "/api/transactions", {
      type: "SELL",
      date: "2026-11-07",
      product: { name: "Card" },
      quantity: 1,
      unitPrice: 15,
    });
    await call("POST", "/api/transactions", {
      type: "SELL",
      date: "2026-10-20",
      product: { name: "Card" },
      quantity: 1,
      unitPrice: 11,
    });

    const data = await dataOf(
      await call("GET", "/api/dashboard/summary?from=2026-11-01&to=2026-11-30"),
      dashboardSummaryResponseSchema,
    );
    expect(data).toMatchObject({
      revenue: 15,
      spend: 0,
      sellCount: 1,
      buyCount: 0,
      periodProfit: 5,
      previousPeriodProfit: 1,
    });
    expect(data.periodMargin).toBeCloseTo(1 / 3, 9);
    expect(data).toMatchObject({
      inventoryValue: 0,
      itemCount: 0,
      unitCount: 0,
    });

    const series = await dataOf(
      await call(
        "GET",
        "/api/dashboard/timeseries?from=2026-10-01&to=2026-11-30&bucket=month",
      ),
      dashboardTimeseriesResponseSchema,
    );
    expect(series).toEqual([
      { bucketStart: "2026-10-01", revenue: 11, spend: 20, profit: 1 },
      { bucketStart: "2026-11-01", revenue: 15, spend: 0, profit: 5 },
    ]);
    const weeks = await dataOf(
      await call(
        "GET",
        "/api/dashboard/timeseries?from=2026-11-02&to=2026-11-15&bucket=week",
      ),
      dashboardTimeseriesResponseSchema,
    );
    expect(weeks.map((p) => p.bucketStart)).toEqual([
      "2026-11-02",
      "2026-11-09",
    ]);

    const top = await dataOf(
      await call(
        "GET",
        "/api/dashboard/top-products?from=2026-10-01&to=2026-11-30&metric=revenue&limit=5",
      ),
      dashboardTopProductsResponseSchema,
    );
    expect(top).toMatchObject([{ name: "Card", value: 26 }]);
    await errorStatus(
      await call("GET", "/api/dashboard/summary?from=2026-12-01&to=2026-11-01"),
      400,
    );
    const tooLong = await errorStatus(
      await call("GET", "/api/dashboard/summary?from=2010-01-01&to=2025-01-01"),
      400,
    );
    expect(tooLong.code).toBe("VALIDATION_ERROR");
    expect(tooLong.fields).toEqual({ from: "Range cannot exceed 10 years." });
  });
});
