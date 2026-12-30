import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";
import {
  type ConversionImportData,
  computeInventory,
  displayName,
  formLocations,
  IMPORT_PARSE_ERROR_MESSAGE,
  IMPORT_TOO_MANY_COLUMNS_MESSAGE,
  IMPORT_TOO_MANY_ROWS_MESSAGE,
  type ImportProductRef,
  type InventoryMovement,
  importCounterpartyRefs,
  importIssues,
  importProductRefs,
  masterProducts,
  type ParsedImport,
  parseBuy,
  parseCatalog,
  parseConfig,
  parseConversions,
  parseImport,
  parseImportCsv,
  parseSell,
  parseSheetDate,
  productKey,
  readCsv,
  SAME_PRODUCT_MESSAGE,
  splitVariant,
  type TransactionImportData,
  transactionDuplicateKey,
} from "../src/index";
import {
  asText,
  BUY_HEADERS,
  buyRows,
  CONV_HEADERS,
  convRows,
  SELL_HEADERS,
  type SheetGrid,
  sellRows,
  toCsv,
} from "./fixtures/inventory-grid";

const TODAY = "2026-11-08";
const opts = { today: TODAY };

function valid<T>(rows: readonly { data: T | null }[]): T[] {
  return rows.flatMap((r) => (r.data ? [r.data] : []));
}

describe("readCsv", () => {
  it("reads quoted delimiters, escaped quotes and quoted line breaks", () => {
    expect(readCsv('a,"b,c","say ""hi""","line1\nline2"\r\nx,y,,z')).toEqual([
      ["a", "b,c", 'say "hi"', "line1\nline2"],
      ["x", "y", "", "z"],
    ]);
  });

  it("drops a BOM and a trailing line break, and accepts LF, CRLF and CR", () => {
    expect(readCsv("﻿Date,Qty\n1,2\r\n3,4\r5,6\r\n")).toEqual([
      ["Date", "Qty"],
      ["1", "2"],
      ["3", "4"],
      ["5", "6"],
    ]);
  });

  it("keeps empty records in the middle and a trailing empty field", () => {
    expect(readCsv("a,\n\nb")).toEqual([["a", ""], [""], ["b"]]);
  });

  it("keeps stray quotes inside unquoted fields literally", () => {
    expect(readCsv('12" binder,x')).toEqual([['12" binder', "x"]]);
  });

  it("reads TSV with a tab delimiter", () => {
    expect(readCsv("a\tb,c\n", { delimiter: "\t" })).toEqual([["a", "b,c"]]);
  });

  it("throws the import parse error on an unterminated quoted field", () => {
    expect(() => readCsv('a,"open\n')).toThrow(IMPORT_PARSE_ERROR_MESSAGE);
  });

  it("returns no rows for an empty file", () => {
    expect(readCsv("")).toEqual([]);
  });
});

describe("parseSheetDate", () => {
  it.each([
    ["11/7/2026", "2026-11-07"],
    ["1/2/2026", "2026-01-02"],
    ["11/7/2026 14:05:00", "2026-11-07"],
    ["2026-11-04", "2026-11-04"],
    ["2026/1/5", "2026-01-05"],
    [" 2/29/2028 ", "2028-02-29"],
  ])("%s → %s (m/d/yyyy)", (input, expected) => {
    expect(parseSheetDate(input)).toBe(expected);
  });

  it.each([
    "2/30/2026",
    "13/1/2026",
    "11/7/26",
    "Nov 7, 2026",
    "",
    "2026-11-7x",
  ])("rejects %j", (input) => {
    expect(parseSheetDate(input)).toBeNull();
  });
});

