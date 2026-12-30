import { randomUUID } from "node:crypto";
import {
  createTransactionResponseSchema,
  entryPaySummaryListSchema,
  productListResponseSchema,
  productSchema,
  transactionListResponseSchema,
  transactionSchema,
} from "@hobbystall/shared";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { auditLog, entryPayments, users } from "../../src/db/schema";
import {
  createTestApp,
  dataOf,
  envelopeOf,
  type Session,
  type TestApp,
} from "../helpers";

let t: TestApp;
let admin: Session;
let editor: Session;
let viewer: Session;
beforeAll(async () => {
  t = await createTestApp();
});
beforeEach(async () => {
  await t.reset();
  admin = await t.loginAs("admin");
  editor = await t.loginAs("editor");
  viewer = await t.loginAs("viewer");
});
afterAll(async () => {
  await t.close();
});

const call = (
  method: string,
  path: string,
  body?: unknown,
  as: Session = editor,
) => t.request(method, path, { body, as });
const txBody = (name = "Card") => ({
  type: "BUY",
  product: { name },
  quantity: 1,
  unitPrice: 10,
});
const makeTx = async (name?: string) =>
  (
    await dataOf(
      await call("POST", "/api/transactions", txBody(name)),
      createTransactionResponseSchema,
    )
  ).transaction;
const makeProduct = async (name: string) =>
  dataOf(await call("POST", "/api/products", { name }), productSchema);
const flag = (
  resource: "products" | "transactions",
  id: string,
  needsAttention = true,
  as = editor,
) => call("PATCH", `/api/${resource}/${id}/attention`, { needsAttention }, as);

