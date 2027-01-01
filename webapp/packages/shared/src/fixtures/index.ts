import type { z } from "zod";
import type { AuditEntry } from "../schemas/audit";
import type { AdminUser, SessionUser } from "../schemas/auth";
import type { Conversion } from "../schemas/conversions";
import type { Counterparty } from "../schemas/counterparties";
import type { ImportBatch, ImportPreview } from "../schemas/imports";
import type { InventoryRow } from "../schemas/inventory";
import {
  DEFAULT_MARKET_LIMITS,
  type MarketLimitsResponse,
} from "../schemas/market-limits";
import type { cardSchema, pwSetSchema } from "../schemas/pokewallet";
import type { Product, ProductSummary } from "../schemas/products";
import type { JsonRouteKey, RouteResponse } from "../schemas/routes";
import type { Settings } from "../schemas/settings";
import type { Transaction } from "../schemas/transactions";

/** Stable example ids (UUID v4) shared by the fixtures. */
export const FIXTURE_IDS = {
  admin: "0b0f7a54-5c1e-4c3a-9d2b-1a2b3c4d5e01",
  editor: "0b0f7a54-5c1e-4c3a-9d2b-1a2b3c4d5e02",
  productCard: "6f1d2c3b-4a5e-4f60-8a71-b2c3d4e5f601",
  productBox: "6f1d2c3b-4a5e-4f60-8a71-b2c3d4e5f602",
  productPack: "6f1d2c3b-4a5e-4f60-8a71-b2c3d4e5f603",
  supplier: "9a8b7c6d-5e4f-4a3b-9c2d-1e0f9a8b7c01",
  customer: "9a8b7c6d-5e4f-4a3b-9c2d-1e0f9a8b7c02",
  buy: "c1d2e3f4-a5b6-4c7d-8e9f-0a1b2c3d4e01",
  sell: "c1d2e3f4-a5b6-4c7d-8e9f-0a1b2c3d4e02",
  conversion: "d4c3b2a1-f6e5-4d7c-9b8a-1f2e3d4c5b01",
  conversionLine: "d4c3b2a1-f6e5-4d7c-9b8a-1f2e3d4c5b02",
  importBatch: "e5f6a7b8-c9d0-4e1f-a2b3-c4d5e6f7a801",
} as const;

const AT = "2026-11-07T10:15:00.000Z";

export const sessionUserFixture: SessionUser = {
  id: FIXTURE_IDS.admin,
  email: "admin@example.com",
  displayName: "Admin",
  role: "admin",
};

export const adminUserFixture: AdminUser = {
  ...sessionUserFixture,
  status: "active",
  disabledAt: null,
  lastLoginAt: AT,
  createdAt: AT,
};

export const cardFixture: z.infer<typeof cardSchema> = {
  id: "pk-meowth-062",
  name: "Meowth ex",
  setName: "Pokemon Card 151",
  setCode: "SV2a",
  setId: "23237",
  number: "062/088",
  rarity: "Double Rare",
  cardType: "Pokemon",
  productType: "card",
  variants: ["Holofoil"],
  tcgplayer: {
    url: "https://www.tcgplayer.com/product/1",
    prices: [
      {
        variant: "Holofoil",
        market: 2.5,
        low: 1,
        mid: 2,
        high: 5,
        directLow: null,
        updatedAt: "2025-12-27T05:14:43.451818",
      },
    ],
  },
};

export const pwSetFixture: z.infer<typeof pwSetSchema> = {
  id: "23237",
  name: "Pokemon Card 151",
  code: "SV2a",
  language: "ja",
  releaseDate: "16th June, 2023",
  cardCount: 165,
};

export const productFixture: Product = {
  id: FIXTURE_IDS.productCard,
  name: "Meowth ex 062/088",
  variant: "Holofoil",
  displayName: "Meowth ex 062/088 (Holofoil)",
  category: "Pokemon Card 151",
  kind: "card",
  source: "pokewallet",
  setName: "Pokemon Card 151",
  cardNumber: "062/088",
  rarity: "Double Rare",
  pokewalletCardId: "pk-meowth-062",
  mergedIntoId: null,
  pokewalletExcludedAt: null,
  marketPrice: 2.5,
  marketPriceAt: AT,
  lowStockThreshold: 1,
  needsAttention: false,
  archivedAt: null,
  createdAt: AT,
  updatedAt: AT,
};

const summary = (product: Product): ProductSummary => ({
  id: product.id,
  name: product.name,
  variant: product.variant,
  displayName: product.displayName,
  category: product.category,
  kind: product.kind,
  setName: product.setName,
  cardNumber: product.cardNumber,
  pokewalletCardId: product.pokewalletCardId,
});

