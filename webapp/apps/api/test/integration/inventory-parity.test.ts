// GET /api/inventory after importing the legacy `inventoryFixture` tabs as CSV files must equal the sheet's
// Update Inventory (InventoryLogic.inventoryRows(aggregateInventory(...))) over the same grids.
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type ImportKind,
  inventoryListResponseSchema,
} from "@hobbystall/shared";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  buyRows,
  convRows,
  type SheetGrid,
  sellRows,
  toCsv,
} from "../../../../packages/shared/test/fixtures/inventory-grid";
import { createTestApp, type Session, type TestApp } from "../helpers";
import { dataOf, importCsv } from "./import-helpers";

interface LegacyInventory {
  aggregateInventory(buy: unknown, sell: unknown, conv: unknown): unknown[];
  inventoryRows(items: unknown[]): unknown[][];
}

function loadLegacy(): LegacyInventory {
  const mod: unknown = createRequire(import.meta.url)(
    "../../../../packages/shared/test/legacy/inventory.cjs",
  );
  if (
    !mod ||
    typeof mod !== "object" ||
    !("aggregateInventory" in mod) ||
    !("inventoryRows" in mod)
  ) {
    throw new Error("legacy/inventory.cjs did not load");
  }
  const { aggregateInventory, inventoryRows } = mod;
  if (
    typeof aggregateInventory !== "function" ||
    typeof inventoryRows !== "function"
  )
    throw new Error("legacy exports missing");
  return {
    aggregateInventory: (...args) =>
      Reflect.apply(aggregateInventory, mod, args),
    inventoryRows: (items) => Reflect.apply(inventoryRows, mod, [items]),
  };
}

const legacy = loadLegacy();
let t: TestApp;
let editor: Session;
let dir: string;

beforeAll(async () => {
  t = await createTestApp();
  dir = await mkdtemp(join(tmpdir(), "hobbystall-parity-"));
});
afterAll(async () => {
  await t.close();
  await rm(dir, { recursive: true, force: true });
});
beforeEach(async () => {
  await t.reset();
  editor = await t.loginAs("editor");
});

/** Writes the tab as a Sheets CSV export, then imports the file from disk. */
async function importTab(kind: ImportKind, grid: SheetGrid): Promise<void> {
  const file = join(dir, kind + ".csv");
  await writeFile(file, toCsv(grid), "utf8");
  await importCsv(t, editor, kind, await readFile(file, "utf8"));
}

interface Row {
  name: string;
  category: string;
  /** inStock, avgBuyCost, inventoryValue, sellQty, avgSoldPrice, totalProfit, profitMargin. */
  numbers: number[];
}

// numeric(14,2) storage vs float sums: compare to 6 decimals; `+ 0` folds -0 into 0.
const close = (rows: readonly Row[]): Row[] =>
  rows
    .map((r) => ({
      ...r,
      numbers: r.numbers.map((n) => Math.round(n * 1e6) / 1e6 + 0),
    }))
    .sort((a, b) => a.name.localeCompare(b.name));

describe("parity: imported sheet tabs vs legacy Update Inventory", () => {
  it.each([
    ["the realistic workbook", buyRows(), sellRows(), convRows()],
    [
      "Name (Variant) cells and N/A categories",
      buyRows([
        [
          "11/7/2026",
          "Shop",
          "Mew 151 (Holofoil)",
          "N/A",
          2,
          5,
          "",
          "",
          "",
          "",
        ],
        [
          "11/7/2026",
          "Shop",
          "mew 151 (holofoil)",
          "SV2a",
          1,
          6,
          "",
          "",
          "",
          "",
        ],
      ]),
      sellRows([
        ["11/7/2026", "Bob", "Mew 151 (Holofoil)", "", 1, 9, "", "", "", ""],
      ]),
      convRows(),
    ],
  ])("matches with %s", async (_label, buy, sell, conv) => {
    await importTab("buy", buy);
    await importTab("sell", sell);
    await importTab("conversions", conv);

    const res = await t.request(
      "GET",
      "/api/inventory?stock=all&pageSize=200",
      { as: editor },
    );
    expect(res.status).toBe(200);
    const actual = (await dataOf(res, inventoryListResponseSchema)).map(
      (r): Row => ({
        name: r.name,
        category: r.category,
        numbers: [
          r.inStock,
          r.avgBuyCost,
          r.inventoryValue,
          r.sellQty,
          r.avgSoldPrice,
          r.totalProfit,
          r.profitMargin,
        ],
      }),
    );
    const expected = legacy
      .inventoryRows(legacy.aggregateInventory(buy, sell, conv))
      .map((r): Row => {
        const [name, category, ...nums] = r;
        return {
          name: String(name),
          category: String(category),
          numbers: nums.map(Number),
        };
      });
    expect(close(actual)).toEqual(close(expected));
  });
});
