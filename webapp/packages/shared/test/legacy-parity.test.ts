// Property tests: the TypeScript port must agree with the Google Sheets logic it was ported from, kept in ./legacy.
import { createRequire } from "node:module";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { InventoryMovement } from "../src/index";
import * as S from "../src/index";

type LegacyModule = Readonly<Record<string, unknown>>;
type LegacyFn = (...args: unknown[]) => unknown;

const req = createRequire(import.meta.url);
const load = (name: string): LegacyModule => req(`./legacy/${name}.cjs`);
const legacy = {
  core: load("core"),
  pokewallet: load("pokewallet"),
  priceChecker: load("price-checker"),
  trade: load("trade"),
  inventory: load("inventory"),
};

function fn(mod: LegacyModule, name: string): LegacyFn {
  const f = mod[name];
  if (typeof f !== "function")
    throw new Error(`legacy ${name} is not a function`);
  return (...args) => Reflect.apply(f, mod, args);
}

type Outcome = { ok: unknown } | { error: string };
function outcome(run: () => unknown): Outcome {
  try {
    return { ok: run() };
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) };
  }
}

const RUNS = { numRuns: 300 };

function rowsOf(value: unknown): unknown[][] {
  if (
    !(
      Array.isArray(value) &&
      value.every((row): row is unknown[] => Array.isArray(row))
    )
  )
    throw new Error("expected a grid");
  return value;
}

