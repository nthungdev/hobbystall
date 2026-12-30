import {
  apiErrorSchema,
  commitImportResponseSchema,
  IMPORT_PARSE_ERROR_MESSAGE,
  importDetailResponseSchema,
  importListResponseSchema,
  importPreviewSchema,
  revertImportResponseSchema,
} from "@hobbystall/shared";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  BUY_HEADERS,
  buyRows,
  convRows,
  SELL_HEADERS,
  toCsv,
} from "../../../../packages/shared/test/fixtures/inventory-grid";
import {
  auditLog,
  conversions,
  counterparties,
  products,
  transactions,
} from "../../src/db/schema";
import { createTestApp, type Session, type TestApp } from "../helpers";
import { dataOf, importCsv, uploadCsv } from "./import-helpers";

let t: TestApp;
let editor: Session;
let admin: Session;

beforeAll(async () => {
  t = await createTestApp();
});
afterAll(async () => {
  await t.close();
});
beforeEach(async () => {
  await t.reset();
  editor = await t.loginAs("editor");
  admin = await t.loginAs("admin");
});

async function errorOf(
  res: Response,
): Promise<{ code: string; message: string }> {
  return apiErrorSchema.parse(await res.json()).error;
}

describe("POST /api/imports (preview)", () => {
  it("parses the sheet tab without writing ledger rows and stores the preview", async () => {
    const res = await uploadCsv(t, editor, "buy", toCsv(buyRows()));
    expect(res.status).toBe(201);
    const preview = await dataOf(res, importPreviewSchema);
    expect(preview).toMatchObject({
      kind: "buy",
      filename: "buy.csv",
      rowCount: 8,
      errorCount: 0,
      duplicateCount: 0,
      newProducts: 6,
      newCounterparties: 3,
      duplicateFile: false,
    });
    expect(preview.sample[0]).toMatchObject({
      row: 4,
      values: { product: "Charmander 038", quantity: 2, total: 77.4 },
      duplicate: false,
    });
    expect(await t.db.select().from(transactions)).toHaveLength(0);
    expect(await t.db.select().from(products)).toHaveLength(0);

    const detail = await dataOf(
      await t.request("GET", "/api/imports/" + preview.id, { as: editor }),
      importDetailResponseSchema,
    );
    expect(detail.batch).toMatchObject({
      status: "previewed",
      rowCount: 8,
      createdBy: { id: editor.user.id },
    });
    expect(detail.preview).toEqual(preview);
  });

  it.each(["buy", "sell"] as const)(
    "ignores a stale Total cell in a %s import, warns, and rejects a Total without a price",
    async (kind) => {
      const csv = toCsv([
        kind === "buy" ? BUY_HEADERS : SELL_HEADERS,
        ["9/1/2026", "Shop", "Testmon 001", "", 1, 57, "", "", "$1.00", ""],
        ["9/1/2026", "Shop", "Testmon 002", "", 2, 26, "", "", 104, ""],
        [
          "9/1/2026",
          "Shop",
          "Testmon 003",
          "",
          4,
          "49.625",
          "",
          "",
          "198.50",
          "",
        ],
        ["9/1/2026", "Shop", "Testmon 004", "", 3, 5, "", "", "", ""],
        ["9/1/2026", "Shop", "Testmon 005", "", 1, "", "", "", 20, ""],
      ]);
      const preview = await dataOf(
        await uploadCsv(t, editor, kind, csv),
        importPreviewSchema,
      );
      expect(preview).toMatchObject({
        rowCount: 5,
        errorCount: 1,
        warningCount: 2,
        errors: [
          {
            row: 6,
            message: "Price is blank but Total is set. Enter the unit price.",
          },
        ],
        warnings: [
          {
            row: 2,
            message: "Total in the file is 1.00; using qty × price = 57.00.",
          },
          {
            row: 3,
            message: "Total in the file is 104.00; using qty × price = 52.00.",
          },
        ],
      });
      const commit = await t.request(
        "POST",
        "/api/imports/" + preview.id + "/commit",
        { as: editor, body: { skipErrorRows: true } },
      );
      expect(await dataOf(commit, commitImportResponseSchema)).toMatchObject({
        inserted: 4,
        skipped: 1,
      });
      const rows = await t.db
        .select()
        .from(transactions)
        .orderBy(transactions.sourceRow);
      expect(
        rows.map((r) => [r.sourceRow, r.quantity, r.unitPrice, r.total]),
      ).toEqual([
        [2, 1, 57, 57],
        [3, 2, 26, 52],
        [4, 4, 49.63, 198.5],
        [5, 3, 5, 15],
      ]);
    },
  );

  it("reports row errors (fractional qty, D2)", async () => {
    const csv = toCsv([
      BUY_HEADERS,
      ["11/7/2026", "Shop", "A", "", "1.5", 1, "", "", "", ""],
      ["11/7/2026", "Shop", "B", "", 1, 1, "", "", "", ""],
    ]);
    const preview = await dataOf(
      await uploadCsv(t, editor, "buy", csv),
      importPreviewSchema,
    );
    expect(preview).toMatchObject({
      rowCount: 2,
      errorCount: 1,
      errors: [{ row: 2, message: "Quantity must be a whole number." }],
    });
  });

  it("rejects non-CSV names, missing files, unreadable files and oversize uploads", async () => {
    const txt = await uploadCsv(t, editor, "buy", toCsv(buyRows()), "buy.txt");
    expect(txt.status).toBe(400);
    expect((await errorOf(txt)).message).toMatch(/Only \.csv files/);

    const headers = Object.fromEntries(
      Object.entries(editor.headers).filter(([k]) => k !== "Content-Type"),
    );
    const form = new FormData();
    form.set("kind", "buy");
    const missing = await t.app.request("/api/imports", {
      method: "POST",
      headers,
      body: form,
    });
    expect((await errorOf(missing)).message).toBe(
      "Choose a CSV file to import.",
    );

    const empty = await uploadCsv(t, editor, "buy", "\r\n");
    expect((await errorOf(empty)).message).toBe(IMPORT_PARSE_ERROR_MESSAGE);

    const unterminated = await uploadCsv(
      t,
      editor,
      "buy",
      'Date,"Product name\n',
    );
    expect((await errorOf(unterminated)).message).toBe(
      IMPORT_PARSE_ERROR_MESSAGE,
    );

    const big = await uploadCsv(
      t,
      editor,
      "buy",
      "x".repeat(5 * 1024 * 1024 + 1),
    );
    expect(big.status).toBe(400);
    expect((await errorOf(big)).message).toMatch(/larger than 5 MB/);
  });

  it("rejects an unknown kind", async () => {
    const headers = Object.fromEntries(
      Object.entries(editor.headers).filter(([k]) => k !== "Content-Type"),
    );
    const form = new FormData();
    form.set("kind", "nope");
    form.set("file", new Blob(["a"]), "a.csv");
    const res = await t.app.request("/api/imports", {
      method: "POST",
      headers,
      body: form,
    });
    expect(res.status).toBe(400);
    expect((await errorOf(res)).code).toBe("VALIDATION_ERROR");
  });
});

