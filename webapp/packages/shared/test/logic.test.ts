// Ported from the Google Sheets tool's tests with the same expected values.
import vm from "node:vm";
import { describe, expect, it } from "vitest";
import * as L from "../src/index";
import { card, legacyShape, priced, rawCard } from "./helpers";

describe("userError", () => {
  it("flags the error as user-safe", () => {
    const e = L.userError("boom");
    expect(e).toBeInstanceOf(Error);
    expect(e.message).toBe("boom");
    expect(e.isUserError).toBe(true);
    expect(L.isUserError(e)).toBe(true);
    expect(L.isUserError(new Error("x"))).toBe(false);
  });
});

describe("toNumber", () => {
  it.each([
    [1.5, 1.5],
    [0, 0],
    ["2.25", 2.25],
    ["  3 ", 3],
    ["", null],
    ["   ", null],
    ["abc", null],
    [NaN, null],
    [Infinity, null],
    ["Infinity", null],
    [null, null],
    [undefined, null],
    [true, null],
    [{}, null],
    [[], null],
    ["-1.5", -1.5],
    ["007", 7],
    [-Infinity, null],
    ["-Infinity", null],
    ["0x10", null],
    ["1e3", null],
    ["1E3", null],
    ["1.", null],
    [".5", null],
    ["+1", null],
    ["1,000", null],
    ["1 2", null],
    ["--1", null],
    ["0b1", null],
    ["0o7", null],
    ["1.5abc", null],
    ["\n4\t", 4],
  ])("%j -> %j", (input, expected) => {
    expect(L.toNumber(input)).toBe(expected);
  });
});

describe("foldText", () => {
  it("lowercases and strips diacritics", () => {
    expect(L.foldText("Pokémon FLABÉBÉ")).toBe("pokemon flabebe");
  });
  it("handles null, undefined and numbers", () => {
    expect(L.foldText(null)).toBe("");
    expect(L.foldText(undefined)).toBe("");
    expect(L.foldText(42)).toBe("42");
  });
});

describe("isSafeHttpsUrl", () => {
  it.each([
    ["https://www.tcgplayer.com/product/1?a=b", true],
    ["https://tcgplayer.com", true],
    ["https://shop.tcgplayer.com/x", true],
    ["https://a.b.tcgplayer.com/x", true],
    ["HTTPS://WWW.TCGPLAYER.COM/X", true],
    ["https://www.cardmarket.com/en/Pokemon/Products/Singles/x", false],
    ["https://cardmarket.com?x=1", false],
    ["https://cardmarket.com#frag", false],
    ["https://example.com", false],
    ["HTTPS://EXAMPLE.COM", false],
    ["https://eviltcgplayer.com/x", false],
    ["https://evilcardmarket.com", false],
    ["https://tcgplayer.com.evil.com/x", false],
    ["https://tcgplayer.co/x", false],
    ["https://tcgplayer.com@evil.com/x", false],
    ["https://user:pw@www.tcgplayer.com/x", false],
    ["https://evil.com/?r=tcgplayer.com", false],
    ["https://evil.com#.tcgplayer.com", false],
    ["https://www.tcgplayer.com:443/x", false],
    ["https://www.tcgplayer.com:8080", false],
    ["https://.tcgplayer.com.", false],
    ["http://www.tcgplayer.com/x", false],
    ["//www.tcgplayer.com/x", false],
    ["http://example.com", false],
    ["javascript:alert(1)", false],
    ['https://x.com/"onerror=1', false],
    ["https://x.com/'", false],
    ["https://x.com/<script>", false],
    ["https://x.com/a b", false],
    ["https://x.com\\evil", false],
    ["https://", false],
    ["", false],
    [null, false],
    [123, false],
  ])("%j -> %j", (url, expected) => {
    expect(L.isSafeHttpsUrl(url)).toBe(expected);
  });
  it("rejects URLs over 2048 chars", () => {
    const base = "https://www.tcgplayer.com/";
    expect(L.isSafeHttpsUrl(base + "a".repeat(2048 - base.length))).toBe(true);
    expect(L.isSafeHttpsUrl(base + "a".repeat(2049 - base.length))).toBe(false);
  });
});

describe("normalizeLang", () => {
  it.each([
    [undefined, ""],
    [null, ""],
    ["", ""],
    ["en", ""],
    ["EN", ""],
    ["ja", ""],
    [" de ", "de"],
    ["ZH-CN", "zh-cn"],
    ["zh-tw", "zh-tw"],
    ["id", "id"],
  ])("%j -> %j", (input, expected) => {
    expect(L.normalizeLang(input)).toBe(expected);
  });
  it("accepts every whitelisted option", () => {
    for (const { value } of L.LANGUAGE_OPTIONS)
      expect(L.normalizeLang(value)).toBe(value);
    expect(
      L.LANGUAGE_OPTIONS.map((o) => o.value)
        .filter(Boolean)
        .sort(),
    ).toEqual([
      "de",
      "es",
      "fr",
      "id",
      "it",
      "ko",
      "pt",
      "th",
      "zh-cn",
      "zh-tw",
    ]);
  });
  it.each(["xx", "zh", "en-US", "de&x=1", "jp"])("rejects %j", (input) => {
    expect(() => L.normalizeLang(input)).toThrow("Unsupported language.");
  });
});

describe("normalizePage", () => {
  it.each([
    [undefined, 1],
    [null, 1],
    ["", 1],
    [1, 1],
    ["2", 2],
    [1000, 1000],
  ])("%j -> %j", (input, expected) => {
    expect(L.normalizePage(input)).toBe(expected);
  });
  it.each([0, -1, 1001, 1.5, "abc", "1e9", true, NaN, Infinity])(
    "rejects %j",
    (input) => {
      expect(() => L.normalizePage(input)).toThrow("Invalid page number.");
    },
  );
});

describe("normalizeSetId", () => {
  it("accepts digits as string or number and trims", () => {
    expect(L.normalizeSetId("23237")).toBe("23237");
    expect(L.normalizeSetId(23237)).toBe("23237");
    expect(L.normalizeSetId(" 1 ")).toBe("1");
    expect(L.normalizeSetId("1".repeat(12))).toBe("1".repeat(12));
  });
  it.each(["", null, "abc", "12a", "../1", "1".repeat(13), "-1", "1.5"])(
    "rejects %j",
    (input) => {
      expect(() => L.normalizeSetId(input)).toThrow("Invalid set.");
    },
  );
});

describe("normalizeCardId", () => {
  it("accepts letters, digits, _ and -", () => {
    expect(L.normalizeCardId(" ab_C-12 ")).toBe("ab_C-12");
    expect(L.normalizeCardId("a".repeat(128))).toHaveLength(128);
  });
  it.each(["", null, "../x", "a/b", "a b", "a?b", "a%2F", "a".repeat(129)])(
    "rejects %j",
    (input) => {
      expect(() => L.normalizeCardId(input)).toThrow("Invalid card id.");
    },
  );
});

