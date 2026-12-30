// Invented sheet tabs, used to compare the app with the legacy logic in ../legacy.
// Keep the two in sync: these grids are what the sheet holds, numbers included.

export type SheetCell = string | number;
export type SheetGrid = SheetCell[][];

export const BUY_HEADERS = [
  "Date",
  "Where",
  "Product name",
  "Category",
  "Qty",
  "Price/Item",
  "Market Price",
  "%",
  "Total",
  "Note",
];
export const SELL_HEADERS = [
  "Date",
  "Customer",
  "Product Name",
  "Category",
  "Qty",
  "Sell Price / Unit",
  "Market price",
  "%",
  "Total Revenue",
  "note",
];
export const CONV_HEADERS = [
  "Date",
  "From Product",
  "From Qty",
  "To Product",
  "To Qty",
  "Cost Transferred",
  "Unit Cost After Conversion",
  "Note",
];
const blank = (): string[] => Array<string>(10).fill("");

/** Buy History: title rows, headers on row 3, data from row 4. */
export function buyRows(extra: SheetGrid = []): SheetGrid {
  return [
    ["Buy History", "", "", "", "", "", "", "", "", ""],
    blank(),
    BUY_HEADERS,
    [
      "11/1/2026",
      "Shop",
      "Charmander 038",
      "SV3a",
      2,
      "$38.70",
      "$40.00",
      "",
      "$77.40",
      "",
    ],
    [
      "11/2/2026",
      "Fair",
      "Pikachu 025",
      "SV1",
      "3",
      "$1.50",
      "",
      "",
      "",
      "blank total",
    ],
    [
      "11/3/2026",
      "Shop",
      "Booster Box",
      "SV2a",
      "",
      120,
      "",
      "",
      120,
      "missing qty",
    ],
    blank(),
    [
      "11/4/2026",
      "Online",
      "charmander   038 ",
      "",
      1,
      35,
      "",
      "",
      35,
      "dup name, other case/spacing",
    ],
    [
      "11/4/2026",
      "Online",
      "CHARMANDER 038",
      "Other Set",
      1,
      "$30",
      "",
      "",
      "",
      "",
    ],
    ["11/5/2026", "Shop", "151", "SV2a", 1, 10, "", "", 10, "integer-like key"],
    [
      "11/5/2026",
      "Shop",
      "Mew 151",
      "SV2a",
      "1",
      "$1,250.00",
      "",
      "",
      "$1,250.00",
      "",
    ],
    ["11/6/2026", "Shop", "Eevee 133", "", 2, 0, "", "", 0, "free"],
    ...extra,
  ];
}

export function sellRows(extra: SheetGrid = []): SheetGrid {
  return [
    ["Sell History", "", "", "", "", "", "", "", "", ""],
    blank(),
    SELL_HEADERS,
    [
      "11/5/2026",
      "Alice",
      "Charmander 038",
      "SV3a",
      1,
      "$50.00",
      "",
      "",
      "$50.00",
      "",
    ],
    [
      "11/5/2026",
      "Bob",
      "Pikachu 025",
      "",
      2,
      "$3",
      "",
      "",
      0,
      "zero total falls back",
    ],
    ["11/6/2026", "Bob", "PIKACHU  025", "", 1, 4, "", "", "", "blank total"],
    ["11/6/2026", "Eve", "Booster Pack", "", "", 5, "", "", "", "missing qty"],
    ["11/6/2026", "Eve", "Never Bought", "", 1, 9, "", "", 9, ""],
    blank(),
    ...extra,
  ];
}

export function convRows(extra: SheetGrid = []): SheetGrid {
  return [
    CONV_HEADERS,
    [
      "2026-11-04",
      "Booster Box",
      1,
      "Booster Pack",
      36,
      "$120.00",
      120 / 36,
      "",
    ],
    ["2026-11-04", "Booster Box", 1, "Promo Card", 1, 0, 0, ""],
    [
      "2026-11-05",
      "booster pack",
      2,
      "Code Card",
      2,
      5,
      2.5,
      "lower-case source",
    ],
    ...extra,
  ];
}

/** The grid as a Sheets "Download → CSV" export: every cell text, RFC 4180 quoting, CRLF. */
export function toCsv(grid: readonly (readonly SheetCell[])[]): string {
  const quote = (cell: SheetCell): string => {
    const text = String(cell);
    return /[",\r\n]/.test(text) ? '"' + text.replace(/"/g, '""') + '"' : text;
  };
  return grid.map((row) => row.map(quote).join(",")).join("\r\n") + "\r\n";
}

/** The grid as the CSV reader returns it (all cells text). */
export function asText(grid: readonly (readonly SheetCell[])[]): string[][] {
  return grid.map((row) => row.map(String));
}
