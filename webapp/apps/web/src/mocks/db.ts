import {
  type AdminUser,
  adminUserFixture,
  type Card,
  type Conversion,
  type Counterparty,
  cardFixture,
  computeInventory,
  conversionFixture,
  counterpartyFixture,
  displayName,
  FIXTURE_IDS,
  type InventoryMovement,
  type InventoryRow,
  type MarketLimitSide,
  type MarketLimits,
  normalizeKey,
  type Product,
  type ProductSummary,
  type PwSet,
  productFixture,
  pwSetFixture,
  type Role,
  type Transaction,
  transactionFixture,
  type Variant,
} from "@hobbystall/shared";

/** Deterministic PRNG so mock data is stable between reloads. */
function prng(seed: number): () => number {
  let s = seed;
  return () => {
    s = (s * 1664525 + 1013904223) % 4294967296;
    return s / 4294967296;
  };
}

let idCounter = 1;
export function mockId(): string {
  const hex = (idCounter++).toString(16).padStart(12, "0");
  return "7a000000-0000-4000-8000-" + hex;
}

const AT = "2026-11-07T10:15:00.000Z";
const today = new Date();
const day = (offset: number) => {
  const d = new Date(today);
  d.setDate(d.getDate() - offset);
  return d.toISOString().slice(0, 10);
};

export function summary(p: Product): ProductSummary {
  return {
    id: p.id,
    name: p.name,
    variant: p.variant,
    displayName: p.displayName,
    category: p.category,
    kind: p.kind,
    setName: p.setName,
    cardNumber: p.cardNumber,
    pokewalletCardId: p.pokewalletCardId,
  };
}

const CARD_NAMES = [
  ["Charizard ex", "199/165", "Special Illustration Rare", "Pokemon Card 151"],
  ["Pikachu", "025/165", "Common", "Pokemon Card 151"],
  ["Mew ex", "151/165", "Double Rare", "Pokemon Card 151"],
  ["Gholdengo ex", "252/182", "Hyper Rare", "Paradox Rift"],
  ["Iono", "254/193", "Special Illustration Rare", "Paldea Evolved"],
  ["Mewtwo", "150/165", "Rare", "Pokemon Card 151"],
  ["Bulbasaur", "001/165", "Common", "Pokemon Card 151"],
  ["Squirtle", "007/165", "Common", "Pokemon Card 151"],
  ["Arcanine ex", "224/091", "Ultra Rare", "Paldean Fates"],
  [
    "Umbreon ex",
    "161/131",
    "Special Illustration Rare",
    "Prismatic Evolutions",
  ],
  [
    "Sylveon ex",
    "156/131",
    "Special Illustration Rare",
    "Prismatic Evolutions",
  ],
  ["Eevee", "074/131", "Common", "Prismatic Evolutions"],
] as const;

function buildCards(): Card[] {
  const rand = prng(7);
  const cards: Card[] = [cardFixture];
  CARD_NAMES.forEach(([name, number, rarity, setName], i) => {
    const priced = i % 5 !== 3;
    const market = Math.round((rand() * 120 + 0.25) * 100) / 100;
    const variants =
      i % 3 === 0 ? ["Normal", "Reverse Holofoil"] : ["Holofoil"];
    cards.push({
      id: "pk-mock-" + (i + 1),
      name,
      setName,
      setCode: setName === "Pokemon Card 151" ? "SV2a" : "SV" + (i + 3),
      setId: String(23237 + i),
      number,
      rarity,
      cardType: i % 4 === 0 ? "Trainer" : "Pokemon",
      productType: "card",
      variants,
      // Every third card arrives without prices so the detail fetch path is exercised.
      tcgplayer:
        i % 3 === 1
          ? null
          : {
              url: "https://www.tcgplayer.com/product/" + (100 + i),
              prices: priced
                ? variants.map((variant, j) => ({
                    variant,
                    market:
                      j === 0 ? market : Math.round(market * 0.6 * 100) / 100,
                    low: Math.round(market * 0.8 * 100) / 100,
                    mid: market,
                    high: Math.round(market * 1.7 * 100) / 100,
                    directLow:
                      j === 0 ? Math.round(market * 0.95 * 100) / 100 : null,
                    updatedAt: "2026-11-0" + ((i % 7) + 1) + "T05:14:43.451818",
                  }))
                : [],
            },
    });
  });
  cards.push({
    id: "pk-mock-etb",
    name: "Prismatic Evolutions Elite Trainer Box",
    setName: "Prismatic Evolutions",
    setCode: "PRE",
    setId: "24001",
    number: "",
    rarity: "",
    cardType: "",
    productType: "sealed",
    variants: ["Normal"],
    tcgplayer: {
      url: "https://www.tcgplayer.com/product/999",
      prices: [
        {
          variant: "Normal",
          market: 89.99,
          low: 80,
          mid: 92,
          high: 140,
          directLow: 85,
          updatedAt: "2026-11-06T05:14:43Z",
        },
      ],
    },
  });
  return cards;
}