describe("normalizeQuery / isQueryReady", () => {
  it("collapses whitespace", () => {
    expect(L.normalizeQuery("  Meowth \n  ex\t062/088 ")).toBe(
      "Meowth ex 062/088",
    );
  });
  it("rejects empty and over-long queries", () => {
    expect(() => L.normalizeQuery("   ")).toThrow(
      "Enter something to search for.",
    );
    expect(() => L.normalizeQuery(null)).toThrow(
      "Enter something to search for.",
    );
    expect(L.normalizeQuery("a".repeat(200))).toHaveLength(200);
    expect(() => L.normalizeQuery("a".repeat(201))).toThrow(
      "Search text is too long.",
    );
  });
  it("isQueryReady requires 3 trimmed chars", () => {
    expect(L.isQueryReady("ab")).toBe(false);
    expect(L.isQueryReady("  ab  ")).toBe(false);
    expect(L.isQueryReady("abc")).toBe(true);
    expect(L.isQueryReady(null)).toBe(false);
  });
});

describe("buildQueryString", () => {
  it("skips empty values, keeps 0 and encodes", () => {
    expect(
      L.buildQueryString({ q: "a b&c", page: 0, x: "", y: null, z: undefined }),
    ).toBe("?q=a%20b%26c&page=0");
  });
  it("returns empty string with no params", () => {
    expect(L.buildQueryString({})).toBe("");
  });
});

describe("URL builders", () => {
  it("searchUrl validates and omits default lang", () => {
    expect(L.searchUrl(" Meowth  ex ", undefined, "en")).toBe(
      "https://api.pokewallet.io/search?q=Meowth%20ex&page=1&limit=100",
    );
    expect(L.searchUrl("148/165", 2, "de")).toBe(
      "https://api.pokewallet.io/search?q=148%2F165&page=2&limit=100&lang=de",
    );
    expect(() => L.searchUrl("x", 0)).toThrow();
    expect(() => L.searchUrl("x", 1, "xx")).toThrow();
  });
  it("setsUrl", () => {
    expect(L.setsUrl()).toBe("https://api.pokewallet.io/sets");
  });
  it("setCardsUrl", () => {
    expect(L.setCardsUrl("23237", 3, "fr")).toBe(
      "https://api.pokewallet.io/sets/23237?page=3&limit=200&lang=fr",
    );
    expect(() => L.setCardsUrl("../cards", 1)).toThrow("Invalid set.");
  });
  it("cardUrl and imageUrl", () => {
    expect(L.cardUrl("abc", "")).toBe("https://api.pokewallet.io/cards/abc");
    expect(L.cardUrl("abc", "ko")).toBe(
      "https://api.pokewallet.io/cards/abc?lang=ko",
    );
    expect(L.imageUrl("abc")).toBe(
      "https://api.pokewallet.io/images/abc?size=low",
    );
    expect(() => L.cardUrl("a/b")).toThrow();
    expect(() => L.imageUrl("")).toThrow();
  });
});

describe("normalizeCard", () => {
  it("maps the API shape", () => {
    const c = card({
      card_info: {
        variants: [
          "Normal",
          { name: "Holofoil" },
          { sub_type_name: "Reverse" },
          null,
          5,
        ],
      },
    });
    expect(c).toMatchObject({
      id: "pk-meowth-062",
      name: "Meowth ex",
      setName: "Pokemon Card 151",
      setCode: "SV2a",
      setId: "23237",
      number: "062/088",
      rarity: "Double Rare",
      cardType: "Pokemon",
      productType: "card",
      variants: ["Normal", "Holofoil", "Reverse"],
    });
    expect(c?.tcgplayer?.url).toBe("https://www.tcgplayer.com/product/1");
    expect(c?.tcgplayer?.prices[0]).toEqual({
      variant: "Holofoil",
      market: 2.5,
      low: 1,
      mid: 2,
      high: 5,
      directLow: null,
      updatedAt: "",
    });
    expect(c).not.toHaveProperty("cardmarket");
  });
  it("returns null for unusable input", () => {
    for (const bad of [null, undefined, "x", [], {}, { id: null }, { id: "" }])
      expect(L.normalizeCard(bad)).toBeNull();
  });
  it("is null-safe for every nested field", () => {
    const c = L.normalizeCard({
      id: 7,
      card_info: null,
      tcgplayer: { url: null, prices: null },
      cardmarket: { prices: [null, "x"] },
    });
    expect(c).toEqual({
      id: "7",
      name: "",
      setName: "",
      setCode: "",
      setId: "",
      number: "",
      rarity: "",
      cardType: "",
      productType: "card",
      variants: [],
      tcgplayer: { url: "", prices: [] },
    });
    const bare = L.normalizeCard({ id: "x" });
    expect(bare?.tcgplayer).toBeNull();
  });
  it("strips unsafe URLs, falls back to clean_name and defaults variants", () => {
    const c = L.normalizeCard({
      id: "x",
      card_info: { clean_name: "Clean", product_type: "sealed" },
      tcgplayer: {
        url: "javascript:alert(1)",
        prices: [{ sub_type_name: null, market_price: "abc" }],
      },
      cardmarket: {
        product_url: "http://insecure",
        prices: [{ variant_type: "" }],
      },
    });
    expect(c?.name).toBe("Clean");
    expect(c?.productType).toBe("sealed");
    expect(c?.tcgplayer?.url).toBe("");
    expect(c?.tcgplayer?.prices[0]).toMatchObject({
      variant: "Default",
      market: null,
    });
  });
  it("drops Cardmarket entirely, even when it is the only price source", () => {
    const c = card({ id: "cm", tcgplayer: undefined });
    expect(c).not.toHaveProperty("cardmarket");
    expect(c?.tcgplayer).toBeNull();
    expect(JSON.stringify(c)).not.toMatch(/cardmarket|avg|trend/i);
    expect(L.hasPrices(c)).toBe(false);
    expect(L.headlinePrice(c)).toBeNull();
  });
  it("maps direct_low_price to directLow", () => {
    const c = card({
      tcgplayer: {
        url: "",
        prices: [{ sub_type_name: "Normal", direct_low_price: "1.25" }],
      },
    });
    expect(c?.tcgplayer?.prices[0]).toMatchObject({
      market: null,
      directLow: 1.25,
    });
    expect(L.hasPrices(c)).toBe(true);
  });
  it("treats unknown product types as card", () => {
    expect(card({ card_info: { product_type: "booster" } }).productType).toBe(
      "card",
    );
    expect(card({ card_info: { product_type: null } }).productType).toBe(
      "card",
    );
  });
});

describe("normalizeCardResponse", () => {
  it("accepts bare card and {data: card}", () => {
    expect(L.normalizeCardResponse(rawCard()).id).toBe("pk-meowth-062");
    expect(L.normalizeCardResponse({ data: rawCard() }).id).toBe(
      "pk-meowth-062",
    );
  });
  it.each([null, {}, { data: null }, { data: {} }, []])(
    "throws Card not found for %j",
    (json) => {
      expect(() => L.normalizeCardResponse(json)).toThrow("Card not found.");
    },
  );
});