describe("attention", () => {
  it("permits editors to flag, admins to solve, validates input, and audits both resources", async () => {
    const transaction = await makeTx();
    const product = await makeProduct("Catalog");
    for (const [resource, id] of [
      ["transactions", transaction.id],
      ["products", product.id],
    ] as const) {
      const path = `/api/${resource}/${id}/attention`;
      expect(
        (await t.request("PATCH", path, { body: { needsAttention: true } }))
          .status,
      ).toBe(401);
      expect((await flag(resource, id, true, viewer)).status).toBe(403);
      expect(
        (await call("PATCH", path, { needsAttention: "true" })).status,
      ).toBe(400);
      expect((await call("PATCH", path, {})).status).toBe(400);
      expect((await flag(resource, randomUUID())).status).toBe(404);
      const schema =
        resource === "transactions" ? transactionSchema : productSchema;
      expect(await dataOf(await flag(resource, id), schema)).toMatchObject({
        needsAttention: true,
      });
      expect((await flag(resource, id, false)).status).toBe(403);
      expect(
        await dataOf(await flag(resource, id, false, admin), schema),
      ).toMatchObject({ needsAttention: false });
      const audits = await t.db
        .select()
        .from(auditLog)
        .where(eq(auditLog.entityId, id));
      const entity = resource === "transactions" ? "transaction" : "product";
      expect(audits).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            action: entity + ".flag",
            userId: editor.user.id,
            before: expect.objectContaining({ needsAttention: false }),
            after: expect.objectContaining({ needsAttention: true }),
          }),
          expect.objectContaining({
            action: entity + ".solve",
            userId: admin.user.id,
            before: expect.objectContaining({ needsAttention: true }),
            after: expect.objectContaining({ needsAttention: false }),
          }),
        ]),
      );
    }
  });

  it("preserves transaction attention across corrections and counts global unresolved active rows", async () => {
    let current = await makeTx("Correction");
    const originalId = current.id;
    await flag("transactions", current.id);
    for (let quantity = 2; quantity <= 3; quantity++) {
      current = (
        await dataOf(
          await call(
            "POST",
            `/api/transactions/${current.id}/amend`,
            { ...txBody("Correction"), quantity },
            admin,
          ),
          createTransactionResponseSchema,
        )
      ).transaction;
      expect(current.needsAttention).toBe(true);
    }
    expect((await flag("transactions", originalId)).status).toBe(409);
    expect((await flag("transactions", originalId, false, admin)).status).toBe(
      409,
    );
    const second = await makeTx("Second");
    await flag("transactions", second.id);
    const voided = await makeTx("Voided");
    await flag("transactions", voided.id);
    await call("POST", `/api/transactions/${voided.id}/void`, {});
    await makeTx("Clear");
    const list = (query: string, as = admin) =>
      call("GET", "/api/transactions" + query, undefined, as);
    const filtered = await envelopeOf(
      await list("?needsAttention=true&pageSize=1"),
      transactionListResponseSchema,
    );
    expect(filtered.data).toHaveLength(1);
    expect(filtered.data[0]?.needsAttention).toBe(true);
    expect(filtered.meta).toMatchObject({ total: 2, unresolvedCount: 2 });
    const empty = await envelopeOf(
      await list("?q=missing&page=9&pageSize=1"),
      transactionListResponseSchema,
    );
    expect(empty.data).toEqual([]);
    expect(empty.meta).toMatchObject({ total: 0, unresolvedCount: 2 });
    const all = await envelopeOf(
      await list("?needsAttention=false"),
      transactionListResponseSchema,
    );
    expect(all.meta).toMatchObject({ total: 3, unresolvedCount: 2 });
    const nonAdmin = await envelopeOf(
      await list("", editor),
      transactionListResponseSchema,
    );
    expect(nonAdmin.meta?.unresolvedCount).toBeUndefined();
    await flag("transactions", current.id, false, admin);
    expect(
      (await envelopeOf(await list(""), transactionListResponseSchema)).meta
        ?.unresolvedCount,
    ).toBe(1);
  });

  it("filters catalog attention before pagination, excludes archived flags from global counts, and preserves flags on edits", async () => {
    const first = await makeProduct("First");
    const second = await makeProduct("Second");
    const archived = await makeProduct("Archived");
    await makeProduct("Clear");
    for (const product of [first, second, archived])
      await flag("products", product.id);
    const updated = await dataOf(
      await call("PATCH", `/api/products/${first.id}`, {
        category: "Edited",
        needsAttention: false,
      }),
      productSchema,
    );
    expect(updated.needsAttention).toBe(true);
    await call("PATCH", `/api/products/${archived.id}`, { archived: true });
    const list = (query: string, as = admin) =>
      call("GET", "/api/products" + query, undefined, as);
    const filtered = await envelopeOf(
      await list("?needsAttention=true&pageSize=1&page=2"),
      productListResponseSchema,
    );
    expect(filtered.data.map((p) => p.id)).toEqual([second.id]);
    expect(filtered.meta).toMatchObject({ total: 2, unresolvedCount: 2 });
    const empty = await envelopeOf(
      await list("?q=missing&includeArchived=true&pageSize=1&page=3"),
      productListResponseSchema,
    );
    expect(empty.data).toEqual([]);
    expect(empty.meta).toMatchObject({ total: 0, unresolvedCount: 2 });
    expect(
      (await envelopeOf(await list("", viewer), productListResponseSchema)).meta
        ?.unresolvedCount,
    ).toBeUndefined();
    await flag("products", first.id, false, admin);
    expect(
      (await envelopeOf(await list(""), productListResponseSchema)).meta
        ?.unresolvedCount,
    ).toBe(1);
  });
});

