import { readFileSync } from "node:fs";
import {
  type ApiError,
  type CreateTransactionResponse,
  counterpartySchema,
  createTransactionResponseSchema,
  inventoryListResponseSchema,
  negativeStockMessage,
  transactionListResponseSchema,
  transactionSchema,
} from "@hobbystall/shared";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  auditLog,
  counterparties,
  products,
  transactions,
} from "../../src/db/schema";
import { createTransaction } from "../../src/services/transactions";
import {
  createTestApp,
  dataOf,
  envelopeOf,
  errorOf,
  type Session,
  type TestApp,
} from "../helpers";

let t: TestApp;
let editor: Session;
let admin: Session;
beforeAll(async () => {
  t = await createTestApp();
});
beforeEach(async () => {
  await t.reset();
  editor = await t.loginAs("editor");
  admin = await t.loginAs("admin");
});
afterAll(async () => {
  await t.close();
});

const buyBody = (overrides: Record<string, unknown> = {}) => ({
  type: "BUY",
  date: "2026-11-07",
  product: { name: "Meowth ex 062/088", variant: "Holofoil", category: "SV2a" },
  quantity: 2,
  unitPrice: 10,
  counterpartyName: "Card Shop",
  ...overrides,
});

const created = createTransactionResponseSchema;

async function post(
  path: string,
  body: unknown,
  as: Session = editor,
): Promise<Response> {
  return t.request("POST", path, { as, body });
}

async function createTx(body: unknown): Promise<CreateTransactionResponse> {
  const res = await post("/api/transactions", body);
  expect(res.status).toBe(201);
  return dataOf(res, created);
}

async function expectError(
  res: Response,
  status: number,
  message?: string,
): Promise<ApiError["error"]> {
  expect(res.status).toBe(status);
  const { error } = await errorOf(res);
  if (message !== undefined) expect(error.message).toBe(message);
  return error;
}