describe("splitVariant", () => {
  it("splits a trailing trade variant", () => {
    expect(splitVariant("Gholdengo ex 252/182 (Holofoil)")).toEqual({
      name: "Gholdengo ex 252/182",
      variant: "Holofoil",
    });
    expect(splitVariant("Pikachu 025 (reverse holo)")).toEqual({
      name: "Pikachu 025",
      variant: "Reverse Holo",
    });
    expect(splitVariant("  Eevee 133  (Poké Ball) ")).toEqual({
      name: "Eevee 133",
      variant: "Poké Ball",
    });
  });

  it("keeps names whose suffix is not a trade variant, or Normal", () => {
    expect(splitVariant("Mew (Promo)")).toEqual({
      name: "Mew (Promo)",
      variant: "Normal",
    });
    expect(splitVariant("Mew (Normal)")).toEqual({
      name: "Mew (Normal)",
      variant: "Normal",
    });
    expect(splitVariant("(Holofoil)")).toEqual({
      name: "(Holofoil)",
      variant: "Normal",
    });
  });

  it("keeps the display name identity (name_key) of the sheet cell", () => {
    const parts = splitVariant("Charizard ex 199/165 (Holofoil)");
    expect(displayName(parts.name, parts.variant)).toBe(
      "Charizard ex 199/165 (Holofoil)",
    );
  });

  it("can be turned off", () => {
    expect(splitVariant("Mew (Holofoil)", false)).toEqual({
      name: "Mew (Holofoil)",
      variant: "Normal",
    });
  });
});

describe("parseBuy", () => {
  const parsed = parseBuy(asText(buyRows()), opts);
  const byRow = (row: number): TransactionImportData | null =>
    parsed.rows.find((r) => r.row === row)?.data ?? null;

  it("detects the header on row 3 and skips rows without a product name", () => {
    expect(parsed.headerRow).toBe(3);
    expect(parsed.rows.map((r) => r.row)).toEqual([4, 5, 6, 8, 9, 10, 11, 12]);
    expect(parsed.rows.every((r) => r.errors.length === 0)).toBe(true);
  });

  it("maps every field of a full row", () => {
    expect(byRow(4)).toEqual({
      type: "buy",
      date: "2026-11-01",
      product: { name: "Charmander 038", variant: "Normal" },
      category: "SV3a",
      quantity: 2,
      unitPrice: 38.7,
      total: 77.4,
      marketPrice: 40,
      counterparty: "Shop",
      note: "",
    });
  });

  it("counts a blank qty as 1 and reads $1,234.50 money", () => {
    expect(byRow(6)).toMatchObject({ quantity: 1, unitPrice: 120, total: 120 });
    expect(byRow(11)).toMatchObject({ unitPrice: 1250, total: 1250 });
  });

  it("uses qty × price for the total", () => {
    expect(byRow(5)).toMatchObject({ quantity: 3, unitPrice: 1.5, total: 4.5 });
    expect(byRow(12)).toMatchObject({ quantity: 2, total: 0 });
  });

  it("keeps a blank category as null and the raw name for find-or-create", () => {
    expect(byRow(8)).toMatchObject({
      category: null,
      product: { name: "charmander   038", variant: "Normal" },
    });
  });

  it("treats a literal 'N/A' category as none, like the sheet", () => {
    const rows = parseBuy(
      asText([
        BUY_HEADERS,
        ["11/7/2026", "", "A", "N/A", 1, 2, "", "", "", ""],
      ]),
      opts,
    ).rows;
    expect(rows[0]?.data?.category).toBeNull();
  });

  it("splits Name (Variant) cells", () => {
    const extra = parseBuy(
      asText(
        buyRows([
          [
            "11/7/2026",
            "Shop",
            "Mew 151 (Holofoil)",
            "SV2a",
            1,
            5,
            "",
            "",
            "",
            "",
          ],
        ]),
      ),
      opts,
    );
    expect(extra.rows.at(-1)?.data?.product).toEqual({
      name: "Mew 151",
      variant: "Holofoil",
    });
    const off = parseBuy(
      asText(
        buyRows([
          [
            "11/7/2026",
            "Shop",
            "Mew 151 (Holofoil)",
            "SV2a",
            1,
            5,
            "",
            "",
            "",
            "",
          ],
        ]),
      ),
      {
        ...opts,
        splitVariants: false,
      },
    );
    expect(off.rows.at(-1)?.data?.product).toEqual({
      name: "Mew 151 (Holofoil)",
      variant: "Normal",
    });
  });

  it("flags fractional (D2), zero and non-numeric quantities and bad money as row errors", () => {
    const grid = asText([
      BUY_HEADERS,
      ["11/7/2026", "Shop", "A", "", "1.5", 1, "", "", "", ""],
      ["11/7/2026", "Shop", "B", "", "0", 1, "", "", "", ""],
      ["11/7/2026", "Shop", "C", "", "two", 1, "", "", "", ""],
      ["11/7/2026", "Shop", "D", "", 1, "-3", "", "", "", ""],
      ["11/7/2026", "Shop", "E", "", 1, 1, "abc", "", "", ""],
      ["31/7/2026", "Shop", "F", "", 1, 1, "", "", "", ""],
    ]);
    const rows = parseBuy(grid, opts).rows;
    expect(rows.map((r) => [r.row, r.errors, r.data])).toEqual([
      [2, ["Quantity must be a whole number."], null],
      [3, ["Quantity must be more than 0."], null],
      [4, ["Quantity must be a number of 0 or more."], null],
      [5, ["Price must be a number of 0 or more."], null],
      [6, ["Market price must be a number of 0 or more."], null],
      [7, ["Date must be a date (M/D/YYYY or YYYY-MM-DD)."], null],
    ]);
    expect(rows[0]?.values.quantity).toBe("1.5");
  });

  it("uses today for a blank date, with a warning", () => {
    const rows = parseBuy(
      asText([BUY_HEADERS, ["", "", "A", "", 1, 2, "", "", "", ""]]),
      opts,
    ).rows;
    expect(rows[0]?.data).toMatchObject({ date: TODAY, counterparty: null });
    expect(rows[0]?.warnings).toEqual(["Date is blank; using " + TODAY + "."]);
  });

  it("honours an explicit header row and fails without a name column", () => {
    expect(
      parseBuy(asText(buyRows()), { ...opts, headerRow: 3 }).rows,
    ).toHaveLength(8);
    expect(() =>
      parseBuy(
        [
          ["Date", "Qty"],
          ["11/7/2026", "1"],
        ],
        opts,
      ),
    ).toThrow("Couldn't find the product name column.");
    expect(() => parseBuy([["a"]], { ...opts, headerRow: 4 })).toThrow(
      "Header row 4 is past the end of the file.",
    );
  });

  it("reads Supplier / Source headers as the counterparty", () => {
    const rows = parseBuy(
      [
        ["Date", "Supplier", "Item", "Qty", "Price"],
        ["11/7/2026", "Card Fair", "A", "1", "2"],
      ],
      opts,
    ).rows;
    expect(rows[0]?.data).toMatchObject({
      counterparty: "Card Fair",
      unitPrice: 2,
      total: 2,
    });
  });
});