describe("commit and revert", () => {
  it("preview → commit → revert, in single audited transactions", async () => {
    const preview = await dataOf(
      await uploadCsv(t, editor, "buy", toCsv(buyRows())),
      importPreviewSchema,
    );
    const commitRes = await t.request(
      "POST",
      "/api/imports/" + preview.id + "/commit",
      { as: editor, body: { skipErrorRows: false } },
    );
    expect(commitRes.status).toBe(200);
    const commit = await dataOf(commitRes, commitImportResponseSchema);
    expect(commit).toMatchObject({
      inserted: 8,
      skipped: 0,
      batch: { status: "committed" },
    });

    const rows = await t.db
      .select()
      .from(transactions)
      .where(eq(transactions.importBatchId, preview.id));
    expect(rows).toHaveLength(8);
    expect(
      rows.map((r) => r.sourceRow).sort((a, b) => (a ?? 0) - (b ?? 0)),
    ).toEqual([4, 5, 6, 8, 9, 10, 11, 12]);
    expect(rows.every((r) => r.createdBy === editor.user.id)).toBe(true);
    const charmander = await t.db
      .select()
      .from(products)
      .where(eq(products.nameKey, "charmander 038"));
    expect(charmander[0]).toMatchObject({ category: "SV3a", source: "import" });
    expect(await t.db.select().from(counterparties)).toHaveLength(3);

    const again = await t.request(
      "POST",
      "/api/imports/" + preview.id + "/commit",
      { as: editor, body: {} },
    );
    expect(again.status).toBe(409);

    const forbidden = await t.request(
      "POST",
      "/api/imports/" + preview.id + "/revert",
      { as: editor },
    );
    expect(forbidden.status).toBe(403);

    const revertRes = await t.request(
      "POST",
      "/api/imports/" + preview.id + "/revert",
      { as: admin },
    );
    expect(revertRes.status).toBe(200);
    expect(await dataOf(revertRes, revertImportResponseSchema)).toMatchObject({
      deleted: 8,
      batch: { status: "reverted" },
    });
    expect(await t.db.select().from(transactions)).toHaveLength(0);
    expect(
      (
        await t.request("POST", "/api/imports/" + preview.id + "/revert", {
          as: admin,
        })
      ).status,
    ).toBe(409);

    const audits = await t.db
      .select()
      .from(auditLog)
      .where(
        and(
          eq(auditLog.entityType, "import_batch"),
          eq(auditLog.entityId, preview.id),
        ),
      );
    expect(audits.map((a) => [a.action, a.userId])).toEqual([
      ["import.commit", editor.user.id],
      ["import.revert", admin.user.id],
    ]);
  });

  it("refuses to commit error rows unless skipErrorRows, then skips them", async () => {
    const csv = toCsv([
      BUY_HEADERS,
      ["11/7/2026", "Shop", "A", "", "1.5", 1, "", "", "", ""],
      ["11/7/2026", "Shop", "B", "", 1, 1, "", "", "", ""],
    ]);
    const preview = await dataOf(
      await uploadCsv(t, editor, "buy", csv),
      importPreviewSchema,
    );
    const refused = await t.request(
      "POST",
      "/api/imports/" + preview.id + "/commit",
      { as: editor, body: { skipErrorRows: false } },
    );
    expect(refused.status).toBe(400);
    expect((await errorOf(refused)).message).toBe(
      "1 row has errors. Fix the file or skip error rows.",
    );
    expect(await t.db.select().from(transactions)).toHaveLength(0);

    const res = await t.request(
      "POST",
      "/api/imports/" + preview.id + "/commit",
      { as: editor, body: { skipErrorRows: true } },
    );
    expect(await dataOf(res, commitImportResponseSchema)).toMatchObject({
      inserted: 1,
      skipped: 1,
      skippedRows: [{ row: 2, message: "Quantity must be a whole number." }],
    });
  });

  it("flags a re-uploaded file and its rows as duplicates and skips them by default", async () => {
    await importCsv(t, editor, "buy", toCsv(buyRows()));
    const preview = await dataOf(
      await uploadCsv(t, editor, "buy", toCsv(buyRows()), "again.csv"),
      importPreviewSchema,
    );
    expect(preview).toMatchObject({
      duplicateFile: true,
      duplicateCount: 8,
      newProducts: 0,
      newCounterparties: 0,
    });
    expect(preview.sample.every((s) => s.duplicate)).toBe(true);
    const commit = await dataOf(
      await t.request("POST", "/api/imports/" + preview.id + "/commit", {
        as: editor,
        body: {},
      }),
      commitImportResponseSchema,
    );
    expect(commit).toMatchObject({ inserted: 0, skipped: 8 });
    expect(await t.db.select().from(transactions)).toHaveLength(8);
  });

  it("matches existing products and locations by normalized name and only fills a blank category", async () => {
    const at = new Date("2026-01-02T03:04:05Z");
    await t.db.insert(products).values([
      { name: "Oldmon  001", category: null, updatedAt: at },
      { name: "Keptmon 002", category: "Original Set", updatedAt: at },
      {
        name: "Foilmon 003",
        variant: "Holofoil",
        category: null,
        updatedAt: at,
      },
      { name: "Gonemon 004", category: "Archived Set", archivedAt: at },
    ]);
    await t.db.insert(counterparties).values([
      { kind: "supplier", name: "CARD Shop" },
      { kind: "customer", name: "Fair" },
    ]);
    const row = (name: string, set: string, where: string) => [
      "9/1/2026",
      where,
      name,
      set,
      1,
      2,
      "",
      "",
      "",
      "",
    ];
    const csv = toCsv([
      BUY_HEADERS,
      row("oldmon 001", "", "Card Shop"),
      row("OLDMON 001", "Late Set", "card shop"),
      row("Keptmon 002", "Other Set", "Fair"),
      row("Foilmon 003 (holofoil)", "Foil Set", ""),
      row("Foilmon 003", "Plain Set", ""),
      row("Gonemon 004", "", ""),
    ]);
    const preview = await dataOf(
      await uploadCsv(t, editor, "buy", csv),
      importPreviewSchema,
    );
    expect(preview).toMatchObject({ newProducts: 2, newCounterparties: 1 });
    await t.request("POST", "/api/imports/" + preview.id + "/commit", {
      as: editor,
      body: {},
    });

    const catalog = await t.db.select().from(products);
    expect(
      catalog
        .map((p) => [
          p.displayName,
          p.category,
          p.source,
          p.archivedAt !== null,
        ])
        .sort(),
    ).toEqual([
      ["Foilmon 003 (Holofoil)", "Foil Set", "manual", false],
      ["Foilmon 003", "Plain Set", "import", false],
      ["Gonemon 004", null, "import", false],
      ["Gonemon 004", "Archived Set", "manual", true],
      ["Keptmon 002", "Original Set", "manual", false],
      ["Oldmon  001", "Late Set", "manual", false],
    ]);
    // Only products that gained a category count as updated.
    expect(
      catalog
        .filter((p) => p.updatedAt.getTime() === at.getTime())
        .map((p) => p.name),
    ).toEqual(["Keptmon 002"]);
    const places = await t.db
      .select({ kind: counterparties.kind, name: counterparties.name })
      .from(counterparties);
    expect(places.map((c) => c.kind + ":" + c.name).sort()).toEqual([
      "customer:Fair",
      "supplier:CARD Shop",
      "supplier:Fair",
    ]);
    const linked = await t.db
      .select({
        row: transactions.sourceRow,
        product: products.displayName,
        archived: products.archivedAt,
        where: counterparties.name,
      })
      .from(transactions)
      .innerJoin(products, eq(products.id, transactions.productId))
      .leftJoin(
        counterparties,
        eq(counterparties.id, transactions.counterpartyId),
      )
      .orderBy(transactions.sourceRow);
    expect(linked).toEqual([
      { row: 2, product: "Oldmon  001", archived: null, where: "CARD Shop" },
      { row: 3, product: "Oldmon  001", archived: null, where: "CARD Shop" },
      { row: 4, product: "Keptmon 002", archived: null, where: "Fair" },
      {
        row: 5,
        product: "Foilmon 003 (Holofoil)",
        archived: null,
        where: null,
      },
      { row: 6, product: "Foilmon 003", archived: null, where: null },
      { row: 7, product: "Gonemon 004", archived: null, where: null },
    ]);
  });

  it("commits a file larger than one lookup batch with every row on its own product", async () => {
    const n = 1050;
    const name = (i: number) => "Bulkmon " + String(i).padStart(4, "0");
    await t.db
      .insert(products)
      .values(Array.from({ length: 20 }, (_, i) => ({ name: name(i * 50) })));
    const csv = toCsv([
      BUY_HEADERS,
      ...Array.from({ length: n }, (_, i) => [
        "9/1/2026",
        "Shop " + (i % 7),
        name(i),
        "Set " + (i % 5),
        2,
        i + 0.25,
        "",
        "",
        "",
        "",
      ]),
    ]);
    const preview = await dataOf(
      await uploadCsv(t, editor, "buy", csv),
      importPreviewSchema,
    );
    expect(preview).toMatchObject({
      rowCount: n,
      newProducts: n - 20,
      newCounterparties: 7,
    });
    const res = await t.request(
      "POST",
      "/api/imports/" + preview.id + "/commit",
      { as: editor, body: {} },
    );
    expect(await dataOf(res, commitImportResponseSchema)).toMatchObject({
      inserted: n,
      skipped: 0,
    });
    const rows = await t.db
      .select({
        row: transactions.sourceRow,
        name: products.name,
        category: products.category,
        total: transactions.total,
        where: counterparties.name,
      })
      .from(transactions)
      .innerJoin(products, eq(products.id, transactions.productId))
      .innerJoin(
        counterparties,
        eq(counterparties.id, transactions.counterpartyId),
      )
      .orderBy(transactions.sourceRow);
    expect(rows).toEqual(
      Array.from({ length: n }, (_, i) => ({
        row: i + 2,
        name: name(i),
        category: "Set " + (i % 5),
        total: 2 * i + 0.5,
        where: "Shop " + (i % 7),
      })),
    );
    const [audit] = await t.db
      .select({ after: auditLog.after })
      .from(auditLog)
      .where(eq(auditLog.action, "import.commit"));
    expect(audit?.after).toMatchObject({
      inserted: n,
      productsCreated: n - 20,
      counterpartiesCreated: 7,
    });
  });

  it("imports each Conversions row as a one-line conversion (D1) and reverts them", async () => {
    const id = await importCsv(t, editor, "conversions", toCsv(convRows()));
    expect(await t.db.select().from(conversions)).toHaveLength(3);
    const revert = await t.request("POST", "/api/imports/" + id + "/revert", {
      as: admin,
    });
    expect(await dataOf(revert, revertImportResponseSchema)).toMatchObject({
      deleted: 3,
    });
  });

  it("imports Config locations and catalog lists without ledger rows", async () => {
    await importCsv(
      t,
      editor,
      "config",
      toCsv([
        ["Where", "Customer"],
        ["Shop", "Alice"],
        ["Fair", ""],
      ]),
    );
    const cps = await t.db
      .select({ kind: counterparties.kind, name: counterparties.name })
      .from(counterparties);
    expect(cps.sort((a, b) => a.name.localeCompare(b.name))).toEqual([
      { kind: "customer", name: "Alice" },
      { kind: "supplier", name: "Fair" },
      { kind: "supplier", name: "Shop" },
    ]);
    await importCsv(
      t,
      editor,
      "sealed_list",
      toCsv([
        ["Category", "Product"],
        ["SV2a", "Booster Box"],
      ]),
    );
    const [box] = await t.db.select().from(products);
    expect(box).toMatchObject({
      displayName: "Booster Box",
      kind: "sealed",
      category: "SV2a",
    });
  });
});

