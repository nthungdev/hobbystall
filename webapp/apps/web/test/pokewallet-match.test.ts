import type { Card, Product } from "@hobbystall/shared";
import { cardFixture, productFixture } from "@hobbystall/shared";
import { beforeEach, describe, expect, it } from "vitest";
import {
  isLinkable,
  MAX_LINK_SELECTION,
  readLinkSession,
  startLinkSession,
} from "@/features/catalog/link-session";
import {
  bulkSelectBlocker,
  confidenceFor,
  fallbackQuery,
  joinParts,
  matchQuery,
  rankMatches,
} from "@/features/catalog/pokewallet-match";

const product = (patch: Partial<Product>): Product => ({
  ...productFixture,
  pokewalletCardId: null,
  archivedAt: null,
  mergedIntoId: null,
  ...patch,
});
const card = (patch: Partial<Card>): Card => ({ ...cardFixture, ...patch });

describe("PokeWallet match helpers", () => {
  it("builds labels from non-empty parts only", () => {
    expect(
      joinParts(
        "151 Booster Pack",
        "SV: Scarlet & Violet 151",
        "",
        null,
        "Normal",
      ),
    ).toBe("151 Booster Pack · SV: Scarlet & Violet 151 · Normal");
    expect(joinParts("", undefined)).toBe("");
  });

  it("searches by name plus number once, names only for sealed products, and drops legacy notes", () => {
    expect(
      matchQuery(
        product({
          name: "Frogadier - 089/086",
          cardNumber: "089/086",
          kind: "card",
        }),
      ),
    ).toBe("Frogadier - 089/086");
    expect(
      matchQuery(
        product({ name: "Meowth ex", cardNumber: "62/88", kind: "card" }),
      ),
    ).toBe("Meowth ex 062/088");
    expect(
      matchQuery(
        product({ name: "Meowth ex 062/088", cardNumber: null, kind: "card" }),
      ),
    ).toBe("Meowth ex 062/088");
    expect(
      matchQuery(
        product({ name: "151 Booster Pack", cardNumber: "12", kind: "sealed" }),
      ),
    ).toBe("151 Booster Pack");
    expect(
      matchQuery(
        product({
          name: "Mewtwo (old sheet)",
          cardNumber: "150/165",
          kind: "card",
        }),
      ),
    ).toBe("Mewtwo 150/165");
    expect(
      fallbackQuery(
        product({
          name: "Mewtwo (old sheet)",
          cardNumber: "150/165",
          kind: "card",
        }),
      ),
    ).toBe("Mewtwo");
    expect(
      fallbackQuery(
        product({ name: "151 Booster Pack", cardNumber: null, kind: "sealed" }),
      ),
    ).toBeNull();
  });

  it("never proposes a sealed product for a card or a card for a sealed product, best match first", () => {
    const pack = card({
      id: "pk-pack",
      name: "Scarlet & Violet 151 Booster Pack",
      number: "",
      rarity: "",
      setName: "SV: Scarlet & Violet 151",
      productType: "sealed",
    });
    const frog = card({
      id: "pk-frog",
      name: "Frogadier - 089/086",
      number: "089/086",
      setName: "SV: White Flare",
      productType: "card",
    });
    const other = card({
      id: "pk-frog-23",
      name: "Frogadier",
      number: "023/086",
      setName: "SV: White Flare",
      productType: "card",
    });
    const legacyCard = product({
      name: "Frogadier - 089/086",
      cardNumber: "089/086",
      setName: "SV: White Flare",
      kind: "card",
    });
    const ranked = rankMatches(legacyCard, [pack, other, frog]);
    expect(ranked.map((item) => item.card.id)).toEqual([
      "pk-frog",
      "pk-frog-23",
    ]);
    expect(ranked[0]).toMatchObject({ confidence: "high" });
    const sealed = product({
      name: "151 Booster Pack",
      cardNumber: null,
      setName: "SV: Scarlet & Violet 151",
      kind: "sealed",
    });
    expect(
      rankMatches(sealed, [frog, other, pack]).map((item) => item.card.id),
    ).toEqual(["pk-pack"]);
  });

  it("marks weak matches as low confidence", () => {
    expect([
      confidenceFor(0.95),
      confidenceFor(0.6),
      confidenceFor(0.41),
    ]).toEqual(["high", "medium", "low"]);
    const promo = product({
      name: "Pikachu promo (stamped)",
      cardNumber: null,
      setName: null,
      kind: "card",
    });
    expect(
      rankMatches(promo, [
        card({
          id: "pk-pika",
          name: "Pikachu - 027",
          number: "027",
          setName: "SV Promo",
          productType: "card",
        }),
      ])[0]?.confidence,
    ).toBe("low");
  });
});