/** Full card with prices, as GET /pokewallet/cards/:id returns it. */
export function detailedCard(card: Card): Card {
  if (card.tcgplayer) return card;
  const seed = card.id.length * 7.31;
  const market = Math.round(seed * 100) / 100;
  return {
    ...card,
    tcgplayer: {
      url: "https://www.tcgplayer.com/product/" + card.id.length,
      prices: card.variants.map((variant) => ({
        variant,
        market,
        low: market * 0.8,
        mid: market,
        high: market * 1.5,
        directLow: null,
        updatedAt: "2026-11-05T05:14:43Z",
      })),
    },
  };
}

const sets: PwSet[] = [
  {
    id: "24001",
    name: "Prismatic Evolutions",
    code: "PRE",
    language: "en",
    releaseDate: "17th January, 2025",
    cardCount: 180,
  },
  {
    id: "23500",
    name: "Paldean Fates",
    code: "PAF",
    language: "en",
    releaseDate: "26th January, 2024",
    cardCount: 245,
  },
  {
    id: "23400",
    name: "Paradox Rift",
    code: "PAR",
    language: "en",
    releaseDate: "3rd November, 2023",
    cardCount: 266,
  },
  pwSetFixture,
  {
    id: "23100",
    name: "Paldea Evolved",
    code: "PAL",
    language: "en",
    releaseDate: "9th June, 2023",
    cardCount: 279,
  },
  {
    id: "23101",
    name: "Paldea Evolved",
    code: "PAL",
    language: "de",
    releaseDate: "9th June, 2023",
    cardCount: 279,
  },
];

function buildProducts(): Product[] {
  const products: Product[] = [productFixture];
  const box: Product = {
    ...productFixture,
    id: FIXTURE_IDS.productBox,
    name: "Booster Box",
    variant: "Normal",
    displayName: "Booster Box",
    category: "SV2a",
    kind: "sealed",
    source: "manual",
    cardNumber: null,
    rarity: null,
    pokewalletCardId: null,
    marketPrice: null,
    marketPriceAt: null,
  };
  products.push(box, {
    ...box,
    id: FIXTURE_IDS.productPack,
    name: "Booster Pack",
    displayName: "Booster Pack",
  });
  const rand = prng(11);
  CARD_NAMES.forEach(([name, number, rarity, setName], i) => {
    const variant: Variant =
      i % 3 === 0 ? "Normal" : i % 3 === 1 ? "Holofoil" : "Reverse Holo";
    const base = name + " " + number;
    const priced = i % 4 !== 2;
    products.push({
      ...productFixture,
      id: mockId(),
      name: base,
      variant,
      displayName: displayName(base, variant),
      category: setName,
      setName,
      cardNumber: number,
      rarity,
      pokewalletCardId: "pk-mock-" + (i + 1),
      source: "pokewallet",
      marketPrice: priced ? Math.round((rand() * 80 + 1) * 100) / 100 : null,
      marketPriceAt: priced ? AT : null,
      lowStockThreshold: i % 5 === 0 ? 3 : 1,
    });
  });
  return products;
}

function buildCounterparties(): Counterparty[] {
  return [
    counterpartyFixture,
    {
      id: mockId(),
      kind: "supplier",
      name: "eBay lots",
      archivedAt: null,
      createdAt: AT,
    },
    {
      id: mockId(),
      kind: "supplier",
      name: "Trade night",
      archivedAt: null,
      createdAt: AT,
    },
    {
      id: FIXTURE_IDS.customer,
      kind: "customer",
      name: "TCGplayer",
      archivedAt: null,
      createdAt: AT,
    },
    {
      id: mockId(),
      kind: "customer",
      name: "Local card fair",
      archivedAt: null,
      createdAt: AT,
    },
    {
      id: mockId(),
      kind: "customer",
      name: "Facebook Marketplace",
      archivedAt: null,
      createdAt: AT,
    },
  ];
}

