import {
  createTransactionResponseSchema,
  productMergePreviewSchema,
  productSchema,
} from "@hobbystall/shared";
import { and, count, eq, isNull, type SQL } from "drizzle-orm";
import type { PgTable } from "drizzle-orm/pg-core";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  auditLog,
  counterparties,
  products,
  transactions,
  users,
} from "../../src/db/schema";
import { stockOf } from "../../src/services/transactions";
import {
  createTestApp,
  dataOf,
  type RequestOptions,
  type Session,
  type TestApp,
} from "../helpers";
import { importCsv, uploadCsv } from "./import-helpers";

const TIMES = 8;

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

/** Sends the same request TIMES times at once and returns the sorted statuses. */
async function race(
  method: string,
  path: string,
  options: RequestOptions,
): Promise<number[]> {
  const responses = await Promise.all(
    Array.from({ length: TIMES }, () => t.request(method, path, options)),
  );
  return responses.map((r) => r.status).sort();
}

const winnerThen = (first: number, rest: number) => [
  first,
  ...Array<number>(TIMES - 1).fill(rest),
];

async function rowCount(table: PgTable, where?: SQL): Promise<number> {
  const [row] = await t.db.select({ n: count() }).from(table).where(where);
  return row?.n ?? 0;
}

const body = (overrides: Record<string, unknown> = {}) => ({
  type: "BUY",
  product: { name: "Race Fox" },
  quantity: 1,
  unitPrice: 2,
  ...overrides,
});

async function buy(name: string) {
  const res = await t.request("POST", "/api/transactions", {
    as: editor,
    body: body({ product: { name } }),
  });
  return (await dataOf(res, createTransactionResponseSchema)).transaction;
}