describe("bulk selection of confident matches", () => {
  const verdict = (
    source: Partial<Product>,
    name: string,
    match: Partial<Card> = {},
  ) => {
    const item = product({
      kind: "sealed",
      setName: null,
      cardNumber: null,
      category: null,
      ...source,
    });
    const [ranked] = rankMatches(item, [
      card({ number: "", setName: "", productType: item.kind, ...match, name }),
    ]);
    return {
      percent: Math.round(ranked!.score * 100),
      selected:
        ranked!.confidence !== "low" &&
        bulkSelectBlocker(item, ranked!.card) === null,
    };
  };
  const set151 = { setName: "SV: Scarlet & Violet 151" };
  const number = { number: "199/165", ...set151 };

  it.each<[string, string, Partial<Card>, number, Partial<Product>?]>([
    [
      "151 Mini Tin [Weezing & Scyther]",
      "151 Mini Tin [Weezing & Scyther]",
      set151,
      100,
    ],
    ["151 Booster Pack", "Scarlet & Violet 151 Booster Pack", set151, 75],
    [
      "Booster Bundle 151",
      "Scarlet & Violet 151 Booster Bundle",
      set151,
      81,
      set151,
    ],
    [
      "Surging Sparks Booster Box",
      "Surging Sparks Booster Box",
      { setName: "SV08: Surging Sparks" },
      100,
    ],
    [
      "151 Mini Tin (Weezing & Scyther)",
      "151 Mini Tin [Weezing & Scyther]",
      set151,
      75,
    ],
    [
      "Evolutions Booster Box",
      "XY Evolutions Booster Box",
      { setName: "XY - Evolutions" },
      86,
    ],
    [
      "Scarlet & Violet 151 Booster Bundle",
      "Scarlet and Violet 151 Booster Bundle",
      set151,
      91,
    ],
    ["Charizard 199/165", "Charizard ex", number, 80, { kind: "card" }],
  ])("keeps %s → %s selected", (name, match, patch, percent, source) => {
    expect(verdict({ name, ...source }, match, patch)).toEqual({
      percent,
      selected: true,
    });
  });

  it.each<[string, string, Partial<Card>, number]>([
    [
      "30th Celebration ex Box",
      "30th Celebration Sylveon ex Box",
      { setName: "30th Celebration" },
      89,
    ],
    ["151 Mini Tin", "151 Mini Tin [Weezing & Scyther]", set151, 75],
    [
      "151 Mini Tin [Weezing & Scyther]",
      "151 Mini Tin [Dragonair & Dratini]",
      set151,
      60,
    ],
    ["Surging Sparks Booster Box", "Surging Sparks Booster Box Case", {}, 89],
    [
      "Prismatic Evolutions Elite Trainer Box",
      "Prismatic Evolutions Pokemon Center Elite Trainer Box",
      { setName: "SV: Prismatic Evolutions" },
      83,
    ],
    [
      "Scarlet & Violet Booster Pack",
      "Scarlet & Violet 151 Booster Pack",
      set151,
      89,
    ],
    [
      "Base Set Booster Box",
      "Sword & Shield Base Set Booster Box",
      { setName: "SWSH01: Sword & Shield Base Set" },
      80,
    ],
    ["Elite Trainer Box", "Scarlet & Violet Elite Trainer Box", set151, 75],
  ])("leaves %s → %s to the user", (name, match, patch, percent) => {
    expect(verdict({ name }, match, patch)).toEqual({
      percent,
      selected: false,
    });
  });

  it("holds back a card with another number, however the numbers are written", () => {
    const frog = { name: "Frogadier 089/086", kind: "card" } as const;
    const flare = { setName: "SV: White Flare" };
    const at = (number: string) =>
      verdict({ ...frog, ...flare }, "Frogadier", { ...flare, number });
    expect(at("023/086")).toEqual({ percent: 65, selected: false });
    expect(at("089/086")).toEqual({ percent: 100, selected: true });
    expect(at("89")).toEqual({ percent: 65, selected: true });
  });

  it("says why a match is held back", () => {
    const box = product({
      name: "30th Celebration ex Box",
      setName: null,
      cardNumber: null,
      kind: "sealed",
    });
    expect(
      bulkSelectBlocker(
        box,
        card({ name: "30th Celebration Sylveon ex Box", number: "" }),
      ),
    ).toBe("your product name doesn’t say “sylveon”");
    expect(
      bulkSelectBlocker(
        product({ name: "Frogadier", cardNumber: "089/086", kind: "card" }),
        card({ name: "Frogadier", number: "023/086" }),
      ),
    ).toBe("its number is 023/086, not 089/086");
  });
});

describe("link session", () => {
  beforeEach(() => sessionStorage.clear());

  it("keeps only linkable products, in the given order, capped at the session limit", () => {
    const linked = product({ id: "linked", pokewalletCardId: "pk-1" });
    const archived = product({
      id: "archived",
      archivedAt: "2026-11-01T00:00:00.000Z",
    });
    const many = Array.from({ length: MAX_LINK_SELECTION + 5 }, (_, index) =>
      product({ id: `p-${index}`, name: `P ${index}` }),
    );
    expect([linked, archived].map(isLinkable)).toEqual([false, false]);
    const session = startLinkSession(
      [linked, many[2]!, archived, many[0]!, ...many.slice(3)],
      {},
      "/catalog",
    );
    expect(session.products).toHaveLength(MAX_LINK_SELECTION);
    expect(session.products.slice(0, 3).map((item) => item.id)).toEqual([
      "p-2",
      "p-0",
      "p-3",
    ]);
    expect(readLinkSession()?.products.map((item) => item.id)).toEqual(
      session.products.map((item) => item.id),
    );
  });
});