describe("roles and listing", () => {
  it("viewers cannot preview, list or commit; anonymous gets 401", async () => {
    const viewer = await t.loginAs("viewer");
    expect((await uploadCsv(t, viewer, "buy", toCsv(buyRows()))).status).toBe(
      403,
    );
    expect(
      (await t.request("GET", "/api/imports", { as: viewer })).status,
    ).toBe(403);
    expect((await t.request("GET", "/api/imports")).status).toBe(401);
  });

  it("lists batches newest first with paging meta", async () => {
    await importCsv(t, editor, "buy", toCsv(buyRows()));
    await uploadCsv(t, editor, "conversions", toCsv(convRows()));
    const res = await t.request("GET", "/api/imports?pageSize=1", {
      as: editor,
    });
    const body: unknown = await res.clone().json();
    expect(body).toMatchObject({ meta: { page: 1, pageSize: 1, total: 2 } });
    const list = await dataOf(res, importListResponseSchema);
    expect(list.map((b) => [b.kind, b.status])).toEqual([
      ["conversions", "previewed"],
    ]);
    const committed = await dataOf(
      await t.request("GET", "/api/imports?status=committed", { as: editor }),
      importListResponseSchema,
    );
    expect(committed.map((b) => b.kind)).toEqual(["buy"]);
  });

  it("returns 404 for an unknown batch", async () => {
    const res = await t.request(
      "GET",
      "/api/imports/6f1d2c3b-4a5e-4f60-8a71-b2c3d4e5f6ff",
      { as: editor },
    );
    expect(res.status).toBe(404);
  });
});
