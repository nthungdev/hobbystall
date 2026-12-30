import { type Card, normalizeCard } from "../src/index";

type RawCardOverrides = { card_info?: Record<string, unknown> } & Record<
  string,
  unknown
>;

/** A raw card, as the PokeWallet API returns it. */
export function rawCard(
  overrides: RawCardOverrides = {},
): Record<string, unknown> {
  const { card_info: info, ...rest } = overrides;
  return {
    id: "pk-meowth-062",
    card_info: {
      name: "Meowth ex",
      set_name: "Pokemon Card 151",
      set_code: "SV2a",
      set_id: "23237",
      card_number: "062/088",
      rarity: "Double Rare",
      card_type: "Pokemon",
      product_type: "card",
      ...(info || {}),
    },
    tcgplayer: {
      url: "https://www.tcgplayer.com/product/1",
      prices: [
        {
          sub_type_name: "Holofoil",
          low_price: 1,
          mid_price: 2,
          high_price: 5,
          market_price: 2.5,
        },
      ],
    },
    cardmarket: {
      product_url: "https://www.cardmarket.com/x",
      prices: [{ variant_type: "normal", avg: 2, trend: 2.2 }],
    },
    ...rest,
  };
}

/** A normalized card; throws if the raw card is unusable. */
export function card(overrides: RawCardOverrides = {}): Card {
  const normalized = normalizeCard(rawCard(overrides));
  if (!normalized) throw new Error("fixture card is unusable");
  return normalized;
}

/** A normalized card named `name` with TCGplayer [variant, market] prices. */
export function priced(
  name: string,
  prices: readonly (readonly [string, number | null])[],
  extra: { info?: Record<string, unknown>; card?: Partial<Card> } = {},
): Card {
  return {
    ...card({ id: name, card_info: { name, ...(extra.info || {}) } }),
    tcgplayer: {
      url: "",
      prices: prices.map(([variant, market]) => ({
        variant,
        market,
        low: null,
        mid: null,
        high: null,
        directLow: null,
        updatedAt: "",
      })),
    },
    ...(extra.card || {}),
  };
}

/** Returns its argument as a non-fresh value so legacy-only keys (e.g. `cardmarket`) skip excess-property checks. */
export function legacyShape<T extends object>(value: T): T {
  return value;
}
