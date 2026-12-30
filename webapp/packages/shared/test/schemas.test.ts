import { describe, expect, it } from "vitest";
import type { z } from "zod";
import {
  apiErrorSchema,
  apiRoutes,
  createConversionRequestSchema,
  createTransactionRequestSchema,
  createUserRequestSchema,
  ERROR_CODES,
  ERROR_STATUS,
  envelopeSchema,
  exportParamsSchema,
  FIXTURE_IDS,
  hasRole,
  inventoryListQuerySchema,
  type JsonRouteKey,
  pokewalletSearchQuerySchema,
  productListQuerySchema,
  putPokewalletKeyRequestSchema,
  type RouteKey,
  responseFixtures,
  transactionListQuerySchema,
  updateProductRequestSchema,
  validationErrorFrom,
} from "../src/index";

/** The first issue message, or null when the input is valid. */
function firstError(schema: z.ZodType, input: unknown): string | null {
  const result = schema.safeParse(input);
  return result.success ? null : (result.error.issues[0]?.message ?? "unknown");
}

function fieldErrors(
  schema: z.ZodType,
  input: unknown,
): Record<string, string> {
  const result = schema.safeParse(input);
  return result.success ? {} : (validationErrorFrom(result.error).fields ?? {});
}

const routeKeys = Object.keys(apiRoutes) as RouteKey[];
const jsonRouteKeys = Object.keys(responseFixtures) as JsonRouteKey[];

describe("route registry and fixtures", () => {
  it("has unique method + path pairs", () => {
    const seen = new Set(
      routeKeys.map((k) => apiRoutes[k].method + " " + apiRoutes[k].path),
    );
    expect(seen.size).toBe(routeKeys.length);
  });

  it("has a fixture for exactly the routes with a JSON response", () => {
    const withResponse = routeKeys.filter((k) => "response" in apiRoutes[k]);
    expect([...jsonRouteKeys].sort()).toEqual([...withResponse].sort());
    const files = routeKeys.filter((k) => !("response" in apiRoutes[k])).sort();
    expect(files).toEqual(["exports.csv", "pokewallet.image"]);
  });

  it.each(jsonRouteKeys)(
    "%s fixture parses with its response schema",
    (key) => {
      const route = apiRoutes[key];
      const fixture = responseFixtures[key];
      const parsed = route.response.safeParse(fixture);
      expect(parsed.success, JSON.stringify(parsed.error?.issues)).toBe(true);
      if (route.responseKind === "json") {
        expect(
          envelopeSchema(route.response).safeParse({
            data: fixture,
            meta: { page: 1, pageSize: 50, total: 1 },
          }).success,
        ).toBe(true);
      }
    },
  );

  it("maps every error code to its HTTP status and parses the error envelope", () => {
    expect(Object.keys(ERROR_STATUS).sort()).toEqual([...ERROR_CODES].sort());
    expect(ERROR_STATUS.POKEWALLET_UPSTREAM).toBe(502);
    expect(ERROR_STATUS.POKEWALLET_KEY_MISSING).toBe(503);
    expect(
      apiErrorSchema.safeParse({
        error: {
          code: "CONFLICT",
          message: "x",
          fields: { id: FIXTURE_IDS.productCard },
        },
        requestId: "r",
      }).success,
    ).toBe(true);
    expect(
      apiErrorSchema.safeParse({
        error: { code: "TEAPOT", message: "x" },
        requestId: "r",
      }).success,
    ).toBe(false);
  });

  it("orders roles viewer < editor < admin", () => {
    expect(hasRole("admin", "editor")).toBe(true);
    expect(hasRole("editor", "editor")).toBe(true);
    expect(hasRole("viewer", "editor")).toBe(false);
  });
});