describe("normalizeCardList", () => {
  it("reads data + pagination and dedupes ids", () => {
    const list = L.normalizeCardList(
      {
        data: [rawCard(), rawCard(), rawCard({ id: "b" }), null, { id: "" }],
        pagination: { page: 2, total: 250, total_pages: 3 },
      },
      2,
      100,
    );
    expect(list.cards.map((c) => c.id)).toEqual(["pk-meowth-062", "b"]);
    expect(list).toMatchObject({
      page: 2,
      total: 250,
      totalPages: 3,
      hasMore: true,
    });
  });
  it("keeps cards whose ids collide with Object.prototype keys and still dedupes real duplicates", () => {
    const list = L.normalizeCardList(
      {
        results: [
          rawCard({ id: "constructor" }),
          rawCard({ id: "__proto__" }),
          rawCard({ id: "toString" }),
          rawCard(),
          rawCard(),
          rawCard({ id: "constructor" }),
        ],
      },
      1,
      100,
    );
    expect(list.cards.map((c) => c.id)).toEqual([
      "constructor",
      "__proto__",
      "toString",
      "pk-meowth-062",
    ]);
  });
  it("derives totalPages from total/limit and reads top-level total", () => {
    expect(L.normalizeCardList({ data: [], total: 201 }, 1, 100)).toMatchObject(
      { total: 201, totalPages: 3, hasMore: true },
    );
    expect(
      L.normalizeCardList(
        { data: [], pagination: { page: 3, total: 201 } },
        3,
        100,
      ).hasMore,
    ).toBe(false);
  });
  it("reads the real /search shape from results", () => {
    const list = L.normalizeCardList(
      {
        query: "x",
        results: [rawCard()],
        pagination: { page: 1, limit: 100, total: 1, total_pages: 1 },
        metadata: {},
      },
      1,
      100,
    );
    expect(list).toMatchObject({
      page: 1,
      total: 1,
      totalPages: 1,
      hasMore: false,
    });
    expect(list.cards.map((c) => c.id)).toEqual(["pk-meowth-062"]);
  });
  it("prefers results over data over cards", () => {
    const pick = (json: unknown) =>
      L.normalizeCardList(json, 1, 100).cards.map((c) => c.id);
    expect(
      pick({
        results: [rawCard({ id: "r" })],
        data: [rawCard({ id: "d" })],
        cards: [rawCard({ id: "c" })],
      }),
    ).toEqual(["r"]);
    expect(
      pick({ data: [rawCard({ id: "d" })], cards: [rawCard({ id: "c" })] }),
    ).toEqual(["d"]);
    expect(pick({ results: [], data: [rawCard({ id: "d" })] })).toEqual(["d"]);
  });
  it("reads the real /sets/:id shape without pagination", () => {
    const list = L.normalizeCardList(
      { success: true, set: { set_id: "1", name: "Base" }, cards: [rawCard()] },
      3,
      200,
    );
    expect(list).toEqual({
      cards: [card()],
      page: 3,
      total: null,
      totalPages: null,
      hasMore: false,
    });
  });
  it.each([true, 1, "yes", { sets: [] }])(
    "throws a fixed userError for disambiguation %j",
    (flag) => {
      const json = {
        disambiguation: flag,
        message: "Several sets use SV2a: <script>alert(1)</script>",
        matches: [{ set_id: "1", name: "Leaky Set Name", set_code: "SV2a" }],
        results: [rawCard()],
      };
      let err: Error | undefined;
      try {
        L.normalizeCardList(json, 1, 100);
      } catch (e) {
        err = e instanceof Error ? e : undefined;
      }
      expect(err).toBeDefined();
      expect(err?.message).toBe(
        "That set code matches several sets. Pick the set from the Set dropdown instead.",
      );
      expect(err?.message).not.toMatch(/script|Leaky|SV2a/);
      expect(L.isUserError(err)).toBe(true);
      expect(() =>
        L.normalizeCardList({ ...json, results: [] }, 1, 100),
      ).toThrow(err?.message ?? "");
    },
  );
  it.each([false, 0, "", null])("ignores a falsy disambiguation %j", (flag) => {
    expect(
      L.normalizeCardList(
        { disambiguation: flag, results: [rawCard()] },
        1,
        100,
      ).cards,
    ).toHaveLength(1);
  });
  it("accepts a bare array or {cards}", () => {
    expect(L.normalizeCardList([rawCard()], 1, 100).cards).toHaveLength(1);
    expect(
      L.normalizeCardList({ cards: [rawCard()] }, 1, 100).cards,
    ).toHaveLength(1);
  });
  it("guesses hasMore from a full page when paging is unknown", () => {
    const full = Array.from({ length: 2 }, (_, i) => rawCard({ id: "c" + i }));
    expect(L.normalizeCardList(full, 1, 2).hasMore).toBe(true);
    expect(L.normalizeCardList(full, 1, 3).hasMore).toBe(false);
    expect(L.normalizeCardList(full, 1).hasMore).toBe(false);
  });
  it("is safe for junk input", () => {
    for (const junk of [null, undefined, "x", 5, { data: "x" }]) {
      expect(L.normalizeCardList(junk, undefined, 100)).toEqual({
        cards: [],
        page: 1,
        total: null,
        totalPages: null,
        hasMore: false,
      });
    }
  });
});

describe("parseReleaseDate", () => {
  it.each([
    ["28th March, 2025", 20250328],
    ["16th June, 2023", 20230616],
    ["8th May, 2013", 20130508],
    ["1st January, 2000", 20000101],
    ["2nd Feb, 2001", 20010202],
    ["3rd Sep 2022", 20220903],
    ["9 Sept, 2022", 20220909],
    ["9 sept. 2022", 20220909],
    ["31st DECEMBER, 1999", 19991231],
    ["  9th January, 1999  ", 19990109],
    ["2025-03-28", 20250328],
    ["1999-01-09", 19990109],
  ])("%j -> %i", (text, expected) => {
    expect(L.parseReleaseDate(text)).toBe(expected);
  });
  it.each([
    null,
    undefined,
    "",
    "TBA",
    "garbage",
    "March 28, 2025",
    "28th Marchy, 2025",
    "28th toString, 2025",
    "28th constructor, 2025",
    "0th March, 2025",
    "32nd March, 2025",
    "2025-13-01",
    "2025-00-10",
    "2025-03-00",
    "2025-03-32",
    "2025-3-28",
    "2025-03-28T00:00:00Z",
    "28th March, 25",
    20250328,
    {},
  ])("%j -> null", (value) => {
    expect(L.parseReleaseDate(value)).toBeNull();
  });
});

describe("normalizeSets / setLabel", () => {
  it("sorts real text dates newest first with undated sets last by name", () => {
    const sets = L.normalizeSets({
      data: [
        { set_id: "10", name: "Zeta Undated" },
        {
          set_id: "11",
          name: "Journey Together",
          release_date: "28th March, 2025",
        },
        { set_id: "12", name: "Alpha Undated", release_date: "TBA" },
        { set_id: "13", name: "Obsidian Flames", release_date: "2023-08-11" },
        { set_id: "14", name: "Pokemon 151", release_date: "16th June, 2023" },
        {
          set_id: "15",
          name: "Dragons Exalted",
          release_date: "8th May, 2013",
        },
        { set_id: "16", name: "Mid Undated", release_date: null },
      ],
    });
    expect(sets.map((s) => s.name)).toEqual([
      "Journey Together",
      "Obsidian Flames",
      "Pokemon 151",
      "Dragons Exalted",
      "Alpha Undated",
      "Mid Undated",
      "Zeta Undated",
    ]);
    expect(sets[0].releaseDate).toBe("28th March, 2025");
  });
  it("regression: live /sets order is chronological, not lexical", () => {
    const sets = L.normalizeSets({
      data: [
        {
          set_id: "1",
          name: "Lost Origin",
          release_date: "9th September, 2022",
        },
        {
          set_id: "2",
          name: "HeartGold Collection",
          release_date: "4th December, 2009",
        },
        { set_id: "3", name: "Dark Explorers", release_date: "9th May, 2012" },
        { set_id: "4", name: "Paldea Evolved", release_date: "9th June, 2023" },
        { set_id: "5", name: "Base Set", release_date: "9th January, 1999" },
      ],
    });
    expect(sets.map((s) => s.name)).toEqual([
      "Paldea Evolved",
      "Lost Origin",
      "Dark Explorers",
      "HeartGold Collection",
      "Base Set",
    ]);
  });
  it("filters invalid sets and sorts newest first then by name", () => {
    const sets = L.normalizeSets({
      data: [
        { set_id: "1", name: "Old", release_date: "1999-01-09" },
        {
          set_id: "3",
          name: "B New",
          set_code: "BN",
          release_date: "2024-05-01",
          card_count: "120",
        },
        { set_id: "2", name: "A New", release_date: "2024-05-01" },
        { set_id: "abc", name: "Bad id" },
        { set_id: "4", name: "" },
        { set_id: "5", name: "Undated" },
        null,
      ],
    });
    expect(sets.map((s) => s.id)).toEqual(["2", "3", "1", "5"]);
    expect(sets[1]).toEqual({
      id: "3",
      name: "B New",
      code: "BN",
      language: "",
      releaseDate: "2024-05-01",
      cardCount: 120,
    });
  });
  it("accepts a bare array and junk", () => {
    expect(L.normalizeSets([{ set_id: 9, name: "N" }])).toHaveLength(1);
    expect(L.normalizeSets(null)).toEqual([]);
    expect(L.normalizeSets({ data: null })).toEqual([]);
  });
  it("setLabel", () => {
    expect(L.setLabel({ name: "Base", code: "BS", language: "en" })).toBe(
      "Base (BS) · en",
    );
    expect(L.setLabel({ name: "Base", code: "", language: "" })).toBe("Base");
  });
});