describe("POST /transactions", () => {
  it("creates a buy, finds-or-creates product and supplier, and audits", async () => {
    const { transaction, stockAfter, warnings } = await createTx(buyBody());
    expect(transaction).toMatchObject({
      type: "buy",
      occurredOn: "2026-11-07",
      quantity: 2,
      unitPrice: 10,
      total: 20,
      product: {
        displayName: "Meowth ex 062/088 (Holofoil)",
        category: "SV2a",
        variant: "Holofoil",
      },
      counterparty: { kind: "supplier", name: "Card Shop" },
      createdBy: { id: editor.user.id },
    });
    expect(stockAfter).toBe(2);
    expect(warnings).toBeUndefined();

    const again = await createTx(
      buyBody({
        product: { name: "  meowth EX   062/088 ", variant: "Holofoil" },
        counterpartyName: "card shop",
      }),
    );
    expect(again.transaction.product.id).toBe(transaction.product.id);
    expect(again.transaction.counterparty?.id).toBe(
      transaction.counterparty?.id,
    );
    expect(again.stockAfter).toBe(4);
    expect(await t.db.select().from(products)).toHaveLength(1);
    expect(await t.db.select().from(counterparties)).toHaveLength(1);

    const audits = await t.db
      .select()
      .from(auditLog)
      .where(eq(auditLog.action, "transaction.create"));
    expect(audits).toHaveLength(2);
    expect(audits[0]?.userId).toBe(editor.user.id);
  });

  it("defaults the date to today and rounds the total to cents", async () => {
    const { transaction } = await createTx(
      buyBody({ date: undefined, quantity: 3, unitPrice: "1.005" }),
    );
    expect(transaction.occurredOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(transaction.unitPrice).toBe(1.01);
    expect(transaction.total).toBe(3.03);
  });

  it("keeps legacy validation messages", async () => {
    const cases: [Record<string, unknown>, string][] = [
      [buyBody({ quantity: 0 }), "Quantity must be more than 0."],
      [buyBody({ quantity: 1.5 }), "Quantity must be a whole number."],
      [buyBody({ unitPrice: -1 }), "Price must be a number of 0 or more."],
      [buyBody({ unitPrice: 2e9 }), "Price must be 1000000000 or less."],
      [buyBody({ type: "GIFT" }), "Transaction type must be BUY or SELL."],
      [
        buyBody({ product: { name: "X", variant: "Shiny" } }),
        "Unknown variant.",
      ],
      [buyBody({ product: { name: "  " } }), "Product name is required."],
      [buyBody({ date: "2026-02-30" }), "Date must be a date (YYYY-MM-DD)."],
    ];
    for (const [body, message] of cases) {
      const error = await expectError(
        await post("/api/transactions", body),
        400,
        message,
      );
      expect(error.code).toBe("VALIDATION_ERROR");
    }
    expect(await t.db.select().from(transactions)).toHaveLength(0);
  });

  it("warns on negative stock but still records the sell (D4); sells never set the category", async () => {
    const res = await createTx({
      type: "SELL",
      product: { name: "Booster Pack", category: "Ignored" },
      quantity: 2,
      unitPrice: 5,
      counterpartyName: "Alice",
    });
    expect(res.stockAfter).toBe(-2);
    expect(res.warnings).toEqual([
      {
        code: "NEGATIVE_STOCK",
        message: negativeStockMessage(0),
        productId: res.transaction.product.id,
        stockAfter: -2,
      },
    ]);
    expect(res.transaction.product.category).toBeNull();
    expect(res.transaction.counterparty).toMatchObject({
      kind: "customer",
      name: "Alice",
    });
  });

  it("rejects a counterparty of the wrong kind and unknown product ids", async () => {
    const customer = await dataOf(
      await post("/api/counterparties", { kind: "customer", name: "Bob" }),
      counterpartySchema,
    );
    const error = await expectError(
      await post("/api/transactions", buyBody({ counterpartyId: customer.id })),
      400,
    );
    expect(error.fields).toEqual({ counterpartyId: "Invalid counterparty." });
    await expectError(
      await post(
        "/api/transactions",
        buyBody({ product: { id: "6f1d2c3b-4a5e-4f60-8a71-b2c3d4e5f699" } }),
      ),
      404,
    );
  });

  it("rolls back the row and its audit together when the write fails", async () => {
    await expect(
      t.db.transaction(async (tx) => {
        await createTransaction(
          tx,
          {
            type: "BUY",
            date: "2026-11-07",
            product: {
              name: "Rollback",
              variant: "Normal",
              category: null,
              kind: "card",
              setName: null,
              cardNumber: null,
              rarity: null,
              pokewalletCardId: null,
              marketPrice: null,
            },
            quantity: 1,
            unitPrice: 1,
            marketPrice: null,
            counterpartyId: null,
            counterpartyName: "",
            note: "",
          },
          { userId: editor.user.id, ip: null, requestId: "r1" },
          { today: "2026-11-07" },
        );
        throw new Error("boom");
      }),
    ).rejects.toThrow("boom");
    expect(await t.db.select().from(transactions)).toHaveLength(0);
    expect(await t.db.select().from(auditLog)).toHaveLength(0);
    expect(await t.db.select().from(products)).toHaveLength(0);
  });

  it("supports maximum allowed quantity and unitPrice without numeric overflow in total", async () => {
    const res = await post(
      "/api/transactions",
      buyBody({
        quantity: 1_000_000_000,
        unitPrice: 1_000_000_000,
      }),
    );
    const created = await dataOf(res, createTransactionResponseSchema);
    expect(created.transaction).toMatchObject({
      quantity: 1_000_000_000,
      unitPrice: 1_000_000_000,
      total: 1e18,
    });
  });
});

describe("void, unvoid, amend", () => {
  it("voids (editor), refuses double void, and unvoids (admin)", async () => {
    const id = (await createTx(buyBody())).transaction.id;
    const voided = await dataOf(
      await post("/api/transactions/" + id + "/void", { reason: "mistake" }),
      transactionSchema,
    );
    expect(voided).toMatchObject({
      voidReason: "mistake",
      voidedBy: { id: editor.user.id },
    });
    await expectError(await post("/api/transactions/" + id + "/void", {}), 409);

    expect(
      await dataOf(
        await t.request("GET", "/api/inventory", { as: editor }),
        inventoryListResponseSchema,
      ),
    ).toEqual([]);

    await expectError(
      await post("/api/transactions/" + id + "/unvoid", {}),
      403,
    );
    const unvoided = await dataOf(
      await post("/api/transactions/" + id + "/unvoid", {}, admin),
      transactionSchema,
    );
    expect(unvoided.voidedAt).toBeNull();
    const actions = (await t.db.select().from(auditLog)).map((a) => a.action);
    expect(actions).toEqual(
      expect.arrayContaining(["transaction.void", "transaction.unvoid"]),
    );
  });

  it("preserves original creation time and attribution across repeated corrections while auditing the actor", async () => {
    const { transaction: original } = await createTx(buyBody());
    const createdAt = "2026-10-01T12:34:56.000Z";
    await t.db
      .update(transactions)
      .set({ createdAt: new Date(createdAt) })
      .where(eq(transactions.id, original.id));
    let previousId = original.id;
    for (const quantity of [3, 4]) {
      const response = await post(
        "/api/transactions/" + previousId + "/amend",
        buyBody({ quantity }),
        admin,
      );
      expect(response.status).toBe(201);
      const { transaction } = await dataOf(response, created);
      expect(transaction).toMatchObject({
        createdAt,
        createdBy: { id: editor.user.id },
        replacesId: previousId,
        quantity,
      });
      const [audit] = await t.db
        .select()
        .from(auditLog)
        .where(eq(auditLog.entityId, transaction.id));
      expect(audit).toMatchObject({
        action: "transaction.amend",
        userId: admin.user.id,
      });
      previousId = transaction.id;
    }
    const listed = await dataOf(
      await t.request("GET", "/api/transactions", { as: editor }),
      transactionListResponseSchema,
    );
    expect(listed).toHaveLength(1);
    expect(listed[0]).toMatchObject({
      id: previousId,
      createdAt,
      createdBy: { id: editor.user.id },
    });
  });

  it("recalculates the total when an edit changes the quantity or the price", async () => {
    const { transaction: original } = await createTx(
      buyBody({ quantity: 1, unitPrice: 57 }),
    );
    expect(original.total).toBe(57);
    const byQuantity = await dataOf(
      await post(
        "/api/transactions/" + original.id + "/amend",
        buyBody({ quantity: 3, unitPrice: 57 }),
      ),
      created,
    );
    expect(byQuantity.transaction).toMatchObject({
      quantity: 3,
      unitPrice: 57,
      total: 171,
    });
    const byPrice = await dataOf(
      await post(
        "/api/transactions/" + byQuantity.transaction.id + "/amend",
        buyBody({ quantity: 3, unitPrice: 20 }),
      ),
      created,
    );
    expect(byPrice.transaction).toMatchObject({
      quantity: 3,
      unitPrice: 20,
      total: 60,
    });
  });

  it("keeps unattributed rows unattributed when an admin corrects them", async () => {
    const { transaction } = await createTx(buyBody());
    await t.db
      .update(transactions)
      .set({ createdBy: null })
      .where(eq(transactions.id, transaction.id));
    const corrected = await dataOf(
      await post(
        "/api/transactions/" + transaction.id + "/amend",
        buyBody(),
        admin,
      ),
      created,
    );
    expect(corrected.transaction.createdBy).toBeNull();
    const [audit] = await t.db
      .select()
      .from(auditLog)
      .where(eq(auditLog.entityId, corrected.transaction.id));
    expect(audit?.userId).toBe(admin.user.id);
  });

  it("repairs legacy correction-chain timestamps without changing attribution or audit evidence", async () => {
    const { transaction: original } = await createTx(buyBody());
    const createdAt = "2026-10-01T12:34:56.000Z";
    await t.db
      .update(transactions)
      .set({ createdAt: new Date(createdAt) })
      .where(eq(transactions.id, original.id));
    let previousId = original.id;
    for (const quantity of [3, 4]) {
      const { transaction } = await dataOf(
        await post(
          "/api/transactions/" + previousId + "/amend",
          buyBody({ quantity }),
          admin,
        ),
        created,
      );
      await t.db
        .update(transactions)
        .set({
          createdAt: new Date("2026-11-10T12:00:00Z"),
          createdBy: admin.user.id,
        })
        .where(eq(transactions.id, transaction.id));
      previousId = transaction.id;
    }
    const auditBefore = await t.db.select().from(auditLog);
    const migration = readFileSync(
      new URL(
        "../../drizzle/0007_preserve_original_creation_time.sql",
        import.meta.url,
      ),
      "utf8",
    );
    await t.db.execute(sql.raw(migration));
    await t.db.execute(sql.raw(migration));
    const rows = await t.db.select().from(transactions);
    expect(rows).toHaveLength(3);
    for (const row of rows) {
      expect(row.createdAt.toISOString()).toBe(createdAt);
      expect(row.createdBy).toBe(
        row.id === original.id ? editor.user.id : admin.user.id,
      );
    }
    expect(await t.db.select().from(auditLog)).toEqual(auditBefore);
    const page = await envelopeOf(
      await t.request("GET", "/api/transactions?sort=createdAt:asc", {
        as: editor,
      }),
      transactionListResponseSchema,
    );
    expect(page.data[0]).toMatchObject({
      id: previousId,
      createdAt,
      createdBy: { id: admin.user.id },
    });
  });

  it('amend voids the original with reason "amended" and links the replacement', async () => {
    const id = (await createTx(buyBody())).transaction.id;
    const res = await post(
      "/api/transactions/" + id + "/amend",
      buyBody({ quantity: 3 }),
    );
    expect(res.status).toBe(201);
    const amended = await dataOf(res, created);
    expect(amended.transaction).toMatchObject({ replacesId: id, quantity: 3 });
    expect(amended.stockAfter).toBe(3);

    const original = await dataOf(
      await t.request("GET", "/api/transactions/" + id, { as: editor }),
      transactionSchema,
    );
    expect(original.voidReason).toBe("amended");
    await expectError(
      await post("/api/transactions/" + id + "/amend", buyBody()),
      409,
    );
    await expectError(
      await post("/api/transactions/" + id + "/unvoid", {}, admin),
      409,
    );
  });
});

describe("GET /transactions", () => {
  const list = (query: string) =>
    t.request("GET", "/api/transactions" + query, { as: editor });

  it("defaults to newest added even when transaction dates run in the opposite order", async () => {
    const older = await createTx(buyBody({ date: "2026-11-10" }));
    const newer = await createTx(buyBody({ date: "2026-11-01" }));
    await t.db
      .update(transactions)
      .set({ createdAt: new Date("2026-11-01T10:00:00Z") })
      .where(eq(transactions.id, older.transaction.id));
    await t.db
      .update(transactions)
      .set({ createdAt: new Date("2026-11-02T10:00:00Z") })
      .where(eq(transactions.id, newer.transaction.id));

    const page = await envelopeOf(
      await list("?pageSize=1"),
      transactionListResponseSchema,
    );
    expect(page.data.map((row) => row.id)).toEqual([newer.transaction.id]);
    const nextPage = await envelopeOf(
      await list("?page=2&pageSize=1"),
      transactionListResponseSchema,
    );
    expect(nextPage.data.map((row) => row.id)).toEqual([older.transaction.id]);
  });

  it("keeps equal creation timestamps stable across pages and supports explicit Added on sorting", async () => {
    const ids = [];
    for (let i = 0; i < 3; i++) {
      const result = await createTx(buyBody());
      ids.push(result.transaction.id);
      await t.db
        .update(transactions)
        .set({ createdAt: new Date("2026-11-01T10:00:00Z") })
        .where(eq(transactions.id, result.transaction.id));
    }
    ids.sort();
    for (const sort of ["", "&sort=createdAt:desc", "&sort=createdAt:asc"]) {
      const actual = [];
      for (let page = 1; page <= 3; page++) {
        const rows = await dataOf(
          await list(`?pageSize=1&page=${page}${sort}`),
          transactionListResponseSchema,
        );
        actual.push(...rows.map((row) => row.id));
      }
      expect(actual).toEqual(ids);
    }

    await t.db
      .update(transactions)
      .set({ createdAt: new Date("2026-11-02T10:00:00Z") })
      .where(eq(transactions.id, ids[0]!));
    expect(
      (
        await dataOf(
          await list("?sort=createdAt:desc"),
          transactionListResponseSchema,
        )
      ).map((row) => row.id),
    ).toEqual(ids);
    expect(
      (
        await dataOf(
          await list("?sort=createdAt:asc"),
          transactionListResponseSchema,
        )
      ).map((row) => row.id),
    ).toEqual([...ids.slice(1), ids[0]]);
  });

  it("filters, sorts, pages and reports totals", async () => {
    await createTx(buyBody({ date: "2026-11-01" }));
    await createTx(
      buyBody({
        date: "2026-11-03",
        product: { name: "Pikachu", category: "Base" },
        quantity: 1,
        unitPrice: 4,
      }),
    );
    const sold = await createTx({
      type: "SELL",
      date: "2026-11-05",
      product: { name: "Pikachu" },
      quantity: 1,
      unitPrice: 9,
    });
    await post("/api/transactions/" + sold.transaction.id + "/void", {});

    const all = await envelopeOf(
      await list("?pageSize=2"),
      transactionListResponseSchema,
    );
    expect(all.meta).toMatchObject({
      page: 1,
      pageSize: 2,
      total: 2,
      totals: { buyQuantity: 3, buyTotal: 24, sellQuantity: 0, sellTotal: 0 },
    });
    expect(all.data.map((r) => r.occurredOn)).toEqual([
      "2026-11-03",
      "2026-11-01",
    ]);

    expect(
      await dataOf(
        await list("?includeVoided=true&type=sell"),
        transactionListResponseSchema,
      ),
    ).toHaveLength(1);
    expect(
      await dataOf(
        await list("?q=pika&sort=total:asc"),
        transactionListResponseSchema,
      ),
    ).toHaveLength(1);
    expect(
      await dataOf(
        await list("?from=2026-11-02&to=2026-11-30"),
        transactionListResponseSchema,
      ),
    ).toHaveLength(1);
    expect(
      await dataOf(await list("?q=%25"), transactionListResponseSchema),
    ).toHaveLength(0);

    await expectError(await list("?sort=nope:asc"), 400);
    await expectError(await list("?pageSize=500"), 400);
  });
});