describe("createTransactionRequestSchema", () => {
  const body = (overrides: Record<string, unknown> = {}) => ({
    type: "BUY",
    product: {
      name: "Meowth ex 062/088",
      variant: "Holofoil",
      category: "SV2a",
    },
    quantity: 2,
    unitPrice: "10",
    ...overrides,
  });

  it("accepts a product draft and fills defaults", () => {
    expect(createTransactionRequestSchema.parse(body())).toEqual({
      type: "BUY",
      date: null,
      product: {
        name: "Meowth ex 062/088",
        variant: "Holofoil",
        category: "SV2a",
        kind: "card",
        setName: null,
        cardNumber: null,
        rarity: null,
        pokewalletCardId: null,
        marketPrice: null,
      },
      quantity: 2,
      unitPrice: 10,
      marketPrice: null,
      counterpartyName: "",
      note: "",
    });
  });

  it("accepts an existing product id", () => {
    const parsed = createTransactionRequestSchema.parse(
      body({
        type: "SELL",
        product: { id: FIXTURE_IDS.productCard },
        date: "2026-11-07",
      }),
    );
    expect(parsed.product).toEqual({ id: FIXTURE_IDS.productCard });
    expect(parsed.date).toBe("2026-11-07");
  });

  it.each([
    ["a non-object", null, "Invalid transaction."],
    [
      "an unknown type",
      { type: "GIFT" },
      "Transaction type must be BUY or SELL.",
    ],
    [
      "a lower-case type",
      body({ type: "buy" }),
      "Transaction type must be BUY or SELL.",
    ],
    ["a zero quantity", body({ quantity: 0 }), "Quantity must be more than 0."],
    [
      "a fractional quantity (D2)",
      body({ quantity: "1.5" }),
      "Quantity must be a whole number.",
    ],
    [
      "a negative quantity",
      body({ quantity: "-1" }),
      "Quantity must be a number of 0 or more.",
    ],
    [
      "a missing quantity",
      body({ quantity: undefined }),
      "Quantity is required.",
    ],
    ["a missing price", body({ unitPrice: "" }), "Price is required."],
    [
      "a bad price",
      body({ unitPrice: "NaN" }),
      "Price must be a number of 0 or more.",
    ],
    [
      "a huge price",
      body({ unitPrice: 1e9 + 1 }),
      "Price must be 1000000000 or less.",
    ],
    [
      "a bad market price",
      body({ marketPrice: -3 }),
      "Market price must be a number of 0 or more.",
    ],
    [
      "an unknown variant",
      body({ product: { name: "x", variant: "<b>" } }),
      "Unknown variant.",
    ],
    [
      "a long name",
      body({ product: { name: "x".repeat(201) } }),
      "Product name must be 200 characters or fewer.",
    ],
    [
      "a blank name",
      body({ product: { name: "  " } }),
      "Product name is required.",
    ],
    ["a bad product id", body({ product: { id: "nope" } }), "Invalid product."],
    [
      "a bad date",
      body({ date: "=NOW()" }),
      "Date must be a date (YYYY-MM-DD).",
    ],
    [
      "an impossible date",
      body({ date: "2026-02-30" }),
      "Date must be a date (YYYY-MM-DD).",
    ],
    [
      "a long note",
      body({ note: "x".repeat(1001) }),
      "Note must be 1000 characters or fewer.",
    ],
    [
      "a long supplier",
      body({ counterpartyName: "x".repeat(201) }),
      "Where must be 200 characters or fewer.",
    ],
    [
      "a long customer",
      body({ type: "SELL", counterpartyName: "x".repeat(201) }),
      "Customer must be 200 characters or fewer.",
    ],
  ])("rejects %s with the legacy message", (_label, input, message) => {
    expect(firstError(createTransactionRequestSchema, input)).toBe(message);
  });

  it("reports field paths", () => {
    expect(
      fieldErrors(
        createTransactionRequestSchema,
        body({ quantity: 0, product: { name: "" } }),
      ),
    ).toEqual({
      "product.name": "Product name is required.",
      quantity: "Quantity must be more than 0.",
    });
  });
});