describe("parseSell", () => {
  const parsed = parseSell(asText(sellRows()), opts);

  it("uses qty × price for the total, and a blank qty of 1", () => {
    expect(parsed.headerRow).toBe(3);
    expect(
      valid(parsed.rows).map((d) => [
        d.product.name,
        d.quantity,
        d.unitPrice,
        d.total,
        d.counterparty,
      ]),
    ).toEqual([
      ["Charmander 038", 1, 50, 50, "Alice"],
      ["Pikachu 025", 2, 3, 6, "Bob"],
      ["PIKACHU  025", 1, 4, 4, "Bob"],
      ["Booster Pack", 1, 5, 5, "Eve"],
      ["Never Bought", 1, 9, 9, "Eve"],
    ]);
  });

  it("never sets a category from sells", () => {
    expect(
      valid(parsed.rows).every((d) => d.type === "sell" && d.category === null),
    ).toBe(true);
  });
});

describe("Total cell", () => {
  const parseRow = (
    kind: "buy" | "sell",
    qty: string | number,
    price: string | number,
    total: string | number,
  ) => {
    const row = [
      "9/1/2026",
      "Shop",
      "Testmon 001",
      "",
      qty,
      price,
      "",
      "",
      total,
      "",
    ];
    const grid = asText([kind === "buy" ? BUY_HEADERS : SELL_HEADERS, row]);
    return (kind === "buy" ? parseBuy(grid, opts) : parseSell(grid, opts))
      .rows[0]!;
  };
  const warning = (file: string, used: string) => [
    "Total in the file is " + file + "; using qty × price = " + used + ".",
  ];

  describe.each(["buy", "sell"] as const)("%s", (kind) => {
    it.each([
      ["a stale $1.00", 1, 57, "$1.00", 57, 57, warning("1.00", "57.00")],
      [
        "a stale total for several items",
        2,
        26,
        104,
        26,
        52,
        warning("104.00", "52.00"),
      ],
      ["zero", 2, 3, 0, 3, 6, warning("0.00", "6.00")],
      [
        "a one-cent difference",
        1,
        10,
        "10.01",
        10,
        10,
        warning("10.01", "10.00"),
      ],
      [
        "a price with more than two decimals",
        4,
        "49.625",
        "198.50",
        49.63,
        198.5,
        [],
      ],
      ["a half cent lost to float drift", 3, "1.115", "3.35", 1.12, 3.35, []],
      ["blank", 3, 5, "", 5, 15, []],
      ["a matching total", 2, "$38.70", "$77.40", 38.7, 77.4, []],
    ])("%s", (_label, qty, price, totalCell, unitPrice, total, warnings) => {
      const row = parseRow(kind, qty, price, totalCell);
      expect(row.data).toMatchObject({ quantity: qty, unitPrice, total });
      expect(row.values).toMatchObject({ unitPrice, total });
      expect(row.errors).toEqual([]);
      expect(row.warnings).toEqual(warnings);
    });

    it("rejects a blank price with a Total above 0", () => {
      const row = parseRow(kind, 1, "", 20);
      expect(row).toMatchObject({
        data: null,
        errors: ["Price is blank but Total is set. Enter the unit price."],
        warnings: [],
        values: { unitPrice: null, total: 20 },
      });
    });

    it.each(["", 0])(
      "still reads a blank price with a Total of %j as free",
      (total) => {
        expect(parseRow(kind, 1, "", total)).toMatchObject({
          data: { unitPrice: 0, total: 0 },
          errors: [],
          warnings: [],
        });
      },
    );
  });
});