const boxProduct: Product = {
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
const packProduct: Product = {
  ...boxProduct,
  id: FIXTURE_IDS.productPack,
  name: "Booster Pack",
  displayName: "Booster Pack",
};

export const counterpartyFixture: Counterparty = {
  id: FIXTURE_IDS.supplier,
  kind: "supplier",
  name: "Card Shop",
  archivedAt: null,
  createdAt: AT,
};

const editorRef = { id: FIXTURE_IDS.editor, displayName: "Editor" };

export const transactionFixture: Transaction = {
  id: FIXTURE_IDS.buy,
  type: "buy",
  occurredOn: "2026-11-07",
  product: summary(productFixture),
  originalProductName: null,
  originalProductSetName: null,
  quantity: 2,
  unitPrice: 10,
  total: 20,
  marketPrice: 2.5,
  counterparty: {
    id: counterpartyFixture.id,
    kind: counterpartyFixture.kind,
    name: counterpartyFixture.name,
  },
  note: "",
  needsAttention: false,
  createdBy: editorRef,
  createdAt: AT,
  voidedAt: null,
  voidedBy: null,
  voidReason: null,
  replacesId: null,
  importBatchId: null,
  sourceRow: null,
};

export const conversionFixture: Conversion = {
  id: FIXTURE_IDS.conversion,
  occurredOn: "2026-11-07",
  fromProduct: summary(boxProduct),
  originalFromProductName: null,
  originalFromProductSetName: null,
  fromQty: 1,
  note: "Opening box",
  lines: [
    {
      id: FIXTURE_IDS.conversionLine,
      lineNo: 1,
      product: summary(packProduct),
      originalProductName: null,
      originalProductSetName: null,
      toQty: 36,
      costTransferred: 120,
      unitCostAfter: 120 / 36,
    },
  ],
  createdBy: editorRef,
  createdAt: AT,
  voidedAt: null,
  voidedBy: null,
  voidReason: null,
  replacesId: null,
  importBatchId: null,
  sourceRow: null,
};

export const inventoryRowFixture: InventoryRow = {
  productId: FIXTURE_IDS.productCard,
  name: productFixture.displayName,
  category: "Pokemon Card 151",
  variant: "Holofoil",
  kind: "card",
  setName: "Pokemon Card 151",
  cardNumber: "062/088",
  pokewalletCardId: "pk-meowth-062",
  inStock: 1,
  avgBuyCost: 10,
  inventoryValue: 10,
  sellQty: 1,
  avgSoldPrice: 15,
  totalProfit: 5,
  profitMargin: 1 / 3,
  lowStockThreshold: 1,
  marketPrice: 2.5,
  marketPriceAt: AT,
  marketValue: 2.5,
  unrealizedPnl: -7.5,
};

export const importPreviewFixture: ImportPreview = {
  id: FIXTURE_IDS.importBatch,
  kind: "buy",
  filename: "buy-history.csv",
  rowCount: 2,
  errorCount: 1,
  warningCount: 0,
  duplicateCount: 0,
  errors: [{ row: 5, message: "Quantity must be a whole number." }],
  warnings: [],
  sample: [
    {
      row: 4,
      values: {
        date: "2026-11-07",
        name: "Meowth ex 062/088",
        variant: "Holofoil",
        qty: 2,
        price: 10,
        total: 20,
      },
      errors: [],
      duplicate: false,
    },
  ],
  newProducts: 1,
  newCounterparties: 1,
  duplicateFile: false,
};

export const importBatchFixture: ImportBatch = {
  id: FIXTURE_IDS.importBatch,
  kind: "buy",
  filename: "buy-history.csv",
  status: "previewed",
  rowCount: 2,
  errorCount: 1,
  createdBy: editorRef,
  createdAt: AT,
  committedAt: null,
  revertedAt: null,
};

export const settingsFixture: Settings = {
  pokewallet: { configured: true, source: "db" },
  quota: { hour: 97, day: 990 },
};

export const marketLimitsFixture: MarketLimitsResponse = {
  buy: {
    limits: DEFAULT_MARKET_LIMITS.buy,
    defaults: DEFAULT_MARKET_LIMITS.buy,
    custom: false,
  },
  sell: {
    limits: DEFAULT_MARKET_LIMITS.sell,
    defaults: DEFAULT_MARKET_LIMITS.sell,
    custom: false,
  },
};

export const auditEntryFixture: AuditEntry = {
  id: "1",
  at: AT,
  user: {
    id: FIXTURE_IDS.editor,
    displayName: "Editor",
    email: "editor@example.com",
  },
  action: "transaction.create",
  entityType: "transaction",
  entityId: FIXTURE_IDS.buy,
  before: null,
  after: { quantity: 2, unitPrice: 10 },
  ip: "127.0.0.1",
  requestId: "req-1",
};

const cardList = {
  cards: [cardFixture],
  page: 1,
  total: 1,
  totalPages: 1,
  hasMore: false,
};

/** One valid example of every JSON route's `data` (or bare body), checked against its schema in tests. */
export const responseFixtures: { [K in JsonRouteKey]: RouteResponse<K> } = {
  "auth.logout": null,
  "auth.me": { user: sessionUserFixture },
  "users.list": [adminUserFixture],
  "users.create": adminUserFixture,
  "users.update": adminUserFixture,
  "entryPay.list": [
    {
      userId: FIXTURE_IDS.editor,
      displayName: "Editor",
      email: "editor@example.com",
      entryCount: 2,
      rate: 2000,
      currency: "VND",
      owed: 4000,
      paid: 2000,
      remaining: 2000,
    },
  ],
  "entryPay.rate": {
    userId: FIXTURE_IDS.editor,
    displayName: "Editor",
    email: "editor@example.com",
    entryCount: 2,
    rate: 2000,
    currency: "VND",
    owed: 4000,
    paid: 2000,
    remaining: 2000,
  },
  "entryPay.payments": [
    {
      id: FIXTURE_IDS.buy,
      userId: FIXTURE_IDS.editor,
      paidOn: "2026-11-07",
      amount: 2000,
      currency: "VND",
      createdAt: AT,
    },
  ],
  "entryPay.createPayment": {
    id: FIXTURE_IDS.buy,
    userId: FIXTURE_IDS.editor,
    paidOn: "2026-11-07",
    amount: 2000,
    currency: "VND",
    createdAt: AT,
  },
  "entryPay.updatePayment": {
    id: FIXTURE_IDS.buy,
    userId: FIXTURE_IDS.editor,
    paidOn: "2026-11-07",
    amount: 2000,
    currency: "VND",
    createdAt: AT,
  },
  "pokewallet.search": cardList,
  "pokewallet.sets": [pwSetFixture],
  "pokewallet.setNames": [pwSetFixture.name],
  "pokewallet.setCards": cardList,
  "pokewallet.card": cardFixture,
  "pokewallet.quota": { hour: 97, day: 990, updatedAt: AT },
  "products.list": [productFixture],
  "products.categories": ["Pokemon Card 151", "SV2a"],
  "products.create": productFixture,
  "products.update": productFixture,
  "products.attention": productFixture,
  "products.get": productFixture,
  "products.review": {
    rows: [
      {
        product: {
          ...productFixture,
          pokewalletCardId: null,
          source: "manual",
        },
        inStock: 2,
        transactionCount: 2,
        conversionInputCount: 0,
        conversionOutputCount: 1,
        movementCount: 3,
      },
    ],
    page: 1,
    pageSize: 25,
    total: 1,
  },
  "products.exclude": productFixture,
  "products.link.preview": {
    productId: FIXTURE_IDS.productCard,
    cardId: cardFixture.id,
    name: cardFixture.name,
    variant: "Holofoil",
    transactionCount: 1,
    conversionInputCount: 0,
    conversionOutputCount: 0,
    collisionProductIds: [],
    mergeProducts: [],
    impactHash: "a".repeat(64),
  },
  "products.link.confirm": productFixture,
  "products.merge.preview": {
    sourceProductId: FIXTURE_IDS.productBox,
    targetProductId: FIXTURE_IDS.productPack,
    transactionCount: 0,
    conversionInputCount: 0,
    conversionOutputCount: 0,
    impactHash: "a".repeat(64),
  },
  "products.merge": {
    id: FIXTURE_IDS.productCard,
    sourceProductId: FIXTURE_IDS.productBox,
    targetProductId: FIXTURE_IDS.productPack,
    createdAt: AT,
    undoneAt: null,
    groupId: null,
  },
  "products.mergeGroup.preview": {
    survivorProductId: FIXTURE_IDS.productPack,
    finalName: productFixture.name,
    finalDisplayName: productFixture.displayName,
    finalSetName: productFixture.setName,
    variant: productFixture.variant,
    products: [
      {
        productId: FIXTURE_IDS.productPack,
        displayName: productFixture.displayName,
        setName: productFixture.setName,
        pokewalletCardId: null,
        transactionCount: 2,
        conversionInputCount: 0,
        conversionOutputCount: 0,
      },
      {
        productId: FIXTURE_IDS.productBox,
        displayName: productFixture.displayName + " old",
        setName: productFixture.setName,
        pokewalletCardId: null,
        transactionCount: 1,
        conversionInputCount: 0,
        conversionOutputCount: 0,
      },
    ],
    warnings: [],
    impactHash: "a".repeat(64),
  },
  "products.mergeGroup": {
    groupId: FIXTURE_IDS.productCard,
    product: productFixture,
  },
  "products.merges": [
    {
      id: FIXTURE_IDS.productCard,
      sourceProductId: FIXTURE_IDS.productBox,
      targetProductId: FIXTURE_IDS.productPack,
      createdAt: AT,
      undoneAt: null,
      groupId: null,
    },
  ],
  "products.merge.undo": {
    id: FIXTURE_IDS.productCard,
    sourceProductId: FIXTURE_IDS.productBox,
    targetProductId: FIXTURE_IDS.productPack,
    createdAt: AT,
    undoneAt: AT,
    groupId: null,
  },
  "counterparties.list": [counterpartyFixture],
  "counterparties.create": counterpartyFixture,
  "counterparties.update": counterpartyFixture,
  "transactions.list": [transactionFixture],
  "transactions.get": transactionFixture,
  "transactions.attention": transactionFixture,
  "transactions.assignment": transactionFixture,
  "transactions.create": { transaction: transactionFixture, stockAfter: 2 },
  "transactions.void": {
    ...transactionFixture,
    voidedAt: AT,
    voidedBy: editorRef,
    voidReason: "mistake",
  },
  "transactions.unvoid": transactionFixture,
  "transactions.amend": {
    transaction: {
      ...transactionFixture,
      id: FIXTURE_IDS.sell,
      replacesId: FIXTURE_IDS.buy,
    },
    stockAfter: -1,
    warnings: [
      {
        code: "NEGATIVE_STOCK",
        message: "Only 0 in stock. Inventory will go negative.",
        productId: FIXTURE_IDS.productCard,
        stockAfter: -1,
      },
    ],
  },
  "conversions.list": [conversionFixture],
  "conversions.get": conversionFixture,
  "conversions.create": { conversion: conversionFixture },
  "conversions.void": {
    ...conversionFixture,
    voidedAt: AT,
    voidedBy: editorRef,
    voidReason: null,
  },
  "conversions.unvoid": conversionFixture,
  "inventory.list": [inventoryRowFixture],
  "inventory.get": {
    row: inventoryRowFixture,
    movements: [
      {
        date: "2026-11-07",
        kind: "buy",
        refId: FIXTURE_IDS.buy,
        qtyDelta: 2,
        amount: 20,
        runningStock: 2,
      },
      {
        date: "2026-11-07",
        kind: "sell",
        refId: FIXTURE_IDS.sell,
        qtyDelta: -1,
        amount: 15,
        runningStock: 1,
      },
    ],
  },
  "dashboard.summary": {
    from: "2026-11-01",
    to: "2026-11-30",
    inventoryValue: 10,
    itemCount: 1,
    unitCount: 1,
    marketValue: 2.5,
    unrealizedPnl: -7.5,
    itemsWithoutMarketPrice: 0,
    pricesAsOf: AT,
    periodProfit: 5,
    periodMargin: 1 / 3,
    previousPeriodProfit: 0,
    revenue: 15,
    spend: 20,
    sellCount: 1,
    buyCount: 1,
  },
  "dashboard.timeseries": [
    { bucketStart: "2026-11-01", revenue: 15, spend: 20, profit: 5 },
  ],
  "dashboard.topProducts": [
    {
      productId: FIXTURE_IDS.productCard,
      name: productFixture.displayName,
      value: 5,
    },
  ],
  "imports.create": importPreviewFixture,
  "imports.list": [importBatchFixture],
  "imports.get": { batch: importBatchFixture, preview: importPreviewFixture },
  "imports.commit": {
    batch: { ...importBatchFixture, status: "committed", committedAt: AT },
    inserted: 1,
    skipped: 1,
    skippedRows: [{ row: 5, message: "Quantity must be a whole number." }],
  },
  "imports.revertPreview": { rows: 1, productsArchived: 1, productsKept: 0 },
  "imports.revert": {
    batch: {
      ...importBatchFixture,
      status: "reverted",
      committedAt: AT,
      revertedAt: AT,
    },
    deleted: 1,
    productsArchived: 1,
  },
  "audit.list": [auditEntryFixture],
  "settings.get": settingsFixture,
  "settings.putPokewalletKey": { ...settingsFixture, quota: null },
  "settings.deletePokewalletKey": {
    pokewallet: { configured: false, source: null },
    quota: null,
  },
  "settings.putThumbnails": { tcgplayer: true },
  "thumbnails.get": { tcgplayer: false },
  "marketLimits.get": marketLimitsFixture,
  "marketLimits.save": {
    ...marketLimitsFixture,
    buy: { ...marketLimitsFixture.buy, limits: [30, 45, 55, 75], custom: true },
  },
  "marketLimits.reset": marketLimitsFixture,
  "health.live": { ok: true },
  "health.ready": { ok: true, db: true, migrations: true },
};