describe("createConversionRequestSchema", () => {
  const target = {
    product: { name: "Booster Pack" },
    toQty: 36,
    costTransferred: "120",
  };
  const body = (overrides: Record<string, unknown> = {}) => ({
    fromProduct: { id: FIXTURE_IDS.productBox },
    fromQty: "1",
    targets: [target],
    ...overrides,
  });

  it("parses targets and defaults cost to 0", () => {
    const parsed = createConversionRequestSchema.parse(
      body({
        targets: [
          target,
          { product: { id: FIXTURE_IDS.productPack }, toQty: 1 },
        ],
      }),
    );
    expect(parsed.fromQty).toBe(1);
    expect(parsed.targets.map((t) => [t.toQty, t.costTransferred])).toEqual([
      [36, 120],
      [1, 0],
    ]);
    expect(parsed.targets[1]?.product).toEqual({ id: FIXTURE_IDS.productPack });
  });

  it.each([
    ["no targets", body({ targets: [] }), "Add at least 1 target product."],
    ["a non-array", body({ targets: "x" }), "Add at least 1 target product."],
    [
      "21 targets (D3)",
      body({ targets: Array(21).fill(target) }),
      "At most 20 target products are allowed.",
    ],
    [
      "a zero source quantity",
      body({ fromQty: 0 }),
      "From quantity must be more than 0.",
    ],
    [
      "a zero target quantity",
      body({ targets: [target, { ...target, toQty: "0" }] }),
      "Target 2 quantity must be more than 0.",
    ],
    [
      "a fractional target quantity",
      body({ targets: [{ ...target, toQty: 1.5 }] }),
      "Target 1 quantity must be a whole number.",
    ],
    [
      "a negative cost",
      body({ targets: [{ ...target, costTransferred: -1 }] }),
      "Target 1 cost transferred must be a number of 0 or more.",
    ],
    [
      "a target equal to the source",
      body({
        targets: [{ ...target, product: { id: FIXTURE_IDS.productBox } }],
      }),
      "Target 1 must be a different product.",
    ],
  ])("rejects %s", (_label, input, message) => {
    expect(firstError(createConversionRequestSchema, input)).toBe(message);
  });

  it("accepts 20 targets and points line errors at the line", () => {
    expect(
      firstError(
        createConversionRequestSchema,
        body({ targets: Array(20).fill(target) }),
      ),
    ).toBeNull();
    expect(
      fieldErrors(
        createConversionRequestSchema,
        body({ targets: [target, { ...target, toQty: 0 }] }),
      ),
    ).toEqual({
      "targets.1.toQty": "Target 2 quantity must be more than 0.",
    });
  });
});