describe("hasPrices", () => {
  it("true for any TCGplayer value, ignoring Cardmarket", () => {
    expect(L.hasPrices(card())).toBe(true);
    expect(
      L.hasPrices({
        tcgplayer: {
          prices: [{ market: null, low: 1, mid: null, high: null }],
        },
      }),
    ).toBe(true);
    expect(
      L.hasPrices({
        tcgplayer: {
          prices: [
            { market: null, low: null, mid: null, high: null, directLow: 1 },
          ],
        },
      }),
    ).toBe(true);
    expect(
      L.hasPrices(
        legacyShape({ tcgplayer: null, cardmarket: { prices: [{}] } }),
      ),
    ).toBe(false);
  });
  it("treats undefined price fields as missing", () => {
    expect(L.hasPrices({ tcgplayer: { prices: [{}] } })).toBe(false);
    expect(L.hasPrices({ tcgplayer: { prices: [{ directLow: 0 }] } })).toBe(
      true,
    );
  });
  it("false when nothing priced, and null-safe", () => {
    expect(
      L.hasPrices(
        legacyShape({
          tcgplayer: {
            prices: [{ market: null, low: null, mid: null, high: null }],
          },
          cardmarket: { prices: [] },
        }),
      ),
    ).toBe(false);
    expect(
      L.hasPrices(legacyShape({ tcgplayer: null, cardmarket: null })),
    ).toBe(false);
    expect(L.hasPrices(null)).toBe(false);
  });
});

describe("headlinePrice", () => {
  it("treats an undefined market price as missing", () => {
    expect(
      L.headlinePrice({
        tcgplayer: { prices: [{ variant: "Normal", low: 1 }] },
      }),
    ).toBeNull();
    expect(
      L.headlinePrice({
        tcgplayer: {
          prices: [{ variant: "Normal" }, { variant: "Holofoil", market: 4 }],
        },
      }),
    ).toEqual({ variant: "Holofoil", value: 4 });
  });
  it("uses variant priority, case-insensitively", () => {
    const c = priced("x", [
      ["Reverse Holofoil", 3],
      ["holofoil", 2],
      ["Normal", null],
    ]);
    expect(L.headlinePrice(c)).toEqual({ variant: "holofoil", value: 2 });
    expect(
      L.headlinePrice(
        priced("x", [
          ["Holofoil", 2],
          ["Normal", 1],
        ]),
      ),
    ).toEqual({ variant: "Normal", value: 1 });
  });
  it("falls back to the first market price for unlisted variants", () => {
    expect(
      L.headlinePrice(
        priced("x", [
          ["Weird", null],
          ["Promo", 9],
          ["Other", 1],
        ]),
      ),
    ).toEqual({ variant: "Promo", value: 9 });
  });
  it("keeps a 0 market price", () => {
    expect(L.headlinePrice(priced("x", [["Normal", 0]]))).toEqual({
      variant: "Normal",
      value: 0,
    });
  });
  it("ignores Cardmarket and returns null when no market price", () => {
    expect(
      L.headlinePrice(
        legacyShape({ tcgplayer: null, cardmarket: { prices: [{ avg: 5 }] } }),
      ),
    ).toBeNull();
    expect(L.headlinePrice(priced("x", [["Normal", null]]))).toBeNull();
    expect(L.headlinePrice(null)).toBeNull();
  });
});

describe("cardVariantNames / facets", () => {
  it("lists variants that have a TCGplayer value, else listed variants", () => {
    expect(
      L.cardVariantNames(
        priced("x", [
          ["Normal", null],
          ["Holofoil", 2],
        ]),
      ),
    ).toEqual(["Holofoil"]);
    expect(
      L.cardVariantNames({ tcgplayer: null, variants: ["Normal"] }),
    ).toEqual(["Normal"]);
    expect(L.cardVariantNames(null)).toEqual([]);
  });
  it("facets returns sorted distinct non-empty values", () => {
    const cards = [
      priced("a", [["Normal", 1]], {
        card: { rarity: "Rare", cardType: "Pokemon" },
      }),
      priced(
        "b",
        [
          ["Holofoil", 2],
          ["Normal", 1],
        ],
        { card: { rarity: "Common", cardType: "" } },
      ),
      priced("c", [], {
        card: {
          rarity: "Rare",
          cardType: "Trainer",
          variants: ["Reverse Holofoil"],
        },
      }),
    ];
    expect(L.facets(cards)).toEqual({
      rarities: ["Common", "Rare"],
      cardTypes: ["Pokemon", "Trainer"],
      variants: ["Holofoil", "Normal", "Reverse Holofoil"],
    });
    expect(L.facets(null)).toEqual({
      rarities: [],
      cardTypes: [],
      variants: [],
    });
  });
  it("facets keeps values that collide with Object.prototype keys", () => {
    const cards = [
      priced("a", [["constructor", 1]], {
        card: { rarity: "constructor", cardType: "__proto__" },
      }),
      priced("b", [["hasOwnProperty", 1]], {
        card: { rarity: "constructor", cardType: "toString" },
      }),
    ];
    expect(L.facets(cards)).toEqual({
      rarities: ["constructor"],
      cardTypes: ["__proto__", "toString"],
      variants: ["constructor", "hasOwnProperty"],
    });
  });
});