describe("parseConversions", () => {
  it("turns each sheet row into a one-line conversion (D1)", () => {
    const parsed = parseConversions(asText(convRows()), opts);
    expect(parsed.headerRow).toBe(1);
    expect(valid(parsed.rows)).toEqual<ConversionImportData[]>([
      {
        date: "2026-11-04",
        from: { name: "Booster Box", variant: "Normal" },
        fromQty: 1,
        to: { name: "Booster Pack", variant: "Normal" },
        toQty: 36,
        costTransferred: 120,
        note: "",
      },
      {
        date: "2026-11-04",
        from: { name: "Booster Box", variant: "Normal" },
        fromQty: 1,
        to: { name: "Promo Card", variant: "Normal" },
        toQty: 1,
        costTransferred: 0,
        note: "",
      },
      {
        date: "2026-11-05",
        from: { name: "booster pack", variant: "Normal" },
        fromQty: 2,
        to: { name: "Code Card", variant: "Normal" },
        toQty: 2,
        costTransferred: 5,
        note: "lower-case source",
      },
    ]);
  });

  it("rejects missing products and quantities, and a target equal to the source", () => {
    const rows = parseConversions(
      asText([
        CONV_HEADERS,
        ["", "", "", "", "", "", "", ""],
        ["2026-11-04", "Box", "", "Pack", 3, "", "", ""],
        ["2026-11-04", "Box", 1, "", 3, "", "", ""],
        ["2026-11-04", "Box", 1, "box ", 3, "", "", ""],
        ["2026-11-04", "Box", 1, "Pack", 0.5, "", "", ""],
      ]),
      opts,
    ).rows;
    expect(rows.map((r) => [r.row, r.errors])).toEqual([
      [3, ["From quantity must be more than 0."]],
      [4, ["To product is required."]],
      [5, [SAME_PRODUCT_MESSAGE]],
      [6, ["To quantity must be a whole number."]],
    ]);
  });

  it("falls back to the fixed sheet layout without recognisable headers", () => {
    const parsed = parseConversions(
      asText([["x"], ["2026-11-04", "Box", 1, "Pack", 3, 9, 3, "n"]]),
      opts,
    );
    expect(valid(parsed.rows)[0]).toMatchObject({
      from: { name: "Box" },
      to: { name: "Pack" },
      toQty: 3,
      costTransferred: 9,
      note: "n",
    });
  });
});