describe("query schemas", () => {
  it("pages, sorts and flags", () => {
    expect(transactionListQuerySchema.parse({})).toEqual({
      page: 1,
      pageSize: 50,
      includeVoided: false,
      needsAttention: false,
    });
    expect(
      transactionListQuerySchema.parse({
        page: "2",
        pageSize: "200",
        sort: "total:desc",
        includeVoided: "1",
        type: "sell",
      }),
    ).toEqual({
      page: 2,
      pageSize: 200,
      sort: { field: "total", dir: "desc" },
      includeVoided: true,
      type: "sell",
      needsAttention: false,
    });
    expect(
      transactionListQuerySchema.parse({ needsAttention: "true" })
        .needsAttention,
    ).toBe(true);
    expect(
      productListQuerySchema.parse({ needsAttention: "1" }).needsAttention,
    ).toBe(true);
    expect(
      productListQuerySchema.safeParse({ needsAttention: "invalid" }).success,
    ).toBe(false);
    expect(
      productListQuerySchema.parse({ pokewalletLink: "linked" }).pokewalletLink,
    ).toBe("linked");
    expect(
      productListQuerySchema.parse({ pokewalletLink: "unlinked" })
        .pokewalletLink,
    ).toBe("unlinked");
    expect(
      productListQuerySchema.parse({ pokewalletLink: "all" }).pokewalletLink,
    ).toBe("all");
    expect(
      productListQuerySchema.safeParse({ pokewalletLink: "invalid" }).success,
    ).toBe(false);
    expect(productListQuerySchema.parse({ sort: "displayName" }).sort).toEqual({
      field: "displayName",
      dir: "asc",
    });
    expect(firstError(transactionListQuerySchema, { pageSize: "201" })).toBe(
      "Page size must be 1 to 200.",
    );
    expect(firstError(transactionListQuerySchema, { page: "0" })).toBe(
      "Invalid page number.",
    );
    expect(
      firstError(transactionListQuerySchema, { sort: "password:asc" }),
    ).toMatch(/^Sort must be one of/);
    expect(firstError(transactionListQuerySchema, { from: "2026-13-01" })).toBe(
      "From must be a date (YYYY-MM-DD).",
    );
    expect(inventoryListQuerySchema.parse({ stock: "low" }).stock).toBe("low");
    expect(firstError(inventoryListQuerySchema, { stock: "some" })).toBe(
      "Stock must be all, positive, zero, negative or low.",
    );
    const id = "6f1d2c3b-4a5e-4f60-8a71-b2c3d4e5f699";
    expect(inventoryListQuerySchema.parse({}).productIds).toBeUndefined();
    expect(
      inventoryListQuerySchema.parse({ productIds: `${id},${id}` }).productIds,
    ).toEqual([id, id]);
    expect(firstError(inventoryListQuerySchema, { productIds: "" })).toBe(
      "Invalid id.",
    );
    expect(
      firstError(inventoryListQuerySchema, {
        productIds: Array(101).fill(id).join(","),
      }),
    ).toBe("Ask for at most 100 products at a time.");
  });

  it("normalizes PokeWallet search params with the legacy messages", () => {
    expect(
      pokewalletSearchQuerySchema.parse({ q: "  Meowth  ex ", lang: "EN" }),
    ).toEqual({ q: "Meowth ex", page: 1, lang: "" });
    expect(
      pokewalletSearchQuerySchema.parse({
        q: "148/165",
        page: "2",
        lang: "de",
      }),
    ).toEqual({ q: "148/165", page: 2, lang: "de" });
    expect(firstError(pokewalletSearchQuerySchema, { q: "  " })).toBe(
      "Enter something to search for.",
    );
    expect(firstError(pokewalletSearchQuerySchema, {})).toBe(
      "Enter something to search for.",
    );
    expect(
      firstError(pokewalletSearchQuerySchema, { q: "a".repeat(201) }),
    ).toBe("Search text is too long.");
    expect(
      firstError(pokewalletSearchQuerySchema, { q: "abc", lang: "xx" }),
    ).toBe("Unsupported language.");
    expect(
      firstError(pokewalletSearchQuerySchema, { q: "abc", page: "1001" }),
    ).toBe("Invalid page number.");
  });

  it("maps export file names to kinds", () => {
    expect(exportParamsSchema.parse({ kind: "inventory.csv" })).toEqual({
      kind: "inventory",
    });
    expect(firstError(exportParamsSchema, { kind: "users.csv" })).toBe(
      "Unknown export.",
    );
    expect(firstError(exportParamsSchema, { kind: "inventory" })).toBe(
      "Unknown export.",
    );
  });
});

describe("other request schemas", () => {
  it("keeps PATCH fields absent unless sent", () => {
    expect(updateProductRequestSchema.parse({})).toEqual({});
    expect(
      updateProductRequestSchema.parse({
        marketPrice: null,
        category: " ",
        lowStockThreshold: 3,
      }),
    ).toEqual({
      marketPrice: null,
      category: null,
      lowStockThreshold: 3,
    });
    expect(
      firstError(updateProductRequestSchema, { lowStockThreshold: -1 }),
    ).toBe("Low stock threshold must be a whole number of 0 or more.");
  });

  it("validates invited user fields and the API key", () => {
    expect(
      createUserRequestSchema.parse({
        email: " Admin@Example.com ",
        displayName: " Admin ",
      }),
    ).toEqual({
      email: "admin@example.com",
      displayName: "Admin",
      role: "viewer",
    });
    expect(
      firstError(createUserRequestSchema, {
        email: "nope",
        displayName: "Admin",
      }),
    ).toBe("Enter a valid email address.");
    expect(
      firstError(createUserRequestSchema, {
        email: "admin@example.com",
        displayName: "Admin",
        password: "obsolete",
      }),
    ).toBeNull();
    expect(firstError(putPokewalletKeyRequestSchema, { apiKey: "   " })).toBe(
      "No key entered. The API key was not changed.",
    );
    expect(
      putPokewalletKeyRequestSchema.parse({ apiKey: " pk_live_abc " }),
    ).toEqual({ apiKey: "pk_live_abc" });
  });
});