describe("filterCards", () => {
  const a = priced("a", [["Normal", 1]], {
    card: { rarity: "Common", cardType: "Pokemon", productType: "card" },
  });
  const b = priced("b", [["Holofoil", 10]], {
    card: { rarity: "Rare", cardType: "Trainer", productType: "card" },
  });
  const s = priced("s", [["Normal", 100]], {
    card: { rarity: "", cardType: "", productType: "sealed" },
  });
  const n = priced("n", [], {
    card: {
      rarity: "Rare",
      cardType: "Pokemon",
      productType: "card",
      variants: ["Normal"],
    },
  });
  const all = [a, b, s, n];
  const ids = (filters?: L.CardFilters) =>
    L.filterCards(all, filters).map((c) => c.id);

  it("no / empty filters keep everything (product default all)", () => {
    expect(ids()).toEqual(["a", "b", "s", "n"]);
    expect(
      ids({
        productType: "all",
        rarity: "",
        cardType: "",
        variant: "",
        minPrice: "",
        maxPrice: "",
      }),
    ).toEqual(["a", "b", "s", "n"]);
  });
  it("filters by product type", () => {
    expect(ids({ productType: "card" })).toEqual(["a", "b", "n"]);
    expect(ids({ productType: "sealed" })).toEqual(["s"]);
  });
  it("filters by rarity and card type exactly", () => {
    expect(ids({ rarity: "Rare" })).toEqual(["b", "n"]);
    expect(ids({ cardType: "Pokemon", rarity: "Rare" })).toEqual(["n"]);
    expect(ids({ rarity: "rare" })).toEqual([]);
  });
  it("filters by variant with a price", () => {
    expect(ids({ variant: "Holofoil" })).toEqual(["b"]);
    // Unpriced cards (e.g. set browse) fall back to their listed variants.
    expect(ids({ variant: "Normal" })).toEqual(["a", "s", "n"]);
  });
  it("filters by inclusive headline price range and drops unpriced cards", () => {
    expect(ids({ minPrice: 1, maxPrice: 10 })).toEqual(["a", "b"]);
    expect(ids({ minPrice: "10" })).toEqual(["b", "s"]);
    expect(ids({ maxPrice: 0.5 })).toEqual([]);
    expect(ids({ minPrice: 50, maxPrice: 5 })).toEqual([]);
    expect(ids({ minPrice: "abc" })).toEqual(["a", "b", "s", "n"]);
  });
  it("tolerates junk input", () => {
    expect(L.filterCards(null, {})).toEqual([]);
  });
});

describe("activeFilterTags", () => {
  it("lists active client filters in panel order and skips defaults", () => {
    expect(
      L.activeFilterTags({
        rarity: "",
        cardType: "",
        variant: "",
        productType: "all",
        minPrice: "",
        maxPrice: "",
      }),
    ).toEqual([]);
    expect(L.activeFilterTags()).toEqual([]);
    expect(
      L.activeFilterTags({
        rarity: "Rare",
        cardType: "Trainer",
        variant: "Holofoil",
        productType: "sealed",
        minPrice: "5",
        maxPrice: "20",
      }),
    ).toEqual([
      { key: "rarity", label: "Rare" },
      { key: "cardType", label: "Trainer" },
      { key: "variant", label: "Holofoil" },
      { key: "productType", label: "Sealed only" },
      { key: "minPrice", label: "Min $5.00" },
      { key: "maxPrice", label: "Max $20.00" },
    ]);
    expect(
      L.activeFilterTags({
        productType: "card",
        minPrice: "abc",
        maxPrice: "-1",
      }),
    ).toEqual([{ key: "productType", label: "Cards only" }]);
  });

  it("formats numeric strings, numbers and zero as USD price tags", () => {
    expect(L.activeFilterTags({ minPrice: "0", maxPrice: 0 })).toEqual([
      { key: "minPrice", label: "Min $0.00" },
      { key: "maxPrice", label: "Max $0.00" },
    ]);
    expect(L.activeFilterTags({ minPrice: " 5 ", maxPrice: "12.5" })).toEqual([
      { key: "minPrice", label: "Min $5.00" },
      { key: "maxPrice", label: "Max $12.50" },
    ]);
    expect(L.activeFilterTags({ minPrice: 7.239 })).toEqual([
      { key: "minPrice", label: "Min $7.24" },
    ]);
  });

  it.each([
    ["empty string", ""],
    ["whitespace", "   "],
    ["negative", -0.01],
    ["negative string", "-5"],
    ["text", "5 dollars"],
    ["exponent", "1e3"],
    ["NaN", NaN],
    ["Infinity", Infinity],
    ["null", null],
    ["boolean", true],
    ["object", {}],
  ])("skips a %s min/max price", (_name, value) => {
    expect(L.activeFilterTags({ minPrice: value, maxPrice: value })).toEqual(
      [],
    );
  });

  it("labels selects with their value and ignores unknown product types", () => {
    expect(L.activeFilterTags({ productType: "CARD" })).toEqual([]);
    expect(L.activeFilterTags({ productType: "booster" })).toEqual([]);
    expect(
      L.activeFilterTags({ rarity: null, cardType: undefined, variant: "" }),
    ).toEqual([]);
    expect(L.activeFilterTags({ rarity: 5 })).toEqual([
      { key: "rarity", label: "5" },
    ]);
    // Whitespace is still an active filterCards criterion, so it keeps a removable tag.
    expect(L.activeFilterTags({ variant: " " })).toEqual([
      { key: "variant", label: " " },
    ]);
    expect(
      L.filterCards([{ name: "x", rarity: "Rare" }], { variant: " " }),
    ).toEqual([]);
  });

  it("agrees with filterCards: a negative bound keeps unpriced cards and yields no tag", () => {
    const unpriced = { id: "u", name: "Unpriced", tcgplayer: { prices: [] } };
    const priced = {
      id: "p",
      name: "Priced",
      tcgplayer: { prices: [{ variant: "Normal", market: 3 }] },
    };
    for (const filters of [
      { minPrice: "-1" },
      { maxPrice: "-1" },
      { minPrice: -1, maxPrice: "-0.5" },
    ]) {
      expect(L.filterCards([unpriced, priced], filters)).toEqual([
        unpriced,
        priced,
      ]);
      expect(L.activeFilterTags(filters)).toEqual([]);
    }
    expect(L.filterCards([unpriced, priced], { minPrice: "0" })).toEqual([
      priced,
    ]);
    expect(L.activeFilterTags({ minPrice: "0" })).toEqual([
      { key: "minPrice", label: "Min $0.00" },
    ]);
  });

  it("never tags set, language or sort", () => {
    expect(
      L.activeFilterTags({
        set: "sv1",
        setId: "sv1",
        language: "ja",
        lang: "ja",
        sort: "price-desc",
      }),
    ).toEqual([]);
  });

  it.each([[null], [undefined], ["rarity"], [42], [true], [[]], [["Rare"]]])(
    "returns [] for non-object input %j",
    (input) => {
      expect(L.activeFilterTags(input)).toEqual([]);
    },
  );
});

describe("naturalCompare", () => {
  it("orders card numbers naturally", () => {
    const input = [
      "062/088",
      "010a",
      "2",
      "011",
      "010",
      "10",
      "TG05",
      "TG10",
      "tg2",
      "",
    ];
    expect(input.slice().sort(L.naturalCompare)).toEqual([
      "",
      "2",
      "010",
      "10",
      "010a",
      "011",
      "062/088",
      "tg2",
      "TG05",
      "TG10",
    ]);
  });
  it("is symmetric and handles null", () => {
    expect(L.naturalCompare("2", "10")).toBe(-1);
    expect(L.naturalCompare("10", "2")).toBe(1);
    expect(L.naturalCompare("010a", "010a")).toBe(0);
    expect(L.naturalCompare(null, "1")).toBeLessThan(0);
    expect(L.naturalCompare("062/088", "062/100")).toBe(-1);
  });
});