describe("parseConfig", () => {
  const grid = [
    ["Where", "Customer", "Other"],
    ["Shop", "Alice", "x"],
    ["", "Bob", ""],
    ["Fair", "", ""],
    ["shop ", "", ""],
  ];

  it("reads the same locations as formLocations", () => {
    const rows = valid(parseConfig(grid, {}).rows);
    const legacy = formLocations(grid);
    expect(
      rows.filter((r) => r.kind === "supplier").map((r) => r.name),
    ).toEqual(legacy.buyLocs);
    expect(
      rows.filter((r) => r.kind === "customer").map((r) => r.name),
    ).toEqual(legacy.sellLocs);
  });

  it("warns about repeated names and keeps source rows", () => {
    const rows = parseConfig(grid, {}).rows;
    expect(rows.find((r) => r.row === 5)?.warnings).toEqual([
      "Same name as row 2.",
    ]);
  });

  it("fails without a location column", () => {
    expect(() => parseConfig([["Foo"], ["x"]], {})).toThrow(
      "Couldn't find a Where or Customer column",
    );
  });
});

describe("parseCatalog", () => {
  const productList = [
    ["Category", "Card Name", "Number"],
    ["SV2a", "Mew", "151/165"],
    ["SV1", "Pikachu", "25"],
    ["", "", ""],
    ["SV1", "Promo", ""],
  ];
  const sealedList = [
    ["Category", "Product"],
    ["SV2a", "Booster Box"],
    ["", "Tin"],
  ];

  it("builds the same names and categories as masterProducts", () => {
    const cards = valid(parseCatalog("product_list", productList, {}).rows);
    const sealed = valid(parseCatalog("sealed_list", sealedList, {}).rows);
    expect(
      [...cards, ...sealed].map((p) => ({
        fullName: p.product.name,
        category: p.category ?? "",
      })),
    ).toEqual(masterProducts(productList, sealedList));
    expect(cards.map((p) => p.kind)).toEqual(["card", "card", "card"]);
    expect(sealed.map((p) => p.kind)).toEqual(["sealed", "sealed"]);
    expect(cards[1]?.product.name).toBe("Pikachu 025");
  });
});

describe("parseImport / summaries", () => {
  it("rejects an empty file with the parse error copy", () => {
    expect(() => parseImportCsv("buy", "\r\n,,\r\n", opts)).toThrow(
      IMPORT_PARSE_ERROR_MESSAGE,
    );
  });

  it("round-trips a Sheets CSV export of the fixture", () => {
    expect(parseImportCsv("buy", toCsv(buyRows()), opts)).toEqual(
      parseImport("buy", asText(buyRows()), opts),
    );
  });

  it("counts errors per row and lists distinct products and counterparties", () => {
    const parsed = parseImport(
      "buy",
      asText(
        buyRows([["11/7/2026", "shop", "X", "", "1.5", 1, "", "", "", ""]]),
      ),
      opts,
    );
    const issues = importIssues(parsed);
    expect(issues).toMatchObject({
      rowCount: 9,
      errorCount: 1,
      warningCount: 0,
      errors: [{ row: 13, message: "Quantity must be a whole number." }],
    });
    expect(importProductRefs(parsed).map(productKey)).toEqual([
      "charmander 038",
      "pikachu 025",
      "booster box",
      "151",
      "mew 151",
      "eevee 133",
    ]);
    expect(importCounterpartyRefs(parsed)).toEqual([
      { kind: "supplier", name: "Shop" },
      { kind: "supplier", name: "Fair" },
      { kind: "supplier", name: "Online" },
    ]);
  });

  it("duplicate keys ignore case and spacing of product and counterparty", () => {
    const row = {
      type: "buy" as const,
      date: "2026-11-01",
      quantity: 2,
      unitPrice: 38.7,
      counterparty: "Shop",
    };
    expect(
      transactionDuplicateKey({
        ...row,
        product: { name: "Charmander 038", variant: "Normal" },
      }),
    ).toBe(
      transactionDuplicateKey({
        ...row,
        counterparty: " shop",
        product: { name: "charmander   038", variant: "Normal" },
      }),
    );
    expect(
      transactionDuplicateKey({
        ...row,
        product: { name: "A", variant: "Holofoil" },
      }),
    ).not.toBe(
      transactionDuplicateKey({
        ...row,
        product: { name: "A", variant: "Normal" },
      }),
    );
  });
});

