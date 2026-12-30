import { type MarketLimits, VARIANTS } from "@hobbystall/shared";
import { sql } from "drizzle-orm";
import {
  type AnyPgColumn,
  bigint,
  bigserial,
  boolean,
  check,
  customType,
  date,
  index,
  inet,
  integer,
  jsonb,
  numeric,
  pgEnum,
  pgTable,
  pgView,
  smallint,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

const citext = customType<{ data: string }>({ dataType: () => "citext" });
const bytea = customType<{ data: Buffer; driverData: Buffer }>({
  dataType: () => "bytea",
});

const id = () => uuid("id").primaryKey().defaultRandom();
const createdAt = () =>
  timestamp("created_at", { withTimezone: true, mode: "date" })
    .notNull()
    .defaultNow();
const tsz = (name: string) =>
  timestamp(name, { withTimezone: true, mode: "date" });
const money = (name: string) =>
  numeric(name, { precision: 14, scale: 2, mode: "number" });

export const userRole = pgEnum("user_role", ["admin", "editor", "viewer"]);
export const productKind = pgEnum("product_kind", ["card", "sealed"]);
export const productSource = pgEnum("product_source", [
  "manual",
  "catalog",
  "pokewallet",
  "import",
]);

export const users = pgTable(
  "users",
  {
    id: id(),
    email: citext("email").notNull().unique(),
    displayName: text("display_name").notNull(),
    googleSubject: text("google_subject"),
    role: userRole("role").notNull().default("viewer"),
    entryPayRate: numeric("entry_pay_rate", {
      precision: 14,
      scale: 2,
      mode: "number",
    })
      .notNull()
      .default(0),
    // The API always sets this from ENTRY_PAY_DEFAULT_CURRENCY; the column default only covers raw SQL.
    entryPayCurrency: text("entry_pay_currency", { enum: ["VND", "USD"] })
      .notNull()
      .default("VND"),
    // Null follows the deployment default.
    buyMarketLimits: jsonb("buy_market_limits").$type<MarketLimits>(),
    sellMarketLimits: jsonb("sell_market_limits").$type<MarketLimits>(),
    disabledAt: tsz("disabled_at"),
    lastLoginAt: tsz("last_login_at"),
    createdAt: createdAt(),
    updatedAt: tsz("updated_at").notNull().defaultNow(),
  },
  (t) => [
    check(
      "users_entry_pay_currency_check",
      sql`${t.entryPayCurrency} IN ('VND', 'USD')`,
    ),
    uniqueIndex("users_google_subject_idx").on(t.googleSubject),
  ],
);

export const entryPayments = pgTable(
  "entry_payments",
  {
    id: id(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id),
    paidOn: date("paid_on", { mode: "string" }).notNull(),
    amount: numeric("amount", {
      precision: 14,
      scale: 2,
      mode: "number",
    }).notNull(),
    currency: text("currency", { enum: ["VND", "USD"] })
      .notNull()
      .default("VND"),
    createdBy: uuid("created_by").references(() => users.id),
    createdAt: createdAt(),
    updatedAt: tsz("updated_at").notNull().defaultNow(),
  },
  (t) => [
    index("entry_payments_user_date_idx").on(t.userId, t.paidOn.desc()),
    check("entry_payments_amount_positive", sql`${t.amount} > 0`),
    check(
      "entry_payments_currency_check",
      sql`${t.currency} IN ('VND', 'USD')`,
    ),
  ],
);

export const sessions = pgTable(
  "sessions",
  {
    id: text("id").primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    expiresAt: tsz("expires_at").notNull(),
    lastSeenAt: tsz("last_seen_at").notNull().defaultNow(),
    ip: inet("ip"),
    userAgent: text("user_agent"),
    createdAt: createdAt(),
  },
  (t) => [
    index("sessions_user_id_idx").on(t.userId),
    index("sessions_expires_at_idx").on(t.expiresAt),
  ],
);

const DISPLAY_NAME_SQL = sql.raw(
  `CASE WHEN variant = 'Normal' THEN name ELSE name || ' (' || variant || ')' END`,
);

export const products = pgTable(
  "products",
  {
    id: id(),
    name: text("name").notNull(),
    variant: text("variant", { enum: VARIANTS }).notNull().default("Normal"),
    displayName: text("display_name")
      .generatedAlwaysAs(DISPLAY_NAME_SQL)
      .notNull(),
    // Postgres forbids generated columns that read other generated columns, so the display expression repeats.
    nameKey: text("name_key")
      .generatedAlwaysAs(
        sql`lower(regexp_replace(trim(${DISPLAY_NAME_SQL}), '\\s+', ' ', 'g'))`,
      )
      .notNull(),
    category: text("category"),
    kind: productKind("kind").notNull().default("card"),
    source: productSource("source").notNull().default("manual"),
    setName: text("set_name"),
    cardNumber: text("card_number"),
    rarity: text("rarity"),
    pokewalletCardId: text("pokewallet_card_id"),
    mergedIntoId: uuid("merged_into_id").references(
      (): AnyPgColumn => products.id,
    ),
    pokewalletExcludedAt: tsz("pokewallet_excluded_at"),
    marketPrice: money("market_price"),
    marketPriceAt: tsz("market_price_at"),
    lowStockThreshold: integer("low_stock_threshold").notNull().default(1),
    archivedAt: tsz("archived_at"),
    needsAttention: boolean("needs_attention").notNull().default(false),
    createdAt: createdAt(),
    updatedAt: tsz("updated_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("products_name_key_idx")
      .on(t.nameKey)
      .where(sql`${t.archivedAt} IS NULL`),
    index("products_display_name_trgm_idx").using(
      "gin",
      sql`${t.displayName} gin_trgm_ops`,
    ),
    index("products_category_idx").on(t.category),
    index("products_pokewallet_card_id_idx").on(t.pokewalletCardId),
    index("products_merged_into_idx").on(t.mergedIntoId),
    check("products_name_len", sql`char_length(${t.name}) BETWEEN 1 AND 200`),
    check(
      "products_variant_check",
      sql`${t.variant} IN ('Normal', 'Reverse Holo', 'Holofoil', 'Poké Ball', 'Master Ball')`,
    ),
    check(
      "products_category_len",
      sql`${t.category} IS NULL OR char_length(${t.category}) <= 200`,
    ),
    check(
      "products_pokewallet_card_id_check",
      sql`${t.pokewalletCardId} IS NULL OR ${t.pokewalletCardId} ~ '^[A-Za-z0-9_-]{1,128}$'`,
    ),
    check(
      "products_market_price_range",
      sql`${t.marketPrice} IS NULL OR (${t.marketPrice} >= 0 AND ${t.marketPrice} <= 1000000000)`,
    ),
    check(
      "products_low_stock_threshold_check",
      sql`${t.lowStockThreshold} >= 0`,
    ),
  ],
);

export const counterparties = pgTable(
  "counterparties",
  {
    id: id(),
    kind: text("kind", { enum: ["supplier", "customer"] }).notNull(),
    name: text("name").notNull(),
    archivedAt: tsz("archived_at"),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("counterparties_kind_name_idx").on(
      t.kind,
      sql`lower(${t.name})`,
    ),
    check(
      "counterparties_kind_check",
      sql`${t.kind} IN ('supplier', 'customer')`,
    ),
    check(
      "counterparties_name_len",
      sql`char_length(${t.name}) BETWEEN 1 AND 200`,
    ),
  ],
);

export const importBatches = pgTable(
  "import_batches",
  {
    id: id(),
    kind: text("kind", {
      enum: [
        "buy",
        "sell",
        "conversions",
        "config",
        "product_list",
        "sealed_list",
      ],
    }).notNull(),
    filename: text("filename").notNull(),
    fileSha256: text("file_sha256").notNull(),
    status: text("status", {
      enum: ["previewed", "committed", "reverted", "failed"],
    })
      .notNull()
      .default("previewed"),
    preview: jsonb("preview"),
    rowCount: integer("row_count").notNull().default(0),
    errorCount: integer("error_count").notNull().default(0),
    createdBy: uuid("created_by").references(() => users.id),
    createdAt: createdAt(),
    committedAt: tsz("committed_at"),
    revertedAt: tsz("reverted_at"),
  },
  (t) => [
    index("import_batches_kind_sha_idx").on(t.kind, t.fileSha256),
    check(
      "import_batches_kind_check",
      sql`${t.kind} IN ('buy', 'sell', 'conversions', 'config', 'product_list', 'sealed_list')`,
    ),
    check(
      "import_batches_status_check",
      sql`${t.status} IN ('previewed', 'committed', 'reverted', 'failed')`,
    ),
  ],
);

export const transactions = pgTable(
  "transactions",
  {
    id: id(),
    type: text("type", { enum: ["buy", "sell"] }).notNull(),
    occurredOn: date("occurred_on", { mode: "string" }).notNull(),
    productId: uuid("product_id")
      .notNull()
      .references(() => products.id),
    productNameSnapshot: text("product_name_snapshot"),
    productSetSnapshot: text("product_set_snapshot"),
    quantity: integer("quantity").notNull(),
    unitPrice: money("unit_price").notNull(),
    total: numeric("total", {
      precision: 28,
      scale: 2,
      mode: "number",
    }).notNull(),
    marketPrice: money("market_price"),
    counterpartyId: uuid("counterparty_id").references(() => counterparties.id),
    note: text("note").notNull().default(""),
    needsAttention: boolean("needs_attention").notNull().default(false),
    createdBy: uuid("created_by").references(() => users.id),
    createdAt: createdAt(),
    voidedAt: tsz("voided_at"),
    voidedBy: uuid("voided_by").references(() => users.id),
    voidReason: text("void_reason"),
    replacesId: uuid("replaces_id").references(
      (): AnyPgColumn => transactions.id,
    ),
    importBatchId: uuid("import_batch_id").references(() => importBatches.id, {
      onDelete: "set null",
    }),
    sourceRow: integer("source_row"),
  },
  (t) => [
    index("transactions_product_active_idx")
      .on(t.productId)
      .where(sql`${t.voidedAt} IS NULL`),
    index("transactions_occurred_on_idx").on(t.occurredOn.desc()),
    index("transactions_type_occurred_on_idx").on(t.type, t.occurredOn),
    index("transactions_counterparty_idx").on(t.counterpartyId),
    index("transactions_import_batch_idx").on(t.importBatchId),
    index("transactions_replaces_idx").on(t.replacesId),
    check("transactions_type_check", sql`${t.type} IN ('buy', 'sell')`),
    check(
      "transactions_quantity_range",
      sql`${t.quantity} > 0 AND ${t.quantity} <= 1000000000`,
    ),
    check(
      "transactions_unit_price_range",
      sql`${t.unitPrice} >= 0 AND ${t.unitPrice} <= 1000000000`,
    ),
    check("transactions_total_range", sql`${t.total} >= 0`),
    check(
      "transactions_market_price_range",
      sql`${t.marketPrice} IS NULL OR (${t.marketPrice} >= 0 AND ${t.marketPrice} <= 1000000000)`,
    ),
    check("transactions_note_len", sql`char_length(${t.note}) <= 1000`),
  ],
);

export const conversions = pgTable(
  "conversions",
  {
    id: id(),
    occurredOn: date("occurred_on", { mode: "string" }).notNull(),
    fromProductId: uuid("from_product_id")
      .notNull()
      .references(() => products.id),
    fromProductNameSnapshot: text("from_product_name_snapshot"),
    fromProductSetSnapshot: text("from_product_set_snapshot"),
    fromQty: integer("from_qty").notNull(),
    note: text("note").notNull().default(""),
    createdBy: uuid("created_by").references(() => users.id),
    createdAt: createdAt(),
    voidedAt: tsz("voided_at"),
    voidedBy: uuid("voided_by").references(() => users.id),
    voidReason: text("void_reason"),
    replacesId: uuid("replaces_id").references(
      (): AnyPgColumn => conversions.id,
    ),
    importBatchId: uuid("import_batch_id").references(() => importBatches.id, {
      onDelete: "set null",
    }),
    sourceRow: integer("source_row"),
  },
  (t) => [
    index("conversions_from_product_idx").on(t.fromProductId),
    index("conversions_occurred_on_idx").on(t.occurredOn.desc()),
    index("conversions_import_batch_idx").on(t.importBatchId),
    check(
      "conversions_from_qty_range",
      sql`${t.fromQty} > 0 AND ${t.fromQty} <= 1000000000`,
    ),
    check("conversions_note_len", sql`char_length(${t.note}) <= 1000`),
  ],
);

export const conversionLines = pgTable(
  "conversion_lines",
  {
    id: id(),
    conversionId: uuid("conversion_id")
      .notNull()
      .references(() => conversions.id, { onDelete: "cascade" }),
    lineNo: smallint("line_no").notNull(),
    toProductId: uuid("to_product_id")
      .notNull()
      .references(() => products.id),
    toProductNameSnapshot: text("to_product_name_snapshot"),
    toProductSetSnapshot: text("to_product_set_snapshot"),
    toQty: integer("to_qty").notNull(),
    costTransferred: money("cost_transferred").notNull().default(0),
    unitCostAfter: numeric("unit_cost_after", {
      precision: 18,
      scale: 6,
      mode: "number",
    })
      .generatedAlwaysAs(sql.raw("cost_transferred / to_qty"))
      .notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    unique("conversion_lines_conversion_line_no_key").on(
      t.conversionId,
      t.lineNo,
    ),
    index("conversion_lines_to_product_idx").on(t.toProductId),
    check("conversion_lines_line_no_range", sql`${t.lineNo} BETWEEN 1 AND 20`),
    check(
      "conversion_lines_to_qty_range",
      sql`${t.toQty} > 0 AND ${t.toQty} <= 1000000000`,
    ),
    check(
      "conversion_lines_cost_range",
      sql`${t.costTransferred} >= 0 AND ${t.costTransferred} <= 1000000000`,
    ),
  ],
);

export const productMerges = pgTable(
  "product_merges",
  {
    id: id(),
    sourceProductId: uuid("source_product_id").references(() => products.id),
    targetProductId: uuid("target_product_id")
      .notNull()
      .references(() => products.id),
    survivorBefore: jsonb("survivor_before").notNull(),
    survivorAfter: jsonb("survivor_after").notNull(),
    createdBy: uuid("created_by").references(() => users.id),
    createdAt: createdAt(),
    undoneAt: tsz("undone_at"),
    undoneBy: uuid("undone_by").references(() => users.id),
    /** Shared by the pairwise rows of one multi-product merge; undo reverses the whole group. */
    groupId: uuid("group_id"),
  },
  (t) => [
    index("product_merges_created_at_idx").on(t.createdAt.desc()),
    index("product_merges_group_idx").on(t.groupId),
    index("product_merges_source_idx").on(t.sourceProductId),
    index("product_merges_target_idx").on(t.targetProductId),
    check(
      "product_merges_distinct_products_check",
      sql`${t.sourceProductId} <> ${t.targetProductId}`,
    ),
  ],
);

export const productMergeMoves = pgTable(
  "product_merge_moves",
  {
    id: id(),
    mergeId: uuid("merge_id")
      .notNull()
      .references(() => productMerges.id, { onDelete: "cascade" }),
    movementType: text("movement_type", {
      enum: ["transaction", "conversion_from", "conversion_to"],
    }).notNull(),
    movementId: uuid("movement_id").notNull(),
    previousProductId: uuid("previous_product_id")
      .notNull()
      .references(() => products.id),
    productNameSnapshot: text("product_name_snapshot"),
    productSetSnapshot: text("product_set_snapshot"),
    createdAt: createdAt(),
  },
  (t) => [
    unique("product_merge_moves_merge_type_id_key").on(
      t.mergeId,
      t.movementType,
      t.movementId,
    ),
    index("product_merge_moves_movement_idx").on(t.movementType, t.movementId),
    check(
      "product_merge_moves_type_check",
      sql`${t.movementType} IN ('transaction', 'conversion_from', 'conversion_to')`,
    ),
  ],
);

export const pokewalletCache = pgTable(
  "pokewallet_cache",
  {
    key: text("key").primaryKey(),
    kind: text("kind", {
      enum: ["search", "sets", "set_cards", "card", "image"],
    }).notNull(),
    body: jsonb("body"),
    bytes: bytea("bytes"),
    contentType: text("content_type"),
    fetchedAt: tsz("fetched_at").notNull().defaultNow(),
    expiresAt: tsz("expires_at").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    index("pokewallet_cache_expires_at_idx").on(t.expiresAt),
    check(
      "pokewallet_cache_kind_check",
      sql`${t.kind} IN ('search', 'sets', 'set_cards', 'card', 'image')`,
    ),
  ],
);

export const pokewalletQuota = pgTable(
  "pokewallet_quota",
  {
    id: smallint("id").primaryKey(),
    hourRemaining: integer("hour_remaining"),
    dayRemaining: integer("day_remaining"),
    updatedAt: tsz("updated_at").notNull().defaultNow(),
    createdAt: createdAt(),
  },
  (t) => [check("pokewallet_quota_singleton", sql`${t.id} = 1`)],
);

export const priceSnapshots = pgTable(
  "price_snapshots",
  {
    id: bigserial("id", { mode: "bigint" }).primaryKey(),
    pokewalletCardId: text("pokewallet_card_id").notNull(),
    variant: text("variant").notNull(),
    market: money("market"),
    low: money("low"),
    mid: money("mid"),
    high: money("high"),
    directLow: money("direct_low"),
    priceUpdatedAt: tsz("price_updated_at"),
    fetchedAt: tsz("fetched_at").notNull().defaultNow(),
    createdAt: createdAt(),
  },
  (t) => [
    index("price_snapshots_card_variant_fetched_idx").on(
      t.pokewalletCardId,
      t.variant,
      t.fetchedAt.desc(),
    ),
  ],
);

export const settings = pgTable("settings", {
  key: text("key").primaryKey(),
  value: jsonb("value").notNull(),
  updatedBy: uuid("updated_by").references(() => users.id, {
    onDelete: "set null",
  }),
  updatedAt: tsz("updated_at").notNull().defaultNow(),
  createdAt: createdAt(),
});

export const auditLog = pgTable(
  "audit_log",
  {
    id: bigserial("id", { mode: "bigint" }).primaryKey(),
    at: tsz("at").notNull().defaultNow(),
    userId: uuid("user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    action: text("action").notNull(),
    entityType: text("entity_type"),
    entityId: text("entity_id"),
    before: jsonb("before"),
    after: jsonb("after"),
    ip: inet("ip"),
    requestId: text("request_id"),
    createdAt: createdAt(),
  },
  (t) => [
    index("audit_log_entity_idx").on(t.entityType, t.entityId),
    index("audit_log_at_idx").on(t.at.desc()),
    index("audit_log_user_idx").on(t.userId),
  ],
);

/** `drizzle/0001_inventory_views.sql`; one row per non-voided ledger movement. */
export const inventoryMovements = pgView("inventory_movements", {
  productId: uuid("product_id").notNull(),
  occurredOn: date("occurred_on", { mode: "string" }).notNull(),
  kind: text("kind", {
    enum: ["buy", "sell", "convert_out", "convert_in"],
  }).notNull(),
  refId: uuid("ref_id").notNull(),
  qtyIn: integer("qty_in").notNull(),
  costIn: numeric("cost_in", { mode: "number" }).notNull(),
  qtyOut: integer("qty_out").notNull(),
  revenue: numeric("revenue", { mode: "number" }).notNull(),
  sellQty: integer("sell_qty").notNull(),
}).existing();

/** `drizzle/0001_inventory_views.sql`; the live Inventory tab. */
export const inventorySummary = pgView("inventory_summary", {
  productId: uuid("product_id").notNull(),
  name: text("name").notNull(),
  category: text("category").notNull(),
  inStock: bigint("in_stock", { mode: "number" }).notNull(),
  avgBuyCost: numeric("avg_buy_cost", { mode: "number" }).notNull(),
  inventoryValue: numeric("inventory_value", { mode: "number" }).notNull(),
  sellQty: bigint("sell_qty", { mode: "number" }).notNull(),
  avgSoldPrice: numeric("avg_sold_price", { mode: "number" }).notNull(),
  totalProfit: numeric("total_profit", { mode: "number" }).notNull(),
  profitMargin: numeric("profit_margin", { mode: "number" }).notNull(),
}).existing();