describe("sortCards", () => {
  const c1 = priced("Pikachu", [["Normal", 5]], { card: { number: "010a" } });
  const c2 = priced("Abra", [["Normal", 1]], { card: { number: "2" } });
  const c3 = priced("Zubat", [], { card: { number: "010" } });
  const c4 = priced("Bulbasaur", [["Normal", 5]], {
    card: { number: "062/088" },
  });
  const list = [c1, c2, c3, c4];
  const names = (key?: string) => L.sortCards(list, key).map((c) => c.name);

  it("relevance / unknown keeps order and returns a copy", () => {
    const out = L.sortCards(list, "relevance");
    expect(out).toEqual(list);
    expect(out).not.toBe(list);
    expect(names(undefined)).toEqual(["Pikachu", "Abra", "Zubat", "Bulbasaur"]);
  });
  it("price-desc / price-asc with ties by name and unpriced last", () => {
    expect(names("price-desc")).toEqual([
      "Bulbasaur",
      "Pikachu",
      "Abra",
      "Zubat",
    ]);
    expect(names("price-asc")).toEqual([
      "Abra",
      "Bulbasaur",
      "Pikachu",
      "Zubat",
    ]);
  });
  it("number uses natural order", () => {
    expect(names("number")).toEqual(["Abra", "Zubat", "Pikachu", "Bulbasaur"]);
  });
  it("name", () => {
    expect(names("name")).toEqual(["Abra", "Bulbasaur", "Pikachu", "Zubat"]);
  });
  it("does not mutate input and tolerates junk", () => {
    const before = list.map((c) => c.name);
    L.sortCards(list, "name");
    expect(list.map((c) => c.name)).toEqual(before);
    expect(L.sortCards(null, "name")).toEqual([]);
  });
});

describe("formatPrice / priceToClipboard", () => {
  it.each([
    [1.5, "USD", "$1.50"],
    ["2", "EUR", "2.00"],
    [0, "USD", "$0.00"],
    [3, "GBP", "3.00"],
    [null, "USD", "—"],
    ["abc", "USD", "—"],
  ])("formatPrice(%j, %j) -> %j", (value, currency, expected) => {
    expect(L.formatPrice(value, currency)).toBe(expected);
  });
  it("has no euro symbol for any currency", () => {
    for (const currency of ["EUR", "eur", undefined])
      expect(L.formatPrice(1, currency)).not.toContain("€");
  });
  it.each([
    [1.5, "1.50"],
    ["0", "0.00"],
    [null, ""],
    [undefined, ""],
    ["x", ""],
  ])("priceToClipboard(%j) -> %j", (value, expected) => {
    expect(L.priceToClipboard(value)).toBe(expected);
  });
});

describe("secondaryPriceLine", () => {
  it.each([
    [
      { low: 1, mid: null, high: 5, directLow: 7 },
      "Low $1.00 · Mid — · High $5.00",
    ],
    [{ low: 0.5, mid: 2, high: 10.456 }, "Low $0.50 · Mid $2.00 · High $10.46"],
    [{ low: 0, mid: "3", high: "abc" }, "Low $0.00 · Mid $3.00 · High —"],
    [{ market: 99 }, "Low — · Mid — · High —"],
    [{}, "Low — · Mid — · High —"],
    [null, "Low — · Mid — · High —"],
    [undefined, "Low — · Mid — · High —"],
  ])("%j -> %j", (price, expected) => {
    expect(L.secondaryPriceLine(price)).toBe(expected);
  });
  it("never includes the market price, Direct Low or a euro sign", () => {
    const line = L.secondaryPriceLine({
      market: 42,
      low: 1,
      mid: 2,
      high: 3,
      directLow: 4,
    });
    expect(line).not.toContain("42");
    expect(line).not.toContain("Direct");
    expect(line).not.toContain("€");
  });
});

describe("directLowLine", () => {
  it.each([
    [{ directLow: 0.75 }, "Direct Low $0.75"],
    [{ directLow: 0 }, "Direct Low $0.00"],
    [{ directLow: null, market: 9 }, "Direct Low —"],
    [{}, "Direct Low —"],
    [null, "Direct Low —"],
    [undefined, "Direct Low —"],
  ])("%j -> %j", (price, expected) => {
    expect(L.directLowLine(price)).toBe(expected);
  });
});

describe("parseQuota", () => {
  it("reads headers case-insensitively", () => {
    expect(
      L.parseQuota({
        "X-RateLimit-Remaining-Hour": "97",
        "x-ratelimit-remaining-day": 990,
      }),
    ).toEqual({ hour: 97, day: 990 });
    expect(L.parseQuota({ "X-RATELIMIT-REMAINING-HOUR": ["0", "5"] })).toEqual({
      hour: 0,
      day: null,
    });
  });
  it("returns null when absent or unparseable", () => {
    expect(L.parseQuota({})).toBeNull();
    expect(L.parseQuota(null)).toBeNull();
    expect(L.parseQuota(undefined)).toBeNull();
    expect(
      L.parseQuota({
        "X-RateLimit-Remaining-Hour": "abc",
        "X-RateLimit-Remaining-Day": "1.5",
      }),
    ).toBeNull();
  });
});

describe("errorForStatus", () => {
  it.each([
    [0, undefined, undefined, /Could not reach PokeWallet/],
    [400, undefined, undefined, /rejected the request/],
    [401, undefined, undefined, /Use Settings → Integrations to update it\./],
    [403, undefined, undefined, /Use Settings → Integrations to update it\./],
    [404, undefined, undefined, /^Not found/],
    [429, undefined, { hour: 0, day: 5 }, /^Hourly/],
    [429, undefined, null, /^Hourly/],
    [429, undefined, { hour: 0, day: 0 }, /^Daily/],
    [503, "7", undefined, /Try again in 7 s\./],
    [503, "0", undefined, /Try again shortly\./],
    [503, "Wed, 21 Oct 2026 07:28:00 GMT", undefined, /Try again shortly\./],
    [500, undefined, undefined, /having trouble/],
    [502, undefined, undefined, /having trouble/],
    [302, undefined, undefined, /HTTP 302/],
  ])("%i", (status, retryAfter, quota, expected) => {
    expect(L.errorForStatus(status, retryAfter, quota)).toMatch(expected);
  });
});

describe("imageMimeType", () => {
  it.each([
    ["image/jpeg", "image/jpeg"],
    ["IMAGE/PNG; charset=binary", "image/png"],
    ["image/webp", "image/webp"],
    ["image/svg+xml", ""],
    ["text/html", ""],
    ["", ""],
    [null, ""],
  ])("%j -> %j", (input, expected) => {
    expect(L.imageMimeType(input)).toBe(expected);
  });
});