describe("transaction assignment", () => {
  it("requires admin, transfers entry credit, preserves payments and correction provenance, and audits the actor", async () => {
    const original = await makeTx();
    const path = `/api/transactions/${original.id}/assignment`;
    for (const as of [editor, viewer])
      expect(
        (await call("PATCH", path, { userId: admin.user.id }, as)).status,
      ).toBe(403);
    await t.db
      .update(users)
      .set({ entryPayRate: 100 })
      .where(eq(users.id, editor.user.id));
    await t.db
      .update(users)
      .set({ entryPayRate: 200 })
      .where(eq(users.id, admin.user.id));
    await t.db.insert(entryPayments).values({
      userId: editor.user.id,
      paidOn: "2026-11-15",
      amount: 50,
      createdBy: admin.user.id,
    });
    const paymentsBefore = await t.db.select().from(entryPayments);
    const summary = async () =>
      dataOf(
        await call("GET", "/api/entry-pay", undefined, admin),
        entryPaySummaryListSchema,
      );
    const before = await summary();
    expect(before.find((s) => s.userId === editor.user.id)).toMatchObject({
      entryCount: 1,
      owed: 100,
      paid: 50,
    });
    const assigned = await dataOf(
      await call("PATCH", path, { userId: admin.user.id }, admin),
      transactionSchema,
    );
    expect(assigned).toMatchObject({
      createdBy: { id: admin.user.id },
      createdAt: original.createdAt,
    });
    const after = await summary();
    expect(after.find((s) => s.userId === editor.user.id)).toMatchObject({
      entryCount: 0,
      owed: 0,
      paid: 50,
    });
    expect(after.find((s) => s.userId === admin.user.id)).toMatchObject({
      entryCount: 1,
      owed: 200,
      paid: 0,
    });
    expect(await t.db.select().from(entryPayments)).toEqual(paymentsBefore);
    const [audit] = await t.db
      .select()
      .from(auditLog)
      .where(
        and(
          eq(auditLog.entityId, original.id),
          eq(auditLog.action, "transaction.assign"),
        ),
      );
    expect(audit).toMatchObject({
      userId: admin.user.id,
      before: { createdBy: { id: editor.user.id } },
      after: { createdBy: { id: admin.user.id } },
    });
    const corrected = (
      await dataOf(
        await call(
          "POST",
          `/api/transactions/${assigned.id}/amend`,
          txBody(),
          editor,
        ),
        createTransactionResponseSchema,
      )
    ).transaction;
    expect(corrected).toMatchObject({
      createdBy: { id: admin.user.id },
      createdAt: original.createdAt,
    });
    expect(
      (await summary()).find((s) => s.userId === admin.user.id)?.entryCount,
    ).toBe(1);
  });

  it.each(["assignment", "attention"] as const)(
    "serializes concurrent %s and correction without losing successful changes",
    async (operation) => {
      const original = await makeTx();
      const [mutationResponse, correctionResponse] = await Promise.all([
        operation === "assignment"
          ? call(
              "PATCH",
              `/api/transactions/${original.id}/assignment`,
              { userId: admin.user.id },
              admin,
            )
          : flag("transactions", original.id),
        call("POST", `/api/transactions/${original.id}/amend`, txBody(), admin),
      ]);
      expect(correctionResponse.status).toBe(201);
      expect([200, 409]).toContain(mutationResponse.status);
      const corrected = (
        await dataOf(correctionResponse, createTransactionResponseSchema)
      ).transaction;
      const persisted = await dataOf(
        await call("GET", `/api/transactions/${corrected.id}`),
        transactionSchema,
      );
      expect(persisted).toMatchObject({
        createdAt: original.createdAt,
        replacesId: original.id,
      });
      if (operation === "assignment") {
        expect(persisted.createdBy?.id).toBe(
          mutationResponse.status === 200 ? admin.user.id : editor.user.id,
        );
      } else {
        expect(persisted.needsAttention).toBe(mutationResponse.status === 200);
      }
      const audits = await t.db
        .select()
        .from(auditLog)
        .where(
          and(
            eq(auditLog.entityId, original.id),
            eq(
              auditLog.action,
              operation === "assignment"
                ? "transaction.assign"
                : "transaction.flag",
            ),
          ),
        );
      expect(audits).toHaveLength(mutationResponse.status === 200 ? 1 : 0);
    },
  );

  it("rejects invalid, unknown and disabled assignees and voided rows without assignment audit", async () => {
    const original = await makeTx();
    const path = `/api/transactions/${original.id}/assignment`;
    expect((await call("PATCH", path, {}, admin)).status).toBe(400);
    expect(
      (await call("PATCH", path, { userId: "invalid" }, admin)).status,
    ).toBe(400);
    expect(
      (await call("PATCH", path, { userId: randomUUID() }, admin)).status,
    ).toBe(404);
    await t.db
      .update(users)
      .set({ disabledAt: new Date() })
      .where(eq(users.id, viewer.user.id));
    expect(
      (await call("PATCH", path, { userId: viewer.user.id }, admin)).status,
    ).toBe(400);
    await call("POST", `/api/transactions/${original.id}/void`, {});
    expect(
      (await call("PATCH", path, { userId: admin.user.id }, admin)).status,
    ).toBe(409);
    expect(
      await t.db
        .select()
        .from(auditLog)
        .where(eq(auditLog.action, "transaction.assign")),
    ).toEqual([]);
  });
});