// Oracle: the sheet's Update Inventory over the same tabs must equal computeInventory over the imported rows.
describe("parity: imported fixture vs legacy aggregateInventory + inventoryRows", () => {
  type LegacyInventory = {
    aggregateInventory: (
      buy: unknown,
      sell: unknown,
      conv: unknown,
    ) => unknown[];
    inventoryRows: (items: unknown[]) => unknown[][];
  };
  const legacy = createRequire(import.meta.url)(
    "./legacy/inventory.cjs",
  ) as LegacyInventory;

  const toProduct = (
    ref: ImportProductRef,
    category: string | null = null,
  ) => ({
    id: productKey(ref),
    name: displayName(ref.name, ref.variant),
    category,
  });

  function rowToMovement(
    row: ParsedImport["rows"][number],
  ): InventoryMovement | null {
    const d = row.data;
    if (!d) return null;
    if ("type" in d) {
      return {
        kind: d.type,
        product: toProduct(d.product, d.category),
        quantity: d.quantity,
        total: d.total,
      };
    }
    if ("from" in d) {
      return {
        kind: "conversion",
        from: toProduct(d.from),
        fromQty: d.fromQty,
        targets: [
          {
            product: toProduct(d.to),
            toQty: d.toQty,
            costTransferred: d.costTransferred,
          },
        ],
      };
    }
    return null;
  }

  function importedInventory(
    buy: SheetGrid,
    sell: SheetGrid,
    conv: SheetGrid,
  ): unknown[][] {
    const parsed: ParsedImport[] = [
      parseImportCsv("buy", toCsv(buy), opts),
      parseImportCsv("sell", toCsv(sell), opts),
      parseImportCsv("conversions", toCsv(conv), opts),
    ];
    const movements: InventoryMovement[] = [];
    for (const p of parsed) {
      for (const row of p.rows) {
        const movement = rowToMovement(row);
        if (movement) movements.push(movement);
      }
    }
    return computeInventory(movements).map((r) => [
      r.name,
      r.category,
      r.inStock,
      r.avgBuyCost,
      r.inventoryValue,
      r.sellQty,
      r.avgSoldPrice,
      r.totalProfit,
      r.profitMargin,
    ]);
  }

  const byName = (rows: unknown[][]): unknown[][] =>
    [...rows].sort((a, b) => String(a[0]).localeCompare(String(b[0])));

  it.each([
    ["the realistic workbook", buyRows(), sellRows(), convRows()],
    ["header-only tabs", [BUY_HEADERS], [SELL_HEADERS], convRows()],
    [
      "an N/A category before a real one",
      buyRows([
        ["11/7/2026", "Shop", "Eevee 133", "N/A", 1, 1, "", "", "", ""],
        ["11/7/2026", "Shop", "Eevee 133", "SV9", 1, 1, "", "", "", ""],
      ]),
      sellRows(),
      convRows(),
    ],
    [
      "Name (Variant) cells",
      buyRows([
        [
          "11/7/2026",
          "Shop",
          "Mew 151 (Holofoil)",
          "SV2a",
          2,
          5,
          "",
          "",
          "",
          "",
        ],
      ]),
      sellRows([
        ["11/7/2026", "Bob", "mew 151 (holofoil)", "", 1, 9, "", "", "", ""],
      ]),
      convRows(),
    ],
  ])("matches with %s", (_label, buy, sell, conv) => {
    const expected = legacy.inventoryRows(
      legacy.aggregateInventory(buy, sell, conv),
    );
    expect(byName(importedInventory(buy, sell, conv))).toEqual(
      byName(expected),
    );
  });

  it("rejects files with too many rows or columns", () => {
    expect(() => readCsv("a,b\n".repeat(5), { maxRows: 3 })).toThrow(
      IMPORT_TOO_MANY_ROWS_MESSAGE,
    );
    expect(() => readCsv("a,b,c,d\n", { maxColumns: 2 })).toThrow(
      IMPORT_TOO_MANY_COLUMNS_MESSAGE,
    );
  });
});