describe("cleanSeedText", () => {
  it.each([
    ["  Meowth ex 062/088 ", "Meowth ex 062/088"],
    ["Gholdengo ex 252/182 (Holofoil)", "Gholdengo ex 252/182"],
    ["Pikachu (reverse holo)", "Pikachu"],
    ["Pikachu (Japanese)", "Pikachu (Japanese)"],
    ["Pikachu (Normal) (Holofoil)", "Pikachu (Normal)"],
    ["Pika\n  chu", "Pika chu"],
    ["ab", "ab"],
  ])("cleans %j", (display, expected) => {
    expect(L.cleanSeedText(display, display)).toBe(expected);
  });
  it("caps the length", () => {
    expect(L.cleanSeedText("x".repeat(500), "x".repeat(500))).toHaveLength(
      L.MAX_SEED_LENGTH,
    );
  });
  it.each([12, 0, true, new Date()])("rejects raw value %j", (value) => {
    expect(() => L.cleanSeedText(value, String(value))).toThrow(
      "Select a cell with a card name.",
    );
  });
  it.each(["", "   ", null])("rejects empty display %j", (display) => {
    expect(() => L.cleanSeedText("", display)).toThrow(
      "The selected cell is empty.",
    );
  });
  it("lists the Trade Form variants plus VARIANT_PRIORITY without duplicates", () => {
    const tradeVariants = [
      "Normal",
      "Reverse Holo",
      "Holofoil",
      "Poké Ball",
      "Master Ball",
    ];
    expect(L.SEED_VARIANT_SUFFIXES).toEqual(
      expect.arrayContaining([...tradeVariants, ...L.VARIANT_PRIORITY]),
    );
    const lower = L.SEED_VARIANT_SUFFIXES.map((v) => v.toLowerCase());
    expect(new Set(lower).size).toBe(lower.length);
    expect(L.MAX_SEED_LENGTH).toBe(200);
  });
  it.each(L.SEED_VARIANT_SUFFIXES)(
    "strips the %s suffix in any case",
    (variant) => {
      for (const v of [variant, variant.toLowerCase(), variant.toUpperCase()]) {
        expect(
          L.cleanSeedText(`Charizard 4/102 (${v})`, `Charizard 4/102 (${v})`),
        ).toBe("Charizard 4/102");
      }
    },
  );
  it.each([
    ["Pikachu (Holofoil) (Normal)", "Pikachu (Holofoil)"],
    ["Pikachu (Reverse Holo) (reverse holo)", "Pikachu (Reverse Holo)"],
    ["Pikachu (Japanese)", "Pikachu (Japanese)"],
    ["Pikachu (Holofoil) (Japanese)", "Pikachu (Holofoil) (Japanese)"],
    ["Pikachu (Holofoil) extra", "Pikachu (Holofoil) extra"],
    ["Pikachu(Holofoil)", "Pikachu(Holofoil)"],
    ["Pikachu (Holo)", "Pikachu (Holo)"],
    ["Pikachu ( Holofoil )", "Pikachu ( Holofoil )"],
    ["Pikachu  (Holofoil)  ", "Pikachu"],
    ["Pikachu\n(Holofoil)", "Pikachu"],
    ["\t Mew \r\n ex\u00a0151 \n", "Mew ex 151"],
    ["Gholdengo ex 252/182 (Holofoil)", "Gholdengo ex 252/182"],
    ["123", "123"],
    ["025/165", "025/165"],
  ])("cleans %j -> %j", (display, expected) => {
    expect(L.cleanSeedText(display, display)).toBe(expected);
  });
  it("allows a numeric-looking string raw value", () => {
    expect(L.cleanSeedText("123", "123")).toBe("123");
  });
  it.each(["(Holofoil)", " (Holofoil)", "\n(Holofoil) "])(
    "rejects suffix-only text %j as empty",
    (display) => {
      expect(() => L.cleanSeedText(display, display)).toThrow(
        "The selected cell is empty.",
      );
    },
  );
  it.each(["Holofoil)", "Pikachu Holofoil)"])(
    "keeps %j without an opening parenthesis",
    (display) => {
      expect(L.cleanSeedText(display, display)).toBe(display);
    },
  );
  it("caps after stripping and trims a trailing space left by the cut", () => {
    const name = "a".repeat(199) + " bcd";
    expect(L.cleanSeedText(name, name)).toBe("a".repeat(199));
    const long = "x".repeat(300) + " (Holofoil)";
    expect(L.cleanSeedText(long, long)).toBe("x".repeat(200));
    expect(L.cleanSeedText("y".repeat(200), "y".repeat(200))).toHaveLength(200);
  });
  it("rejects a Date created in another realm", () => {
    const foreign = vm.runInNewContext("new Date(2024, 0, 1)");
    expect(foreign instanceof Date).toBe(false);
    expect(() => L.cleanSeedText(foreign, "1/1/2024")).toThrow(
      "Select a cell with a card name.",
    );
  });
  it.each([NaN, -1.5, false])(
    "rejects raw value %j even with text display",
    (value) => {
      expect(() => L.cleanSeedText(value, "Pikachu")).toThrow(
        "Select a cell with a card name.",
      );
    },
  );
  it.each([undefined, "\n\t "])("rejects empty display %j", (display) => {
    expect(() => L.cleanSeedText("", display)).toThrow(
      "The selected cell is empty.",
    );
  });
});