describe("parity: computeInventory vs aggregateInventory + inventoryRows", () => {
  const NAMES = [
    "Booster Box",
    "Booster Pack",
    "Promo Card",
    "Charmander 038",
    "Mew 151",
    "Code Card",
  ];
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
  const SELL_HEADERS = [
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

  const name = fc.constantFrom(...NAMES);
  const qty = fc.integer({ min: 1, max: 50 });
  const cents = fc.integer({ min: 0, max: 500_000 }).map((c) => c / 100);
  const buy = fc.record({
    name,
    category: fc.constantFrom("", "SV1", "SV2a", "N/A"),
    qty,
    total: cents,
  });
  const sell = fc.record({ name, qty, total: cents });
  const conversion = fc
    .record({
      from: name,
      fromQty: fc.integer({ min: 1, max: 5 }),
      targets: fc.array(fc.record({ to: name, toQty: qty, cost: cents }), {
        minLength: 1,
        maxLength: 4,
      }),
    })
    .map((c) => ({ ...c, targets: c.targets.filter((t) => t.to !== c.from) }))
    .filter((c) => c.targets.length > 0);
  const ledger = fc.record({
    buys: fc.array(buy, { maxLength: 15 }),
    sells: fc.array(sell, { maxLength: 15 }),
    conversions: fc.array(conversion, { maxLength: 6 }),
  });
  type Ledger = typeof ledger extends fc.Arbitrary<infer T> ? T : never;

  const product = (n: string, category?: string) => ({
    id: S.normalizeKey(n),
    name: n,
    category,
  });

  function legacyRows(l: Ledger, convRows: unknown[][]): unknown {
    const buyGrid = [
      BUY_HEADERS,
      ...l.buys.map((b) => [
        "",
        "",
        b.name,
        b.category,
        b.qty,
        "",
        "",
        "",
        b.total,
        "",
      ]),
    ];
    const sellGrid = [
      SELL_HEADERS,
      ...l.sells.map((s) => [
        "",
        "",
        s.name,
        "",
        s.qty,
        "",
        "",
        "",
        s.total,
        "",
      ]),
    ];
    const convGrid = [S.CONVERSIONS_HEADERS, ...convRows];
    const items = fn(legacy.inventory, "aggregateInventory")(
      buyGrid,
      sellGrid,
      convGrid,
    );
    return fn(legacy.inventory, "inventoryRows")(items);
  }

  function portRows(l: Ledger, conversions: InventoryMovement[]): unknown[][] {
    const movements: InventoryMovement[] = [
      ...l.buys.map(
        (b): InventoryMovement => ({
          kind: "buy",
          product: product(b.name, b.category),
          quantity: b.qty,
          total: b.total,
        }),
      ),
      ...l.sells.map(
        (s): InventoryMovement => ({
          kind: "sell",
          product: product(s.name),
          quantity: s.qty,
          total: s.total,
        }),
      ),
      ...conversions,
    ];
    return S.computeInventory(movements).map((r) => [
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

  it("matches exactly (order, floats, -0) when each conversion has one target, as imported legacy rows do", () => {
    fc.assert(
      fc.property(ledger, (l) => {
        const lines = l.conversions.flatMap((c) =>
          c.targets.map((t) => ({ ...c, target: t })),
        );
        const convRows = lines.map((c) => [
          "2026-11-07",
          c.from,
          c.fromQty,
          c.target.to,
          c.target.toQty,
          c.target.cost,
          "",
          "",
        ]);
        const conversions = lines.map(
          (c): InventoryMovement => ({
            kind: "conversion",
            from: product(c.from),
            fromQty: c.fromQty,
            targets: [
              {
                product: product(c.target.to),
                toQty: c.target.toQty,
                costTransferred: c.target.cost,
              },
            ],
          }),
        );
        expect(portRows(l, conversions)).toEqual(legacyRows(l, convRows));
      }),
      RUNS,
    );
  });

  it("D1: a multi-target conversion differs only by taking fromQty from the source once", () => {
    fc.assert(
      fc.property(ledger, (l) => {
        const convRows = l.conversions.flatMap((c) =>
          c.targets.map((t) => [
            "",
            c.from,
            c.fromQty,
            t.to,
            t.toQty,
            t.cost,
            "",
            "",
          ]),
        );
        const conversions = l.conversions.map(
          (c): InventoryMovement => ({
            kind: "conversion",
            from: product(c.from),
            fromQty: c.fromQty,
            targets: c.targets.map((t) => ({
              product: product(t.to),
              toQty: t.toQty,
              costTransferred: t.cost,
            })),
          }),
        );
        const extraOut = new Map<string, number>();
        for (const c of l.conversions)
          extraOut.set(
            c.from,
            (extraOut.get(c.from) ?? 0) + c.fromQty * (c.targets.length - 1),
          );
        const expected = rowsOf(legacyRows(l, convRows)).map((row) => {
          const avgBuyCost = Number(row[3]);
          const stock = Number(row[2]) + (extraOut.get(String(row[0])) ?? 0);
          return [
            row[0],
            row[1],
            stock,
            avgBuyCost,
            stock * avgBuyCost,
            ...row.slice(5),
          ];
        });
        expect(portRows(l, conversions)).toEqual(expected);
      }),
      RUNS,
    );
  });
});

describe("parity: trade helpers", () => {
  const subType = fc.constantFrom(
    "Normal",
    "Holofoil",
    "Reverse Holofoil",
    " reverse HOLOFOIL ",
    "Default",
    "Unlimited",
    "1st Edition",
    "",
    "toString",
  );
  const market = fc.oneof(
    fc.constant(null),
    fc.integer({ min: 0, max: 1000 }),
    fc.double({ min: 0, max: 1000, noNaN: true }),
    fc.constant("3"),
  );
  const priceCard = fc
    .array(fc.tuple(subType, market), { maxLength: 5 })
    .map((prices) => ({
      tcgplayer: {
        url: "",
        prices: prices.map(([variant, m]) => ({ variant, market: m })),
      },
    }));
  const cardNumber = fc.oneof(
    fc.stringMatching(/^\d{1,4}$/),
    fc.stringMatching(/^\d{1,3} ?\/ ?\d{1,3}$/),
    fc.stringMatching(/^[A-Z]{1,3}-?[A-Z]? ?\d{1,3}$/),
    fc.constant(""),
  );

  it("padProductNumber and productName", () => {
    fc.assert(
      fc.property(
        cardNumber,
        fc.string({ maxLength: 20 }),
        (number, cardName) => {
          expect(S.padProductNumber(number)).toBe(
            fn(legacy.trade, "padProductNumber")(number),
          );
          const c = { name: cardName, number };
          // Intentional divergence: legacy appended the number even when the name already ended with it.
          const trimmedName = cardName.trim();
          const trimmedNumber = number.trim();
          if (
            trimmedNumber &&
            [trimmedNumber, S.padProductNumber(trimmedNumber)].some((n) =>
              trimmedName.endsWith(n),
            )
          )
            return;
          expect(S.productName(c)).toBe(fn(legacy.trade, "productName")(c));
        },
      ),
      RUNS,
    );
  });

  it("marketPriceForVariant, defaultVariant, hasMarketPrice and variantForSubType", () => {
    fc.assert(
      fc.property(priceCard, (c) => {
        for (const variant of S.VARIANTS) {
          expect(S.marketPriceForVariant(c, variant)).toBe(
            fn(legacy.trade, "marketPriceForVariant")(c, variant),
          );
        }
        expect(S.defaultVariant(c)).toBe(fn(legacy.trade, "defaultVariant")(c));
        expect(S.hasMarketPrice(c)).toBe(fn(legacy.trade, "hasMarketPrice")(c));
        for (const p of c.tcgplayer.prices)
          expect(S.variantForSubType(p.variant)).toBe(
            fn(legacy.trade, "variantForSubType")(p.variant),
          );
      }),
      RUNS,
    );
  });

  it("setNameOptions", () => {
    const set = fc.oneof(
      fc.record({
        name: fc.constantFrom("A", " B ", "C", "", "A"),
        language: fc.constantFrom(
          "en",
          "EN",
          "ja",
          "JP",
          "Japanese",
          "English",
          "",
          "de",
          "zh-tw",
        ),
      }),
      fc.record({ name: fc.constantFrom("D", "E") }),
      fc.constant(null),
      fc.constant("Base"),
    );
    fc.assert(
      fc.property(fc.array(set, { maxLength: 12 }), (sets) => {
        expect(S.setNameOptions(sets)).toEqual(
          fn(legacy.trade, "setNameOptions")(sets),
        );
      }),
      RUNS,
    );
  });

  it("validateTransaction returns the same value or the same message", () => {
    const tx = fc.record(
      {
        type: fc.constantFrom("BUY", "SELL", "GIFT", "buy"),
        name: fc.oneof(
          fc.string({ maxLength: 210 }),
          fc.constant(5),
          fc.constant(null),
        ),
        category: fc.oneof(
          fc.constantFrom("SV2a", "", "  "),
          fc.string({ maxLength: 5 }),
        ),
        variant: fc.constantFrom(...S.VARIANTS, "", "<b>", "holofoil"),
        quantity: fc.oneof(
          fc.constantFrom("2", "0", "-1", "1.5", "", "abc", "1e3", 2, 1e10),
        ),
        price: fc.oneof(
          fc.constantFrom("1.5", "", "NaN", ".5", 0, 1e9, 1e9 + 1),
        ),
        marketPrice: fc.constantFrom("", "3", "-3", null, 4),
        where: fc.oneof(fc.string({ maxLength: 5 }), fc.constant(7)),
        date: fc.constantFrom(
          "",
          "2026-11-07",
          "2026-02-30",
          "=NOW()",
          "11/7/2026",
        ),
        note: fc.string({ maxLength: 5 }),
      },
      { requiredKeys: ["type"] },
    );
    fc.assert(
      fc.property(fc.oneof(tx, fc.constant(null), fc.constant("x")), (data) => {
        expect(outcome(() => S.validateTransaction(data))).toEqual(
          outcome(() => fn(legacy.trade, "validateTransaction")(data)),
        );
      }),
      { numRuns: 1000 },
    );
  });
});

describe("parity: PokeWallet normalization and price helpers", () => {
  const text = fc.oneof(
    fc.constantFrom(
      "",
      "Pikachu",
      "Rare",
      "Common",
      "Trainer",
      "Pokemon",
      "010",
      "2",
      "062/088",
      "TG05",
    ),
    fc.string({ maxLength: 8 }),
  );
  const num = fc.oneof(
    fc.constant(null),
    fc.integer({ min: 0, max: 500 }),
    fc.constantFrom("1.25", "abc", "", "0"),
  );
  const rawPrice = fc.record(
    {
      sub_type_name: fc.constantFrom(
        "Normal",
        "Holofoil",
        "Reverse Holofoil",
        "1st Edition",
        "holofoil",
        "Promo",
        "",
        null,
      ),
      market_price: num,
      low_price: num,
      mid_price: num,
      high_price: num,
      direct_low_price: num,
      updated_at: fc.constantFrom(
        "2025-12-27T05:14:43.451818",
        "2025-12-16T04:00:00Z",
        "",
        "bad",
      ),
    },
    { requiredKeys: [] },
  );
  const rawCard = fc.record(
    {
      id: fc.oneof(
        fc.stringMatching(/^[a-z0-9-]{1,8}$/),
        fc.integer({ min: 0, max: 99 }),
        fc.constantFrom("", null),
      ),
      card_info: fc.oneof(
        fc.constant(null),
        fc.record(
          {
            name: text,
            clean_name: text,
            set_name: text,
            set_code: text,
            set_id: text,
            card_number: text,
            rarity: fc.constantFrom("Rare", "Common", "", "constructor"),
            card_type: fc.constantFrom("Pokemon", "Trainer", ""),
            product_type: fc.constantFrom("card", "sealed", "booster", null),
            variants: fc.array(
              fc.oneof(
                fc.constantFrom("Normal", "Holofoil"),
                fc.record({ name: fc.constantFrom("Reverse", "") }),
                fc.constant(null),
              ),
            ),
          },
          { requiredKeys: [] },
        ),
      ),
      tcgplayer: fc.oneof(
        fc.constant(null),
        fc.record({
          url: fc.constantFrom(
            "https://www.tcgplayer.com/product/1",
            "javascript:alert(1)",
            "https://evil.com",
            null,
          ),
          prices: fc.oneof(
            fc.array(fc.oneof(rawPrice, fc.constant(null)), { maxLength: 4 }),
            fc.constant(null),
          ),
        }),
      ),
    },
    { requiredKeys: ["id"] },
  );

  it("normalizeCard and normalizeCardList", () => {
    fc.assert(
      fc.property(
        fc.array(rawCard, { maxLength: 8 }),
        fc.integer({ min: 1, max: 5 }),
        (raws, page) => {
          for (const raw of raws)
            expect(S.normalizeCard(raw)).toEqual(
              fn(legacy.pokewallet, "normalizeCard")(raw),
            );
          const body = {
            results: raws,
            pagination: { page, total: raws.length * 3 },
          };
          expect(S.normalizeCardList(body, page, 2)).toEqual(
            fn(legacy.pokewallet, "normalizeCardList")(body, page, 2),
          );
        },
      ),
      RUNS,
    );
  });

  const filters = fc.record(
    {
      rarity: fc.constantFrom("", "Rare", "Common", " "),
      cardType: fc.constantFrom("", "Pokemon", "Trainer"),
      variant: fc.constantFrom("", "Normal", "Holofoil"),
      productType: fc.constantFrom("all", "card", "sealed", "CARD"),
      minPrice: fc.constantFrom("", "0", "5", "-1", "abc", 10, 7.239),
      maxPrice: fc.constantFrom("", "20", "0", 100, -0.01),
    },
    { requiredKeys: [] },
  );

  it("headlinePrice, facets, filterCards, sortCards and activeFilterTags", () => {
    fc.assert(
      fc.property(fc.array(rawCard, { maxLength: 10 }), filters, (raws, f) => {
        const cards = S.normalizeCardList({ results: raws }, 1, 100).cards;
        for (const c of cards) {
          expect(S.headlinePrice(c)).toEqual(
            fn(legacy.priceChecker, "headlinePrice")(c),
          );
          expect(S.hasPrices(c)).toBe(fn(legacy.priceChecker, "hasPrices")(c));
          const p = c.tcgplayer?.prices[0];
          expect(S.secondaryPriceLine(p)).toBe(
            fn(legacy.priceChecker, "secondaryPriceLine")(p),
          );
          expect(S.directLowLine(p)).toBe(
            fn(legacy.priceChecker, "directLowLine")(p),
          );
          expect(S.priceAsOfLine(p)).toBe(
            fn(legacy.priceChecker, "priceAsOfLine")(p),
          );
        }
        expect(S.facets(cards)).toEqual(
          fn(legacy.priceChecker, "facets")(cards),
        );
        expect(S.filterCards(cards, f)).toEqual(
          fn(legacy.priceChecker, "filterCards")(cards, f),
        );
        for (const key of S.SORT_KEYS)
          expect(S.sortCards(cards, key)).toEqual(
            fn(legacy.priceChecker, "sortCards")(cards, key),
          );
        expect(S.activeFilterTags(f)).toEqual(
          fn(legacy.priceChecker, "activeFilterTags")(f),
        );
      }),
      RUNS,
    );
  });

  it("naturalCompare, formatPrice, isQueryReady and isSafeHttpsUrl", () => {
    const numberish = fc.oneof(
      fc.stringMatching(/^[0-9a-zA-Z/ ]{0,8}$/),
      fc.string({ maxLength: 6 }),
    );
    const url = fc.oneof(
      fc.webUrl({ validSchemes: ["https", "http"] }),
      fc.constantFrom(
        "https://www.tcgplayer.com/x",
        "https://tcgplayer.com@evil.com",
        "https://a.tcgplayer.com:443/",
      ),
      fc.string({ maxLength: 30 }).map((s) => "https://" + s),
    );
    fc.assert(
      fc.property(
        numberish,
        numberish,
        fc.oneof(fc.double(), fc.string({ maxLength: 6 }), fc.constant(null)),
        url,
        (a, b, value, u) => {
          expect(Math.sign(S.naturalCompare(a, b))).toBe(
            Math.sign(Number(fn(legacy.priceChecker, "naturalCompare")(a, b))),
          );
          expect(S.formatPrice(value, "USD")).toBe(
            fn(legacy.priceChecker, "formatPrice")(value, "USD"),
          );
          expect(S.priceToClipboard(value)).toBe(
            fn(legacy.priceChecker, "priceToClipboard")(value),
          );
          expect(S.isQueryReady(a)).toBe(
            fn(legacy.priceChecker, "isQueryReady")(a),
          );
          expect(S.isSafeHttpsUrl(u)).toBe(
            fn(legacy.pokewallet, "isSafeHttpsUrl")(u),
          );
        },
      ),
      { numRuns: 1000 },
    );
  });

  it("cleanSeedText", () => {
    const suffix = fc.constantFrom(
      "",
      ...S.SEED_VARIANT_SUFFIXES.map((v) => ` (${v})`),
      " (HOLOFOIL)",
      " (Japanese)",
      "(Holofoil)",
      " ( Holofoil )",
    );
    const seed = fc
      .tuple(
        fc.string({ maxLength: 220 }),
        suffix,
        fc.constantFrom("", " ", "\n"),
      )
      .map(([s, x, end]) => s + x + end);
    fc.assert(
      fc.property(seed, (s) => {
        expect(outcome(() => S.cleanSeedText(s, s))).toEqual(
          outcome(() => fn(legacy.priceChecker, "cleanSeedText")(s, s)),
        );
      }),
      { numRuns: 1000 },
    );
  });

  it("parseReleaseDate, normalizeSets, parseQuota and errorForStatus", () => {
    const date = fc.oneof(
      fc
        .tuple(
          fc.integer({ min: 0, max: 33 }),
          fc.constantFrom("st", "nd", "rd", "th", ""),
          fc.constantFrom("March", "Sept.", "feb", "Marchy"),
          fc.constantFrom(", ", " "),
          fc.integer({ min: 1990, max: 2030 }),
        )
        .map(([d, ord, m, sep, y]) => `${d}${ord} ${m}${sep}${y}`),
      fc
        .tuple(
          fc.integer({ min: 1990, max: 2030 }),
          fc.integer({ min: 0, max: 13 }),
          fc.integer({ min: 0, max: 32 }),
        )
        .map(
          ([y, m, d]) =>
            `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`,
        ),
      fc.string({ maxLength: 10 }),
    );
    const set = fc.record(
      {
        set_id: fc.constantFrom("1", "2", "3", "abc", 4),
        name: fc.constantFrom("A", "B", ""),
        release_date: date,
      },
      { requiredKeys: [] },
    );
    const header = fc.oneof(
      fc.constantFrom("97", "0", "abc", "1.5"),
      fc.integer({ min: 0, max: 1000 }),
      fc.constant(["3", "4"]),
    );
    const headers = fc.record(
      {
        "X-RateLimit-Remaining-Hour": header,
        "x-ratelimit-remaining-day": header,
      },
      { requiredKeys: [] },
    );
    const status = fc.oneof(
      fc.constantFrom(0, 400, 401, 403, 404, 429, 500, 502, 503, 302),
      fc.integer({ min: 100, max: 599 }),
    );
    const quota = fc.oneof(
      fc.constant(null),
      fc.record({
        hour: fc.constantFrom(0, 5, null),
        day: fc.constantFrom(0, 5, null),
      }),
    );
    const legacyPath = String(legacy.pokewallet.API_KEY_MENU_PATH);
    fc.assert(
      fc.property(
        date,
        fc.array(set, { maxLength: 6 }),
        headers,
        status,
        fc.constantFrom(undefined, "7", "0", "x"),
        quota,
        (d, sets, h, st, retry, q) => {
          expect(S.parseReleaseDate(d)).toBe(
            fn(legacy.pokewallet, "parseReleaseDate")(d),
          );
          expect(S.normalizeSets({ data: sets })).toEqual(
            fn(legacy.pokewallet, "normalizeSets")({ data: sets }),
          );
          expect(S.parseQuota(h)).toEqual(
            fn(legacy.pokewallet, "parseQuota")(h),
          );
          const legacyMessage = String(
            fn(legacy.pokewallet, "errorForStatus")(st, retry, q),
          ).replace(legacyPath, S.API_KEY_MENU_PATH);
          expect(S.errorForStatus(st, retry, q)).toBe(legacyMessage);
        },
      ),
      RUNS,
    );
  });

  it("parseQuota also reads fetch Headers", () => {
    const headers = new Headers({
      "X-RateLimit-Remaining-Hour": "97",
      "X-RateLimit-Remaining-Day": "990",
    });
    expect(S.parseQuota(headers)).toEqual({ hour: 97, day: 990 });
    expect(S.parseQuota(new Headers())).toBeNull();
  });
});

describe("parity: core validation", () => {
  it("toNumber, readAmount, readText and readIsoDay", () => {
    const value = fc.oneof(
      fc.double(),
      fc.string({ maxLength: 8 }),
      fc.stringMatching(/^ ?[+-]?\d{0,4}\.?\d{0,3}(e[+-]?\d)? ?$/),
      fc.constantFrom(null, undefined, true, "1e9", "1000000001", {}),
    );
    fc.assert(
      fc.property(value, fc.boolean(), (v, required) => {
        expect(S.toNumber(v)).toBe(fn(legacy.core, "toNumber")(v));
        expect(outcome(() => S.readAmount(v, "X", required))).toEqual(
          outcome(() => fn(legacy.core, "readAmount")(v, "X", required)),
        );
        expect(outcome(() => S.readText(v, "T", 5, required))).toEqual(
          outcome(() => fn(legacy.core, "readText")(v, "T", 5, required)),
        );
        expect(outcome(() => S.readIsoDay(v, "Date"))).toEqual(
          outcome(() => fn(legacy.core, "readIsoDay")(v, "Date")),
        );
        expect(S.cellText(v)).toBe(fn(legacy.core, "cellText")(v));
      }),
      { numRuns: 1000 },
    );
  });

  it("detectColumns", () => {
    const cell = fc.constantFrom(
      "",
      "Date",
      "Where",
      "Product name",
      "Qty",
      "Price/Item",
      "Total",
      "Note",
      "Category",
      "x",
      5,
    );
    const grid = fc.array(fc.array(cell, { maxLength: 10 }), { maxLength: 18 });
    fc.assert(
      fc.property(grid, (g) => {
        expect(S.detectColumns(g, S.BUY_KEYWORDS)).toEqual(
          fn(legacy.core, "detectColumns")(g, legacy.trade.BUY_KEYWORDS),
        );
        expect(S.detectColumns(g, S.SELL_SCAN_KEYWORDS)).toEqual(
          fn(legacy.core, "detectColumns")(
            g,
            legacy.inventory.SELL_SCAN_KEYWORDS,
          ),
        );
      }),
      RUNS,
    );
  });
});
