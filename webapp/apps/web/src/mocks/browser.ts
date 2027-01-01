import {
  type Card,
  displayName,
  type Product,
  productFixture,
  type Variant,
} from "@hobbystall/shared";
import { setupWorker } from "msw/browser";
import { createDb, type MockDb, mockId } from "./db";
import { createHandlers, MOCK_THUMBNAILS_KEY } from "./handlers";

const at = "2026-11-01T10:00:00.000Z";

/** Unlinked legacy products (and their PokeWallet cards) so the linking flow has something to show in mock mode. */
function seedLinkingDemo(db: MockDb): void {
  const card = (
    id: string,
    name: string,
    setName: string,
    number: string,
    rarity: string,
    productType: Card["productType"],
    prices: [string, number][],
  ): Card => ({
    id,
    name,
    setName,
    setCode: "",
    setId: "24100",
    number,
    rarity,
    cardType: productType === "card" ? "Pokemon" : "",
    productType,
    variants: prices.map(([variant]) => variant),
    tcgplayer: {
      url: "https://www.tcgplayer.com/product/1",
      prices: prices.map(([variant, market]) => ({
        variant,
        market,
        low: market * 0.8,
        mid: market,
        high: market * 1.5,
        directLow: null,
        updatedAt: at,
      })),
    },
  });
  db.cards.push(
    card(
      "pk-demo-frogadier",
      "Frogadier - 089/086",
      "SV: White Flare",
      "089/086",
      "Illustration Rare",
      "card",
      [["Holofoil", 2.45]],
    ),
    card(
      "pk-demo-151-pack",
      "Scarlet & Violet 151 Booster Pack",
      "SV: Scarlet & Violet 151",
      "",
      "",
      "sealed",
      [["Normal", 6.89]],
    ),
    card(
      "pk-demo-gardevoir",
      "Gardevoir ex - 245/198",
      "SV: Scarlet & Violet Base",
      "245/198",
      "Special Illustration Rare",
      "card",
      [["Holofoil", 18.75]],
    ),
  );
  const legacy = (
    name: string,
    variant: Variant,
    kind: Product["kind"],
    setName: string | null,
    cardNumber: string | null,
  ): Product => ({
    ...productFixture,
    id: mockId(),
    name,
    variant,
    displayName: displayName(name, variant),
    kind,
    setName,
    cardNumber,
    category: setName,
    rarity: null,
    pokewalletCardId: null,
    source: "manual",
    marketPrice: null,
    marketPriceAt: null,
    createdAt: new Date().toISOString(),
    updatedAt: at,
  });
  db.products.push(
    legacy(
      "Frogadier - 089/086",
      "Normal",
      "card",
      "SV: White Flare",
      "089/086",
    ),
    legacy(
      "151 Booster Pack",
      "Normal",
      "sealed",
      "SV: Scarlet & Violet 151",
      null,
    ),
    legacy("Pikachu promo (stamped)", "Normal", "card", null, null),
    legacy(
      "Gardevoir ex 245/198",
      "Reverse Holo",
      "card",
      "SV: Scarlet & Violet Base",
      "245/198",
    ),
    legacy(
      "Mewtwo (old sheet)",
      "Reverse Holo",
      "card",
      "Pokemon Card 151",
      "150/165",
    ),
  );
}

export async function startMockWorker(): Promise<void> {
  const db = createDb();
  seedLinkingDemo(db);
  db.tcgplayerThumbnails =
    window.sessionStorage.getItem(MOCK_THUMBNAILS_KEY) === "true";
  const worker = setupWorker(...createHandlers(db));
  await worker.start({ onUnhandledRequest: "bypass", quiet: true });
  console.info(
    '[hobbystall] API mocked with MSW. Set localStorage "hobbystall.mock.role" to viewer/editor/admin and reload to switch roles.',
  );
}