describe("price freshness dates", () => {
  const MONTHS = [
    "Jan",
    "Feb",
    "Mar",
    "Apr",
    "May",
    "Jun",
    "Jul",
    "Aug",
    "Sep",
    "Oct",
    "Nov",
    "Dec",
  ];
  const localFormatted = (date: Date | null) =>
    date
      ? `${MONTHS[date.getMonth()]} ${date.getDate()}, ${date.getFullYear()}`
      : null;

  describe("parseIsoDate", () => {
    it("parses ISO date-time without timezone offset as UTC", () => {
      const d = L.parseIsoDate("2025-12-27T05:14:43.451818");
      expect(d).toBeInstanceOf(Date);
      expect(d?.toISOString()).toBe("2025-12-27T05:14:43.451Z");
    });

    it("parses ISO with Z as UTC", () => {
      const d = L.parseIsoDate("2025-12-16T04:00:00Z");
      expect(d?.toISOString()).toBe("2025-12-16T04:00:00.000Z");
    });

    it("parses ISO with numeric timezone offsets", () => {
      const plus = L.parseIsoDate("2025-12-16T04:00:00+05:00");
      expect(plus?.toISOString()).toBe("2025-12-15T23:00:00.000Z");

      const minus = L.parseIsoDate("2025-12-16T04:00:00-05:00");
      expect(minus?.toISOString()).toBe("2025-12-16T09:00:00.000Z");

      const noColon = L.parseIsoDate("2025-12-16T04:00:00-0500");
      expect(noColon?.toISOString()).toBe("2025-12-16T09:00:00.000Z");
    });

    it("handles Date objects directly", () => {
      const date = new Date(2026, 10, 6, 12, 0, 0);
      expect(L.parseIsoDate(date)).toBe(date);
      expect(L.parseIsoDate(new Date("invalid"))).toBeNull();
    });

    it("parses date-only ISO strings without time", () => {
      const d = L.parseIsoDate("2025-12-27");
      expect(d).toBeInstanceOf(Date);
      expect(d?.toISOString()).toBe("2025-12-27T00:00:00.000Z");
    });

    it("parses space-separated date and time", () => {
      const d = L.parseIsoDate("2025-12-27 05:14:43");
      expect(d).toBeInstanceOf(Date);
      expect(d?.toISOString()).toBe("2025-12-27T05:14:43.000Z");
    });

    it("parses fractional seconds with varying precision", () => {
      expect(L.parseIsoDate("2025-12-27T05:14:43.4Z")?.toISOString()).toBe(
        "2025-12-27T05:14:43.400Z",
      );
      expect(L.parseIsoDate("2025-12-27T05:14:43.45Z")?.toISOString()).toBe(
        "2025-12-27T05:14:43.450Z",
      );
      expect(L.parseIsoDate("2025-12-27T05:14:43.451Z")?.toISOString()).toBe(
        "2025-12-27T05:14:43.451Z",
      );
      expect(L.parseIsoDate("2025-12-27T05:14:43.451818Z")?.toISOString()).toBe(
        "2025-12-27T05:14:43.451Z",
      );
    });

    it("parses fractional timezone offsets and half-hour/45-min zones", () => {
      expect(L.parseIsoDate("2025-12-16T04:00:00+05:30")?.toISOString()).toBe(
        "2025-12-15T22:30:00.000Z",
      );
      expect(L.parseIsoDate("2025-12-16T04:00:00-03:30")?.toISOString()).toBe(
        "2025-12-16T07:30:00.000Z",
      );
      expect(L.parseIsoDate("2025-12-16T04:00:00+05:45")?.toISOString()).toBe(
        "2025-12-15T22:15:00.000Z",
      );
    });

    it("correctly validates leap years and century rules", () => {
      expect(L.parseIsoDate("2024-02-29")?.toISOString()).toBe(
        "2024-02-29T00:00:00.000Z",
      );
      expect(L.parseIsoDate("2020-02-29T12:00:00Z")?.toISOString()).toBe(
        "2020-02-29T12:00:00.000Z",
      );
      expect(L.parseIsoDate("2000-02-29")?.toISOString()).toBe(
        "2000-02-29T00:00:00.000Z",
      );
      expect(L.parseIsoDate("1900-02-29")).toBeNull();
      expect(L.parseIsoDate("2023-02-29")).toBeNull();
      expect(L.parseIsoDate("2024-02-30")).toBeNull();
    });

    it("rejects invalid days for 30-day and 31-day months", () => {
      expect(L.parseIsoDate("2025-04-31")).toBeNull();
      expect(L.parseIsoDate("2025-06-31")).toBeNull();
      expect(L.parseIsoDate("2025-09-31")).toBeNull();
      expect(L.parseIsoDate("2025-11-31")).toBeNull();
      expect(L.parseIsoDate("2025-01-32")).toBeNull();
      expect(L.parseIsoDate("2025-01-31")?.toISOString()).toBe(
        "2025-01-31T00:00:00.000Z",
      );
    });

    it("rejects out-of-range timezone offsets and boundary hours", () => {
      expect(L.parseIsoDate("2025-12-16T04:00:00+24:00")).toBeNull();
      expect(L.parseIsoDate("2025-12-16T04:00:00-24:00")).toBeNull();
      expect(L.parseIsoDate("2025-12-16T04:00:00+05:60")).toBeNull();
      expect(L.parseIsoDate("2025-12-16T24:00:00Z")).toBeNull();
      expect(L.parseIsoDate("2025-12-31T23:59:59.999Z")?.toISOString()).toBe(
        "2025-12-31T23:59:59.999Z",
      );
      expect(L.parseIsoDate("2025-01-01T00:00:00.000Z")?.toISOString()).toBe(
        "2025-01-01T00:00:00.000Z",
      );
    });

    it.each([
      "",
      "   ",
      null,
      undefined,
      123,
      {},
      [],
      "not-a-date",
      "2025-02-30",
      "2025-13-01",
      "2025-00-10",
      "2025-05-32",
      "2025-05-10T25:00:00",
      "2025-05-10T12:60:00",
      "2025-05-10T12:00:60",
    ])("returns null for invalid/empty input %j", (input) => {
      expect(L.parseIsoDate(input)).toBeNull();
    });
  });

  describe("formatPriceDate", () => {
    it("formats into short month, unpadded day, full year", () => {
      const localDate = new Date(2026, 10, 6, 12, 0, 0);
      expect(L.formatPriceDate(localDate)).toBe("Nov 6, 2026");

      const singleDigitDay = new Date(2025, 0, 3, 12, 0, 0);
      expect(L.formatPriceDate(singleDigitDay)).toBe("Jan 3, 2025");
    });

    it("verifies that it renders in local time using local getters", () => {
      const isoMicro = "2025-12-27T05:14:43.451818";
      const parsedMicro = L.parseIsoDate(isoMicro);
      expect(L.formatPriceDate(isoMicro)).toBe(localFormatted(parsedMicro));

      const isoZ = "2025-12-16T04:00:00Z";
      const parsedZ = L.parseIsoDate(isoZ);
      expect(L.formatPriceDate(isoZ)).toBe(localFormatted(parsedZ));

      const isoOffset = "2025-12-16T04:00:00+09:00";
      const parsedOffset = L.parseIsoDate(isoOffset);
      expect(L.formatPriceDate(isoOffset)).toBe(localFormatted(parsedOffset));
    });

    it.each([
      "",
      "  ",
      null,
      undefined,
      "invalid",
      "2025-02-30",
      12345,
      true,
      false,
      {},
      [],
    ])("returns null for %j", (input) => {
      expect(L.formatPriceDate(input)).toBeNull();
    });

    it("formats dates across all twelve months correctly", () => {
      for (let month = 0; month < 12; month++) {
        const d = new Date(2025, month, 15, 12, 0, 0);
        expect(L.formatPriceDate(d)).toBe(`${MONTHS[month]} 15, 2025`);
      }
    });

    it("formats leap day correctly in local time", () => {
      const leapDay = new Date(2024, 1, 29, 12, 0, 0);
      expect(L.formatPriceDate(leapDay)).toBe("Feb 29, 2024");
    });
  });

  describe("priceAsOfLine", () => {
    it('returns "Prices as of <date>" for valid price object with updatedAt', () => {
      const price = { updatedAt: "2025-12-27T05:14:43.451818" };
      const expectedDate = L.formatPriceDate(price.updatedAt);
      expect(L.priceAsOfLine(price)).toBe(`Prices as of ${expectedDate}`);
    });

    it('returns "Prices as of <date>" when given a direct ISO string', () => {
      const iso = "2025-12-16T04:00:00Z";
      expect(L.priceAsOfLine(iso)).toBe(
        `Prices as of ${L.formatPriceDate(iso)}`,
      );
    });

    it('returns "Prices as of <date>" when given a direct Date instance', () => {
      const date = new Date(2025, 0, 15, 12, 0, 0);
      expect(L.priceAsOfLine(date)).toBe("Prices as of Jan 15, 2025");
    });

    it.each([
      null,
      undefined,
      {},
      { updatedAt: null },
      { updatedAt: "" },
      { updatedAt: "   " },
      { updatedAt: undefined },
      { updatedAt: "not-a-date" },
      { updatedAt: "2025-02-30" },
      { updatedAt: 12345 },
      { updatedAt: true },
      { updatedAt: false },
      { updatedAt: {} },
      { updatedAt: "<script>alert(1)</script>" },
    ])("returns null when updatedAt is missing or invalid: %j", (price) => {
      expect(L.priceAsOfLine(price)).toBeNull();
    });
  });
});

describe("constants", () => {
  it("match the spec", () => {
    expect(L.API_BASE).toBe("https://api.pokewallet.io");
    expect(L.MIN_QUERY_LENGTH).toBe(3);
    expect(L.VARIANT_PRIORITY.slice(0, 3)).toEqual([
      "Normal",
      "Holofoil",
      "Reverse Holofoil",
    ]);
    expect(L.MARKET_LABEL).toBe("Market");
    expect(L.MAX_AMOUNT).toBe(1e9);
  });

  it("API_KEY_MENU_PATH points at the web settings page", () => {
    expect(L.API_KEY_MENU_PATH).toBe("Settings → Integrations");
    expect(L.KEY_MISSING_MESSAGE).toBe(
      "No PokeWallet API key set. Ask an admin to add it in Settings → Integrations.",
    );
  });
});