describe("requests that touch the same rows at once", () => {
  it("creates one product and one supplier for buys of a new name", async () => {
    const statuses = await race("POST", "/api/transactions", {
      as: editor,
      body: body({ counterpartyName: "Race Shop" }),
    });
    expect(statuses).toEqual(Array(TIMES).fill(201));
    expect(await rowCount(products)).toBe(1);
    expect(await rowCount(counterparties)).toBe(1);
    const [product] = await t.db.select().from(products);
    expect(await stockOf(t.db, product?.id ?? "")).toBe(TIMES);
  });

  it("creates a catalog name once and answers 409 to the others", async () => {
    expect(
      await race("POST", "/api/products", {
        as: editor,
        body: { name: "Race Fox" },
      }),
    ).toEqual(winnerThen(201, 409));
    expect(await rowCount(products)).toBe(1);
  });

  it("invites an email once", async () => {
    expect(
      await race("POST", "/api/users", {
        as: admin,
        body: { email: "race@example.com", displayName: "Race" },
      }),
    ).toEqual(winnerThen(201, 409));
  });

  it("voids and restores a row once, with one audit entry each", async () => {
    const { id } = await buy("Race Fox");
    for (const [action, as] of [
      ["void", editor],
      ["unvoid", admin],
    ] as const) {
      expect(
        await race("POST", `/api/transactions/${id}/${action}`, {
          as,
          body: {},
        }),
      ).toEqual(winnerThen(200, 409));
      expect(
        await rowCount(
          auditLog,
          and(
            eq(auditLog.entityId, id),
            eq(auditLog.action, `transaction.${action}`),
          ),
        ),
      ).toBe(1);
    }
  });

  it("keeps one replacement when a row is edited several times at once", async () => {
    const { id, product } = await buy("Race Fox");
    expect(
      await race("POST", `/api/transactions/${id}/amend`, {
        as: editor,
        body: body({ product: { id: product.id }, quantity: 3 }),
      }),
    ).toEqual(winnerThen(201, 409));
    expect(await rowCount(transactions, eq(transactions.replacesId, id))).toBe(
      1,
    );
    expect(await stockOf(t.db, product.id)).toBe(3);
  });

  it("applies either a void or an edit of the same row, never both", async () => {
    const { id, product } = await buy("Race Fox");
    const [voided, amended] = await Promise.all([
      t.request("POST", `/api/transactions/${id}/void`, {
        as: editor,
        body: {},
      }),
      t.request("POST", `/api/transactions/${id}/amend`, {
        as: editor,
        body: body({ product: { id: product.id }, quantity: 3 }),
      }),
    ]);
    expect([200, 409]).toContain(voided.status);
    expect(amended.status).toBe(voided.status === 200 ? 409 : 201);
    expect(await stockOf(t.db, product.id)).toBe(voided.status === 200 ? 0 : 3);
  });

  it("merges two products in only one direction", async () => {
    const a = (await buy("Race A")).product.id;
    const b = (await buy("Race B")).product.id;
    const requests = await Promise.all(
      [
        [a, b],
        [b, a],
      ].map(async ([sourceProductId, targetProductId]) => {
        const pair = { sourceProductId, targetProductId };
        const preview = await dataOf(
          await t.request("POST", "/api/products/merge/preview", {
            as: admin,
            body: pair,
          }),
          productMergePreviewSchema,
        );
        return { ...pair, impactHash: preview.impactHash };
      }),
    );
    const statuses = await Promise.all(
      requests.map(
        async (merge) =>
          (
            await t.request("POST", "/api/products/merge", {
              as: admin,
              body: merge,
            })
          ).status,
      ),
    );
    expect(statuses.filter((s) => s === 200)).toHaveLength(1);
    expect(await rowCount(products, isNull(products.mergedIntoId))).toBe(1);
    expect((await stockOf(t.db, a)) + (await stockOf(t.db, b))).toBe(2);
  });

  it("commits and undoes an import once", async () => {
    const csv = `Date,Where,Product name,Qty,Price/Item\n${Array.from(
      { length: 30 },
      (_, i) => `11/7/2026,,Race ${i},1,2`,
    ).join("\n")}`;
    const upload = await uploadCsv(t, editor, "buy", csv);
    const { data } = (await upload.json()) as { data: { id: string } };
    expect(
      await race("POST", `/api/imports/${data.id}/commit`, {
        as: editor,
        body: {},
      }),
    ).toEqual(winnerThen(200, 409));
    expect(await rowCount(transactions)).toBe(30);
    expect(
      await race("POST", `/api/imports/${data.id}/revert`, { as: admin }),
    ).toEqual(winnerThen(200, 409));
    expect(await rowCount(transactions)).toBe(0);
    expect(await rowCount(products, isNull(products.archivedAt))).toBe(0);
  });

  it("commits two imports that list the same new products in opposite order", async () => {
    const names = Array.from({ length: 200 }, (_, i) => `Race ${i}`);
    const file = (list: string[]) =>
      `Date,Where,Product name,Qty,Price/Item\n${list
        .map((name) => `11/7/2026,,${name},1,2`)
        .join("\n")}`;
    const ids = await Promise.all(
      [names, [...names].reverse()].map(async (list) => {
        const res = await uploadCsv(t, editor, "buy", file(list));
        return ((await res.json()) as { data: { id: string } }).data.id;
      }),
    );
    const statuses = await Promise.all(
      ids.map(
        async (id) =>
          (
            await t.request("POST", `/api/imports/${id}/commit`, {
              as: editor,
              body: {},
            })
          ).status,
      ),
    );
    // Postgres may roll one back to break a deadlock; the user then gets 409, never 500.
    expect(statuses).toContain(200);
    for (const status of statuses) expect([200, 409]).toContain(status);
    expect(await rowCount(products)).toBe(200);
  });

  it("keeps an admin when two admins demote each other", async () => {
    const other = await t.loginAs("admin");
    const statuses = await Promise.all(
      [
        [admin, other],
        [other, admin],
      ].map(
        async ([as, target]) =>
          (
            await t.request("PATCH", `/api/users/${target?.user.id}`, {
              as,
              body: { role: "viewer" },
            })
          ).status,
      ),
    );
    expect(statuses).not.toContain(500);
    expect(await rowCount(users, eq(users.role, "admin"))).toBeGreaterThan(0);
  });

  it("finds the imported product when a buy by name races another import", async () => {
    await importCsv(
      t,
      editor,
      "product_list",
      "Set,Card Name,Number\nRace Set,Race Fox,001",
    );
    const statuses = await race("POST", "/api/transactions", {
      as: editor,
      body: body({ product: { name: "race  fox 001" } }),
    });
    expect(statuses).toEqual(Array(TIMES).fill(201));
    const res = await t.request("GET", "/api/products", { as: editor });
    expect(await dataOf(res, productSchema.array())).toHaveLength(1);
  });
});
