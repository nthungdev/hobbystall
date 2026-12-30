// Ported from the Google Sheets tool's tests with the same expected values.
import { describe, expect, it } from "vitest";
import * as Core from "../src/core";
import * as Trade from "../src/trade";

const BUY_HEADERS = [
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
const blankRow = (): string[] => Array<string>(10).fill("");

const tx = (overrides: Record<string, unknown> = {}) => ({
  type: "BUY",
  name: "Meowth ex 062/088",
  category: "SV2a",
  variant: "Normal",
  quantity: "2",
  price: "1.5",
  marketPrice: "",
  where: "Shop",
  date: "2026-11-07",
  note: "n",
  ...overrides,
});

describe("CoreLogic sheet helpers", () => {
  it("detectColumns picks the best-scoring row within the first 15 rows", () => {
    const values = [["Title"], blankRow(), BUY_HEADERS, ["x"]];
    const info = Core.detectColumns(values, Trade.BUY_KEYWORDS);
    expect(info.headerRowIdx).toBe(2);
    expect(info.indices).toMatchObject({
      date: 0,
      where: 1,
      name: 2,
      category: 3,
      qty: 4,
      price: 5,
      marketPrice: 6,
      total: 8,
      note: 9,
    });
    const late = [...Array<string[]>(15).fill([""]), BUY_HEADERS];
    expect(Core.detectColumns(late, Trade.BUY_KEYWORDS).indices.name).toBe(-1);
  });

  it("detectColumns returns -1 indices for an empty grid", () => {
    expect(Core.detectColumns([], Trade.BUY_KEYWORDS)).toMatchObject({
      headerRowIdx: 0,
      totalColumns: 10,
      indices: { name: -1, qty: -1 },
    });
  });

  it("localIsoDay uses the local calendar day and zero-pads", () => {
    const lateEvening = {
      getFullYear: () => 2026,
      getMonth: () => 10,
      getDate: () => 7,
    };
    expect(Core.localIsoDay(lateEvening)).toBe("2026-11-07");
    expect(
      Core.localIsoDay({
        getFullYear: () => 2026,
        getMonth: () => 0,
        getDate: () => 5,
      }),
    ).toBe("2026-01-05");
    expect(Core.localIsoDay(new Date(2026, 11, 31, 23, 59))).toBe("2026-12-31");
  });

  it("cellText escapes formula prefixes only", () => {
    expect(
      ["=1+1", "+1", "-x", "@a", "ok", "1=1", ""].map(Core.cellText),
    ).toEqual(["'=1+1", "'+1", "'-x", "'@a", "ok", "1=1", ""]);
  });

  it("readAmount accepts non-negative decimals and rejects the rest", () => {
    expect(
      ["0", "1.5", ".5", 3].map((v) => Core.readAmount(v, "X", true)),
    ).toEqual([0, 1.5, 0.5, 3]);
    expect(Core.readAmount("", "X", false)).toBeNull();
    for (const bad of [
      "-1",
      "abc",
      "0x10",
      "Infinity",
      -2,
      NaN,
      Infinity,
      {},
      "1,5",
    ]) {
      expect(() => Core.readAmount(bad, "X", true), String(bad)).toThrow(
        "X must be a number of 0 or more.",
      );
    }
    expect(() => Core.readAmount("  ", "X", true)).toThrow("X is required.");
    expect(() => Core.readAmount(1e9 + 1, "X", true)).toThrow(
      "X must be 1000000000 or less.",
    );
  });

  it("readText bounds length and type", () => {
    expect(Core.readText("  a  ", "T", 3, true)).toBe("a");
    expect(() => Core.readText("abcd", "T", 3)).toThrow(
      "T must be 3 characters or fewer.",
    );
    expect(() => Core.readText(5, "T", 3)).toThrow("T is invalid.");
    expect(() => Core.readText("", "T", 3, true)).toThrow("T is required.");
  });

  it("readIsoDay accepts real days only", () => {
    expect(Core.readIsoDay("2024-02-29", "Date")).toBe("2024-02-29");
    expect(Core.readIsoDay("", "Date")).toBe("");
    for (const bad of [
      "2023-02-29",
      "2026-13-01",
      "0000-01-01",
      "11/7/2026",
      "=NOW()",
    ]) {
      expect(() => Core.readIsoDay(bad, "Date"), bad).toThrow(
        "Date must be a date (YYYY-MM-DD).",
      );
    }
  });

  it("normalizeKey matches legacy", () => {
    expect(Core.normalizeKey("  Meowth   EX ")).toBe("meowth ex");
    expect(Core.normalizeKey(null)).toBe("");
  });
});

describe("TradeLogic", () => {
  it("pads purely numeric card numbers to 3 digits", () => {
    expect(
      ["5", "62/88", "062/088", "SV01", "1234", "5/ab", "7 / 9"].map(
        Trade.padProductNumber,
      ),
    ).toEqual([
      "005",
      "062/088",
      "062/088",
      "SV01",
      "1234",
      "005/ab",
      "007/009",
    ]);
  });

  it("masterProducts reads Product List then Sealed List", () => {
    const prod = [
      ["Cat", "Name", "No"],
      ["SV2a", "Meowth ex", "62/88"],
      ["SV2a", "", "1"],
      ["B", "Pikachu", ""],
      ["", "X", 7],
    ];
    const sealed = [
      ["Cat", "Name"],
      ["Box", "Booster Box"],
      ["A", ""],
    ];
    expect(Trade.masterProducts(prod, sealed)).toEqual([
      { fullName: "Meowth ex 062/088", category: "SV2a" },
      { fullName: "Pikachu", category: "B" },
      { fullName: "X 007", category: "" },
      { fullName: "Booster Box", category: "Box" },
    ]);
    expect(Trade.masterProducts(null, null)).toEqual([]);
  });

  it("formLocations reads the first matching Config column", () => {
    const config = [
      ["Where", "Customer"],
      ["Shop", "Alice"],
      ["", "Bob"],
      [" Fair ", ""],
    ];
    expect(Trade.formLocations(config)).toEqual({
      buyLocs: ["Shop", "Fair"],
      sellLocs: ["Alice", "Bob"],
    });
    expect(Trade.formLocations(null)).toEqual({ buyLocs: [], sellLocs: [] });
  });

  it("validateTransaction rejects bad input", () => {
    expect(() => Trade.validateTransaction(null)).toThrow(
      "Invalid transaction.",
    );
    expect(() => Trade.validateTransaction(tx({ type: "GIFT" }))).toThrow(
      "BUY or SELL",
    );
    expect(() => Trade.validateTransaction(tx({ quantity: "-1" }))).toThrow(
      "Quantity must be a number of 0 or more.",
    );
    expect(() => Trade.validateTransaction(tx({ quantity: "0" }))).toThrow(
      "Quantity must be more than 0.",
    );
    expect(() => Trade.validateTransaction(tx({ price: "NaN" }))).toThrow(
      "Price must be",
    );
    expect(() => Trade.validateTransaction(tx({ marketPrice: "-3" }))).toThrow(
      "Market price must be",
    );
    expect(() => Trade.validateTransaction(tx({ variant: "<b>" }))).toThrow(
      "Unknown variant.",
    );
    expect(() =>
      Trade.validateTransaction(tx({ name: "x".repeat(201) })),
    ).toThrow("200 characters");
    expect(() => Trade.validateTransaction(tx({ date: "=NOW()" }))).toThrow(
      "Date",
    );
    expect(() =>
      Trade.validateTransaction(tx({ type: "SELL", where: 5 })),
    ).toThrow("Customer is invalid.");
  });

  it("validateTransaction trims and converts", () => {
    expect(
      Trade.validateTransaction(
        tx({ variant: "", name: "  Meowth ex 062/088 ", marketPrice: "3" }),
      ),
    ).toEqual({
      type: "BUY",
      name: "Meowth ex 062/088",
      category: "SV2a",
      variant: "Normal",
      quantity: 2,
      price: 1.5,
      marketPrice: 3,
      where: "Shop",
      date: "2026-11-07",
      note: "n",
    });
  });

  it("displayName appends non-Normal variants", () => {
    expect(Trade.displayName("Meowth ex 062/088", "Holofoil")).toBe(
      "Meowth ex 062/088 (Holofoil)",
    );
    expect(Trade.displayName("Booster Box", "Normal")).toBe("Booster Box");
    expect(Trade.VARIANTS).toEqual([
      "Normal",
      "Reverse Holo",
      "Holofoil",
      "Poké Ball",
      "Master Ball",
    ]);
  });
});

const priced = (...prices: [string, unknown][]) => ({
  tcgplayer: {
    url: "",
    prices: prices.map(([variant, market]) => ({ variant, market })),
  },
});

describe("TradeLogic PokeWallet mapping", () => {
  it("productName appends the padded number, or uses the name alone without one", () => {
    expect(Trade.productName({ name: "Meowth ex", number: "62/88" })).toBe(
      "Meowth ex 062/088",
    );
    expect(Trade.productName({ name: " Pikachu ", number: " 4 " })).toBe(
      "Pikachu 004",
    );
    expect(
      Trade.productName({ name: "Charizard ex", number: "SV-P 056" }),
    ).toBe("Charizard ex SV-P 056");
    expect(Trade.productName({ name: "Booster Box", number: "" })).toBe(
      "Booster Box",
    );
    expect(Trade.productName({ name: "Booster Box" })).toBe("Booster Box");
    expect(Trade.productName(null)).toBe("");
  });

  it("productName keeps a single number when the card name already ends with it", () => {
    expect(
      Trade.productName({ name: "Frogadier - 089/086", number: "089/086" }),
    ).toBe("Frogadier - 089/086");
    expect(
      Trade.productName({ name: "Frogadier - 89/86", number: "89/86" }),
    ).toBe("Frogadier - 089/086");
    expect(Trade.productName({ name: "Pikachu 4", number: "4" })).toBe(
      "Pikachu 004",
    );
    expect(Trade.productName({ name: "Pikachu4", number: "4" })).toBe(
      "Pikachu4 004",
    );
  });

  it("productName leaves sealed product names alone", () => {
    expect(
      Trade.productName({
        name: "151 Booster Pack",
        number: "12",
        productType: "sealed",
      }),
    ).toBe("151 Booster Pack");
    expect(
      Trade.productName({
        name: "Meowth ex",
        number: "62/88",
        productType: "card",
      }),
    ).toBe("Meowth ex 062/088");
  });

  it("variantForSubType maps TCGplayer sub-types case-insensitively and falls back to Normal", () => {
    expect(
      [
        "Normal",
        "Holofoil",
        "Reverse Holofoil",
        " reverse HOLOFOIL ",
        "holofoil",
      ].map(Trade.variantForSubType),
    ).toEqual([
      "Normal",
      "Holofoil",
      "Reverse Holo",
      "Reverse Holo",
      "Holofoil",
    ]);
    expect(
      [
        "Default",
        "1st Edition Holofoil",
        "Unlimited",
        "",
        null,
        undefined,
        "toString",
        "__proto__",
      ].map(Trade.variantForSubType),
    ).toEqual(Array(8).fill("Normal"));
  });

  it("onlyPricedVariant settles on a variant only when the card has exactly one priced, known variant", () => {
    expect(Trade.onlyPricedVariant(priced(["Holofoil", 2.5]))).toBe("Holofoil");
    expect(
      Trade.onlyPricedVariant(
        priced(["Normal", null], ["Reverse Holofoil", 1]),
      ),
    ).toBe("Reverse Holo");
    expect(
      Trade.onlyPricedVariant(priced(["Normal", 1], ["Holofoil", 2.5])),
    ).toBeNull();
    expect(
      Trade.onlyPricedVariant(
        priced(["Holofoil", 2.5], ["1st Edition Holofoil", 9]),
      ),
    ).toBeNull();
    expect(
      Trade.onlyPricedVariant(priced(["1st Edition Holofoil", 9])),
    ).toBeNull();
    expect(
      Trade.onlyPricedVariant({
        ...priced(["Default", 120]),
        productType: "sealed",
      }),
    ).toBe("Normal");
    expect(Trade.onlyPricedVariant(priced())).toBeNull();
    expect(Trade.onlyPricedVariant(null)).toBeNull();
  });

  it("hasMarketPrice needs at least one finite numeric market price", () => {
    expect(Trade.hasMarketPrice(priced(["Holofoil", 2.5]))).toBe(true);
    expect(Trade.hasMarketPrice(priced(["Holofoil", 0]))).toBe(true);
    expect(
      Trade.hasMarketPrice(priced(["Holofoil", null], ["Normal", "3"])),
    ).toBe(false);
    expect(
      Trade.hasMarketPrice(priced(["Normal", NaN], ["Normal", Infinity])),
    ).toBe(false);
    expect(Trade.hasMarketPrice({ tcgplayer: null })).toBe(false);
    expect(Trade.hasMarketPrice({ tcgplayer: { prices: "x" } })).toBe(false);
    expect(Trade.hasMarketPrice(null)).toBe(false);
  });

  it("marketPriceForVariant prefers an exact sub-type match", () => {
    const card = priced(
      ["Default", 9],
      ["Holofoil", 2.5],
      ["Reverse Holofoil", 1.25],
      ["Normal", 0.5],
    );
    expect(Trade.marketPriceForVariant(card, "Normal")).toBe(0.5);
    expect(Trade.marketPriceForVariant(card, "Holofoil")).toBe(2.5);
    expect(Trade.marketPriceForVariant(card, "Reverse Holo")).toBe(1.25);
    expect(Trade.marketPriceForVariant(card, "Poké Ball")).toBeNull();
  });

  it("marketPriceForVariant lets Normal fall back to the first unmapped sub-type only", () => {
    expect(
      Trade.marketPriceForVariant(
        priced(["Default", 120], ["Unlimited", 99]),
        "Normal",
      ),
    ).toBe(120);
    expect(
      Trade.marketPriceForVariant(
        priced(["Default", null], ["Unlimited", 99]),
        "Normal",
      ),
    ).toBe(99);
    expect(
      Trade.marketPriceForVariant(priced(["Holofoil", 2]), "Normal"),
    ).toBeNull();
    expect(
      Trade.marketPriceForVariant(priced(["Default", 120]), "Holofoil"),
    ).toBeNull();
    expect(Trade.marketPriceForVariant(priced(), "Normal")).toBeNull();
    expect(Trade.marketPriceForVariant(null, "Normal")).toBeNull();
  });

  it("defaultVariant picks Normal, then Holofoil, then Reverse Holo, then the first priced entry", () => {
    expect(
      Trade.defaultVariant(
        priced(["Reverse Holofoil", 1], ["Holofoil", 2], ["Normal", 3]),
      ),
    ).toBe("Normal");
    expect(
      Trade.defaultVariant(priced(["Reverse Holofoil", 1], ["Holofoil", 2])),
    ).toBe("Holofoil");
    expect(
      Trade.defaultVariant(priced(["Reverse Holofoil", 1], ["Holofoil", null])),
    ).toBe("Reverse Holo");
    expect(Trade.defaultVariant(priced(["Default", 120]))).toBe("Normal");
    expect(Trade.defaultVariant(priced(["Holofoil", null]))).toBe("Normal");
    expect(Trade.defaultVariant(null)).toBe("Normal");
  });

  it("setNameOptions keeps EN, JA and unlabelled sets, dedupes and preserves order", () => {
    const sets = [
      { name: "Newest JA", language: "ja" },
      { name: "Newest EN", language: "EN" },
      { name: "Unlabelled", language: "" },
      { name: "No language key" },
      { name: "German", language: "de" },
      { name: "Korean", language: "ko" },
      { name: "Chinese", language: "zh-tw" },
      { name: "Newest EN", language: "en" },
      { name: " Spaced ", language: " Japanese " },
      { name: "Jp code", language: "JP" },
      { name: "Full English", language: "English" },
      { name: "", language: "en" },
      null,
      "Base",
    ];
    expect(Trade.setNameOptions(sets)).toEqual([
      "Newest JA",
      "Newest EN",
      "Unlabelled",
      "No language key",
      "Spaced",
      "Jp code",
      "Full English",
    ]);
    expect(Trade.setNameOptions(null)).toEqual([]);
  });
});