function buildTransactions(
  products: Product[],
  counterparties: Counterparty[],
): Transaction[] {
  const rand = prng(3);
  const list: Transaction[] = [transactionFixture];
  const suppliers = counterparties.filter((c) => c.kind === "supplier");
  const customers = counterparties.filter((c) => c.kind === "customer");
  for (let i = 0; i < 140; i++) {
    const product =
      products[Math.floor(rand() * products.length)] ?? productFixture;
    const sell = i % 3 === 0;
    const quantity = 1 + Math.floor(rand() * 4);
    const base = product.marketPrice ?? 20;
    const unitPrice =
      Math.round(
        base * (sell ? 1.1 + rand() * 0.3 : 0.6 + rand() * 0.3) * 100,
      ) / 100;
    const cp = sell
      ? customers[i % customers.length]
      : suppliers[i % suppliers.length];
    list.push({
      ...transactionFixture,
      id: mockId(),
      type: sell ? "sell" : "buy",
      occurredOn: day(Math.floor(i * 0.7)),
      product: summary(product),
      quantity,
      unitPrice,
      total: Math.round(quantity * unitPrice * 100) / 100,
      marketPrice: product.marketPrice,
      counterparty: cp ? { id: cp.id, kind: cp.kind, name: cp.name } : null,
      note: i % 9 === 0 ? "Graded candidate" : "",
      createdAt: new Date(Date.now() - i * 3_600_000 * 12).toISOString(),
    });
  }
  return list;
}

export interface MockDb {
  role: Role;
  loggedIn: boolean;
  users: AdminUser[];
  cards: Card[];
  sets: PwSet[];
  products: Product[];
  counterparties: Counterparty[];
  transactions: Transaction[];
  conversions: Conversion[];
  apiKey: { configured: boolean; source: "env" | "db" | null };
  /** The signed-in user's own limits; null follows the default. */
  marketLimits: Record<MarketLimitSide, MarketLimits | null>;
  /** The TCGplayer thumbnails setting. */
  tcgplayerThumbnails: boolean;
}

function readRole(): Role {
  try {
    const role = window.localStorage.getItem("hobbystall.mock.role");
    if (role === "viewer" || role === "editor" || role === "admin") return role;
  } catch {
    // Storage unavailable (tests): fall through to admin.
  }
  return "admin";
}

export function createDb(): MockDb {
  idCounter = 1;
  const products = buildProducts();
  const counterparties = buildCounterparties();
  return {
    role: readRole(),
    loggedIn: true,
    users: [
      adminUserFixture,
      {
        ...adminUserFixture,
        id: FIXTURE_IDS.editor,
        email: "editor@example.com",
        displayName: "Editor",
        role: "editor",
      },
      {
        ...adminUserFixture,
        id: mockId(),
        email: "viewer@example.com",
        displayName: "Sam Viewer",
        role: "viewer",
        lastLoginAt: null,
      },
    ],
    cards: buildCards(),
    sets,
    products,
    counterparties,
    transactions: buildTransactions(products, counterparties),
    conversions: [conversionFixture],
    marketLimits: { buy: null, sell: null },
    tcgplayerThumbnails: false,
    apiKey: { configured: true, source: "db" },
  };
}

export function inventoryRows(db: MockDb): InventoryRow[] {
  const byId = new Map(db.products.map((p) => [p.id, p]));
  const movements: InventoryMovement[] = [];
  for (const t of db.transactions) {
    if (t.voidedAt) continue;
    const product = {
      id: t.product.id,
      name: t.product.displayName,
      category: t.product.category,
    };
    movements.push({
      kind: t.type,
      product,
      quantity: t.quantity,
      total: t.total,
    });
  }
  for (const c of db.conversions) {
    if (c.voidedAt) continue;
    movements.push({
      kind: "conversion",
      from: { id: c.fromProduct.id, name: c.fromProduct.displayName },
      fromQty: c.fromQty,
      targets: c.lines.map((l) => ({
        product: { id: l.product.id, name: l.product.displayName },
        toQty: l.toQty,
        costTransferred: l.costTransferred,
      })),
    });
  }
  return computeInventory(movements).map((row) => {
    const p = byId.get(row.productId) ?? productFixture;
    const marketValue =
      p.marketPrice === null ? null : row.inStock * p.marketPrice;
    return {
      ...row,
      variant: p.variant,
      kind: p.kind,
      setName: p.setName,
      cardNumber: p.cardNumber,
      pokewalletCardId: p.pokewalletCardId,
      lowStockThreshold: p.lowStockThreshold,
      marketPrice: p.marketPrice,
      marketPriceAt: p.marketPriceAt,
      marketValue,
      unrealizedPnl:
        marketValue === null ? null : marketValue - row.inventoryValue,
    };
  });
}

export function findProductByKey(
  db: MockDb,
  name: string,
  variant: Variant,
): Product | undefined {
  const key = normalizeKey(displayName(name, variant));
  return db.products.find((p) => normalizeKey(p.displayName) === key);
}
