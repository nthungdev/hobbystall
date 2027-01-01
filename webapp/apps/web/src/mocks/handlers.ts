import {
  API_BASE_PATH,
  apiRoutes,
  DAILY_QUOTA_MESSAGE,
  DEFAULT_MARKET_LIMITS,
  displayName,
  type EntryPayment,
  type ErrorCode,
  errorForStatus,
  HOURLY_QUOTA_MESSAGE,
  type JsonRouteKey,
  KEY_MISSING_MESSAGE,
  type MarketLimitSide,
  type Meta,
  marketPriceForVariant,
  normalizeKey,
  type Product,
  type ProductKind,
  productName,
  responseFixtures,
  saveMarketLimitsRequestSchema,
  type Transaction,
  type Variant,
  validationErrorFrom,
} from "@hobbystall/shared";
import { delay, type HttpHandler, HttpResponse, http } from "msw";
import {
  createDb,
  detailedCard,
  findProductByKey,
  inventoryRows,
  type MockDb,
  mockId,
  summary,
} from "./db";

const latency = import.meta.env.MODE === "test" ? 0 : 220;
const NOW = () => new Date().toISOString();

function url(path: string): string {
  // Hono regex constraints (":kind{…}") are not msw syntax.
  return API_BASE_PATH + path.replace(/\{[^}]*\}/g, "");
}

function ok(data: unknown, meta?: Meta, status = 200) {
  return HttpResponse.json(meta ? { data, meta } : { data }, { status });
}

type MergeGroupBody = {
  productIds: string[];
  final:
    | { source: "pokewallet"; cardId: string; variant?: Variant }
    | {
        source: "manual";
        name: string;
        setName: string | null;
        variant?: Variant;
      };
};

function buildMergeWarnings(
  rows: Product[],
  mixedVariants: boolean,
  variant: Variant,
  card: ReturnType<typeof detailedCard> | null,
): string[] {
  const cards = new Set(
    rows.flatMap((p) => (p.pokewalletCardId ? [p.pokewalletCardId] : [])),
  );
  const warnings: string[] = [];
  if (mixedVariants) {
    warnings.push(
      `The selected products have different variants. Their stock is combined as ${variant}, and average cost is recalculated over all buys, so stock value and profit can change.`,
    );
  }
  if (cards.size > 1) {
    warnings.push(
      `The selected products are linked to ${cards.size} different PokeWallet cards. Only the final product's link is kept.`,
    );
  }
  if (!card && cards.size) {
    warnings.push(
      "The merged product will be marked Not on PokeWallet, and its PokeWallet link will be removed.",
    );
  }
  return warnings;
}

type MergeVariantResult =
  | { ok: false; error: Response }
  | { ok: true; mixedVariants: boolean; variant: Variant };

type MergePlanSuccess = {
  ok: true;
  survivor: Product;
  selected: Product[];
  card: ReturnType<typeof detailedCard> | null;
  preview: {
    survivorProductId: string;
    finalName: string;
    finalDisplayName: string;
    finalSetName: string | null;
    variant: Variant;
    products: {
      productId: string;
      displayName: string;
      setName: string | null;
      pokewalletCardId: string | null;
      transactionCount: number;
      conversionInputCount: number;
      conversionOutputCount: number;
    }[];
    warnings: string[];
    impactHash: string;
  };
};

type MergePlanResult = { ok: false; error: Response } | MergePlanSuccess;

function validateMergeVariant(
  rows: Product[],
  requestedVariant: Variant | undefined,
): MergeVariantResult {
  const mixedVariants = new Set(rows.map((p) => p.variant)).size > 1;
  if (mixedVariants && !requestedVariant) {
    return {
      ok: false,
      error: fail(
        409,
        "CONFLICT",
        "The selected products have different variants. Choose the final variant.",
      ),
    };
  }
  if (
    !mixedVariants &&
    requestedVariant &&
    requestedVariant !== rows[0]!.variant
  ) {
    return {
      ok: false,
      error: fail(
        409,
        "CONFLICT",
        `The selected products are all ${rows[0]!.variant}. A final variant can only be chosen when their variants differ.`,
      ),
    };
  }
  return {
    ok: true,
    mixedVariants,
    variant: requestedVariant ?? rows[0]!.variant,
  };
}

/** Mirrors the API's merge-group rules closely enough for the mock app. */
function mergePlan(db: MockDb, body: MergeGroupBody): MergePlanResult {
  const selected = body.productIds.map((id) =>
    db.products.find((p) => p.id === id && !(p.archivedAt || p.mergedIntoId)),
  );
  if (selected.some((p) => !p))
    return {
      ok: false,
      error: fail(
        409,
        "CONFLICT",
        "One of the selected products is archived or already merged.",
      ),
    };
  const rows = selected as Product[];
  const variantCheck = validateMergeVariant(rows, body.final.variant);
  if (!variantCheck.ok) return variantCheck;
  const { mixedVariants, variant } = variantCheck;
  const card =
    body.final.source === "pokewallet"
      ? (db.cards
          .filter((c) => c.id === (body.final as { cardId: string }).cardId)
          .map(detailedCard)[0] ?? null)
      : null;
  if (body.final.source === "pokewallet" && !card)
    return { ok: false, error: fail(404, "NOT_FOUND", "Card not found.") };
  const history = (p: Product) =>
    db.transactions.filter((t) => t.product.id === p.id).length;
  const linked = card ? rows.filter((p) => p.pokewalletCardId === card.id) : [];
  const survivor = [...(linked.length ? linked : rows)].sort(
    (a, b) => history(b) - history(a) || a.createdAt.localeCompare(b.createdAt),
  )[0]!;
  const finalName = card
    ? productName(card)
    : (body.final as { name: string }).name;
  const finalSetName = card
    ? card.setName || null
    : (body.final as { setName: string | null }).setName;
  const owner = db.products.find(
    (p) =>
      !(p.archivedAt || p.mergedIntoId) &&
      p.displayName.toLowerCase() ===
        displayName(finalName, variant).toLowerCase(),
  );
  if (owner && !body.productIds.includes(owner.id))
    return {
      ok: false,
      error: fail(
        409,
        "CONFLICT",
        `${owner.displayName} already uses this name. Add it to the merge or choose another name.`,
      ),
    };
  const warnings = buildMergeWarnings(rows, mixedVariants, variant, card);
  return {
    ok: true,
    survivor,
    selected: rows,
    card,
    preview: {
      survivorProductId: survivor.id,
      finalName,
      finalDisplayName: displayName(finalName, variant),
      finalSetName,
      variant,
      products: rows.map((p) => ({
        productId: p.id,
        displayName: p.displayName,
        setName: p.setName,
        pokewalletCardId: p.pokewalletCardId,
        transactionCount: history(p),
        conversionInputCount: 0,
        conversionOutputCount: 0,
      })),
      warnings,
      impactHash: "a".repeat(64),
    },
  };
}

export function fail(
  status: number,
  code: ErrorCode,
  message: string,
  fields?: Record<string, string>,
) {
  return HttpResponse.json(
    {
      error: { code, message, ...(fields ? { fields } : {}) },
      requestId: "mock-" + Date.now(),
    },
    { status },
  );
}

function paged<T>(items: T[], params: URLSearchParams, extra?: Partial<Meta>) {
  const page = Math.max(1, Number(params.get("page") ?? 1) || 1);
  const pageSize = Math.min(
    200,
    Math.max(1, Number(params.get("pageSize") ?? 50) || 50),
  );
  const slice = items.slice((page - 1) * pageSize, page * pageSize);
  return ok(slice, { page, pageSize, total: items.length, ...extra });
}

function compare(a: unknown, b: unknown): number {
  if (typeof a === "number" && typeof b === "number") return a - b;
  return String(a ?? "").localeCompare(String(b ?? ""));
}

function sortBy<T>(
  items: T[],
  sort: string | null,
  pick: (item: T, field: string) => unknown,
): T[] {
  if (!sort) return items;
  const [field = "", dir = "asc"] = sort.split(":");
  const sign = dir === "desc" ? -1 : 1;
  return [...items].sort(
    (a, b) => compare(pick(a, field), pick(b, field)) * sign,
  );
}

let quota = { hour: 97, day: 990 };
function spendQuota() {
  quota = {
    hour: Math.max(0, quota.hour - 1),
    day: Math.max(0, quota.day - 1),
  };
  return { quota: { ...quota } };
}

/** Search text that triggers each PokeWallet error state in mock mode. */
function pokewalletFailure(q: string) {
  const t = q.toLowerCase();
  if (t.includes("nokey"))
    return fail(503, "POKEWALLET_KEY_MISSING", KEY_MISSING_MESSAGE);
  if (t.includes("badkey"))
    return fail(502, "POKEWALLET_UPSTREAM", errorForStatus(401));
  if (t.includes("quota"))
    return fail(
      429,
      "POKEWALLET_QUOTA",
      t.includes("daily") ? DAILY_QUOTA_MESSAGE : HOURLY_QUOTA_MESSAGE,
    );
  if (t.includes("offline")) return HttpResponse.error();
  if (t.includes("fivexx"))
    return fail(502, "POKEWALLET_UPSTREAM", errorForStatus(500));
  return null;
}

type Json = Record<string, unknown>;

function resolveProduct(db: MockDb, ref: Json | undefined): Product | null {
  if (!ref) return null;
  if (typeof ref.id === "string")
    return db.products.find((p) => p.id === ref.id) ?? null;
  const name = String(ref.name ?? "").trim();
  if (!name) return null;
  const variant = (ref.variant as Variant | undefined) || "Normal";
  const existing = findProductByKey(db, name, variant);
  if (existing) return existing;
  const product: Product = {
    id: mockId(),
    name,
    variant,
    displayName: displayName(name, variant),
    category: (ref.category as string | null) ?? null,
    kind: (ref.kind as ProductKind | undefined) ?? "card",
    source: "manual",
    setName: (ref.setName as string | null) ?? null,
    cardNumber: (ref.cardNumber as string | null) ?? null,
    rarity: (ref.rarity as string | null) ?? null,
    pokewalletCardId: (ref.pokewalletCardId as string | null) ?? null,
    mergedIntoId: null,
    pokewalletExcludedAt: null,
    marketPrice: null,
    marketPriceAt: null,
    lowStockThreshold: 1,
    needsAttention: false,
    archivedAt: null,
    createdAt: NOW(),
    updatedAt: NOW(),
  };
  db.products.push(product);
  return product;
}

function stockOf(db: MockDb, productId: string): number {
  return inventoryRows(db).find((r) => r.productId === productId)?.inStock ?? 0;
}

function resolveCounterparty(
  db: MockDb,
  body: Json,
  kind: "supplier" | "customer",
) {
  let cp =
    typeof body.counterpartyId === "string"
      ? db.counterparties.find((c) => c.id === body.counterpartyId)
      : undefined;
  const cpName =
    typeof body.counterpartyName === "string"
      ? body.counterpartyName.trim()
      : "";
  if (!cp && cpName) {
    cp = db.counterparties.find(
      (c) => c.kind === kind && c.name.toLowerCase() === cpName.toLowerCase(),
    );
    if (!cp) {
      cp = {
        id: mockId(),
        kind,
        name: cpName,
        archivedAt: null,
        createdAt: NOW(),
      };
      db.counterparties.push(cp);
    }
  }
  return cp ? { id: cp.id, kind: cp.kind, name: cp.name } : null;
}

function parseOptionalMarketPrice(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  return Number(value);
}

function buildTransaction(
  db: MockDb,
  body: Json,
  replacesId: string | null,
): Transaction | Response {
  const product = resolveProduct(db, body.product as Json | undefined);
  if (!product)
    return fail(400, "VALIDATION_ERROR", "Product name is required.", {
      "product.name": "Product name is required.",
    });
  const quantity = Number(body.quantity);
  const unitPrice = Number(body.unitPrice);
  if (!(quantity > 0))
    return fail(400, "VALIDATION_ERROR", "Quantity must be more than 0.", {
      quantity: "Quantity must be more than 0.",
    });
  if (!(unitPrice >= 0))
    return fail(
      400,
      "VALIDATION_ERROR",
      "Price must be a number of 0 or more.",
      { unitPrice: "Price must be a number of 0 or more." },
    );
  const type = body.type === "SELL" ? "sell" : "buy";
  const kind = type === "buy" ? "supplier" : "customer";
  return {
    id: mockId(),
    type,
    occurredOn: (body.date as string) || NOW().slice(0, 10),
    product: summary(product),
    originalProductName: null,
    originalProductSetName: null,
    quantity,
    unitPrice,
    total: Math.round(quantity * unitPrice * 100) / 100,
    marketPrice: parseOptionalMarketPrice(body.marketPrice),
    counterparty: resolveCounterparty(db, body, kind),
    note: String(body.note ?? ""),
    createdBy: { id: db.users[0]!.id, displayName: db.users[0]!.displayName },
    createdAt: NOW(),
    voidedAt: null,
    voidedBy: null,
    voidReason: null,
    replacesId,
    needsAttention: false,
    importBatchId: null,
    sourceRow: null,
  };
}

function buildUpdatedProduct(
  prev: Product,
  name: string,
  variant: Variant,
  body: Json,
): Product {
  const next: Product = {
    ...prev,
    name,
    variant,
    displayName: displayName(name, variant),
    updatedAt: NOW(),
  };
  if (body.kind !== undefined) next.kind = body.kind as Product["kind"];
  if (body.lowStockThreshold !== undefined)
    next.lowStockThreshold = Number(body.lowStockThreshold);
  if (body.marketPrice !== undefined) {
    next.marketPrice =
      body.marketPrice === null ? null : Number(body.marketPrice);
    next.marketPriceAt = NOW();
  }
  if (body.pokewalletCardId !== undefined)
    next.pokewalletCardId = body.pokewalletCardId as string | null;
  if (body.archived !== undefined)
    next.archivedAt = body.archived ? NOW() : null;
  return next;
}

function applyMergeGroup(db: MockDb, plan: MergePlanSuccess) {
  const { survivor, selected, card } = plan;
  for (const source of selected.filter((p) => p.id !== survivor.id)) {
    Object.assign(source, {
      archivedAt: NOW(),
      mergedIntoId: survivor.id,
      updatedAt: NOW(),
    });
    for (const t of db.transactions.filter((t) => t.product.id === source.id))
      t.product = summary(survivor);
  }
  const { finalName: name, variant } = plan.preview;
  const cardPatch: Partial<Product> = card
    ? {
        name,
        setName: card.setName || null,
        cardNumber: card.number || null,
        rarity: card.rarity || null,
        pokewalletCardId: card.id,
        pokewalletExcludedAt: null,
        source: "pokewallet" as const,
        marketPrice: marketPriceForVariant(card, variant),
        marketPriceAt: NOW(),
      }
    : {
        name,
        setName: plan.preview.finalSetName,
        pokewalletCardId: null,
        pokewalletExcludedAt: survivor.pokewalletExcludedAt ?? NOW(),
        ...(survivor.pokewalletCardId || survivor.variant !== variant
          ? { marketPrice: null, marketPriceAt: null }
          : {}),
      };
  Object.assign(survivor, cardPatch, {
    variant,
    displayName: displayName(name, variant),
    updatedAt: NOW(),
  });
  for (const t of db.transactions.filter((t) => t.product.id === survivor.id))
    t.product = summary(survivor);
  return survivor;
}

function matchesStockFilter(
  row: { inStock: number; lowStockThreshold: number },
  stock: string,
): boolean {
  if (stock === "positive") return row.inStock > 0;
  if (stock === "zero") return row.inStock === 0;
  if (stock === "negative") return row.inStock < 0;
  if (stock === "low") return row.inStock <= row.lowStockThreshold;
  return true;
}

function bucketStartForDate(occurredOn: string, bucket: "week" | "month") {
  const d = new Date(occurredOn + "T00:00:00Z");
  if (bucket === "week") {
    d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  } else {
    d.setUTCDate(1);
  }
  return d.toISOString().slice(0, 10);
}

function buildTimeseries(
  transactions: Transaction[],
  bucket: "week" | "month",
  from: string,
  to: string,
) {
  const map = new Map<
    string,
    { revenue: number; spend: number; profit: number }
  >();
  for (const t of transactions) {
    if (t.voidedAt || t.occurredOn < from || t.occurredOn > to) continue;
    const key = bucketStartForDate(t.occurredOn, bucket);
    const entry = map.get(key) ?? { revenue: 0, spend: 0, profit: 0 };
    if (t.type === "sell") {
      entry.revenue += t.total;
      entry.profit += t.total * 0.25;
    } else {
      entry.spend += t.total;
    }
    map.set(key, entry);
  }
  return [...map.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([bucketStart, v]) => ({ bucketStart, ...v }));
}

function applyUserPatch(
  db: MockDb,
  target: MockDb["users"][number],
  body: Json,
): Response | null {
  const admins = db.users.filter(
    (u) => u.role === "admin" && u.status === "active",
  );
  const demotingRole = Boolean(body.role && body.role !== "admin");
  const demoting =
    target.role === "admin" && (demotingRole || body.disabled === true);
  if (demoting && admins.length <= 1)
    return fail(409, "CONFLICT", "At least one admin is required.");
  if (body.role) target.role = body.role as "viewer";
  if (body.displayName) target.displayName = String(body.displayName);
  if (body.disabled !== undefined) {
    target.status = body.disabled ? "disabled" : "active";
    target.disabledAt = body.disabled ? NOW() : null;
  }
  return null;
}

function negativeWarning(db: MockDb, t: Transaction) {
  const stockAfter = stockOf(db, t.product.id);
  if (stockAfter >= 0 || t.type !== "sell") return { stockAfter };
  const before = stockAfter + t.quantity;
  return {
    stockAfter,
    warnings: [
      {
        code: "NEGATIVE_STOCK" as const,
        message: "Only " + before + " in stock. Inventory will go negative.",
        productId: t.product.id,
        stockAfter,
      },
    ],
  };
}

export const MOCK_THUMBNAILS_KEY = "hobbystall.mock.thumbnails";

export function createHandlers(db: MockDb = createDb()): HttpHandler[] {
  const r = (key: JsonRouteKey | "exports.csv" | "pokewallet.image") =>
    url(apiRoutes[key].path);
  const rates = new Map(
    db.users.map((person) => [person.id, person.role === "editor" ? 2000 : 0]),
  );
  const currencies = new Map<string, "VND" | "USD">(
    db.users.map((person) => [person.id, "VND"]),
  );
  const payments: EntryPayment[] = [
    {
      id: mockId(),
      userId: db.users.find((person) => person.role === "editor")!.id,
      paidOn: new Date().toISOString().slice(0, 10),
      amount: 50000,
      currency: "VND",
      createdAt: NOW(),
    },
  ];
  const entryPay = () =>
    db.users.map((person) => {
      const entryCount = db.transactions.filter(
        (transaction) =>
          transaction.createdBy?.id === person.id && !transaction.voidedAt,
      ).length;
      const rate = rates.get(person.id) ?? 0;
      const owed = entryCount * rate;
      const paid = payments
        .filter((payment) => payment.userId === person.id)
        .reduce((sum, payment) => sum + payment.amount, 0);
      return {
        userId: person.id,
        displayName: person.displayName,
        email: person.email,
        entryCount,
        rate,
        currency: currencies.get(person.id) ?? "VND",
        owed,
        paid,
        remaining: owed - paid,
      };
    });
  const user = () => {
    const base = db.users.find((u) => u.role === db.role) ?? db.users[0]!;
    return {
      id: base.id,
      email: base.email,
      displayName: base.displayName,
      role: db.role,
    };
  };
  const marketLimits = () => {
    const side = (key: MarketLimitSide) => ({
      limits: db.marketLimits[key] ?? DEFAULT_MARKET_LIMITS[key],
      defaults: DEFAULT_MARKET_LIMITS[key],
      custom: db.marketLimits[key] !== null,
    });
    return { buy: side("buy"), sell: side("sell") };
  };
  const requireSession = () =>
    db.loggedIn
      ? null
      : fail(
          401,
          "UNAUTHENTICATED",
          "Your session expired. Sign in again to continue.",
        );

  const specific: HttpHandler[] = [
    http.all(API_BASE_PATH + "/*", async () => {
      if (latency) await delay(latency);
      return requireSession() ?? undefined;
    }),
    http.get(r("auth.me"), () => ok({ user: user() })),
    http.post(r("auth.logout"), () => {
      db.loggedIn = false;
      return ok(null);
    }),

    http.get(r("pokewallet.search"), ({ request }) => {
      const params = new URL(request.url).searchParams;
      const q = (params.get("q") ?? "").trim();
      const failure = pokewalletFailure(q);
      if (failure) return failure;
      const words = normalizeKey(q).split(" ").filter(Boolean);
      let matches = db.cards.filter((c) =>
        words.every((w) =>
          normalizeKey(
            [c.name, c.number, c.setName, c.setCode].join(" "),
          ).includes(w),
        ),
      );
      if (!(matches.length || q.toLowerCase().includes("zzz")))
        matches = db.cards;
      const page = Number(params.get("page") ?? 1) || 1;
      const size = 6;
      const cards = matches.slice((page - 1) * size, page * size);
      return ok(
        {
          cards,
          page,
          total: matches.length,
          totalPages: Math.ceil(matches.length / size),
          hasMore: page * size < matches.length,
        },
        spendQuota(),
      );
    }),
    http.get(r("pokewallet.sets"), () => ok(db.sets, spendQuota())),
    http.get(r("pokewallet.setNames"), () =>
      ok([...new Set(db.sets.map((s) => s.name))], spendQuota()),
    ),
    http.get(r("pokewallet.setCards"), ({ params, request }) => {
      const set = db.sets.find((s) => s.id === params.setId);
      const page =
        Number(new URL(request.url).searchParams.get("page") ?? 1) || 1;
      const all = db.cards.filter((c) => c.setName === set?.name);
      const cards = all.slice((page - 1) * 200, page * 200);
      return ok(
        { cards, page, total: all.length, totalPages: 1, hasMore: false },
        spendQuota(),
      );
    }),
    http.get(r("pokewallet.card"), ({ params }) => {
      const card = db.cards.find((c) => c.id === params.id);
      if (!card)
        return fail(502, "POKEWALLET_UPSTREAM", "Not found on PokeWallet.");
      return ok(detailedCard(card), spendQuota());
    }),
    http.get(r("pokewallet.quota"), () => ok({ ...quota, updatedAt: NOW() })),
    http.get(r("pokewallet.image"), ({ params }) => {
      if (String(params.id).includes("etb"))
        return new HttpResponse(null, { status: 404 });
      const hue = (String(params.id).length * 47) % 360;
      const svg =
        `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 63 88"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1">` +
        `<stop offset="0" stop-color="hsl(${hue} 70% 60%)"/><stop offset="1" stop-color="hsl(${(hue + 60) % 360} 70% 40%)"/></linearGradient></defs>` +
        `<rect width="63" height="88" rx="4" fill="url(#g)"/><rect x="5" y="8" width="53" height="38" rx="2" fill="white" fill-opacity="0.35"/></svg>`;
      return new HttpResponse(svg, {
        headers: { "Content-Type": "image/svg+xml" },
      });
    }),

    http.get(r("products.list"), ({ request }) => {
      const params = new URL(request.url).searchParams;
      const q = normalizeKey(params.get("q") ?? "");
      const kind = params.get("kind");
      let list = db.products.filter(
        (p) =>
          (params.get("includeArchived") === "true" || !p.archivedAt) &&
          (!kind || p.kind === kind),
      );
      if (q)
        list = list.filter((p) =>
          normalizeKey(
            [p.displayName, p.setName, p.cardNumber, p.category].join(" "),
          ).includes(q),
        );
      const link = params.get("pokewalletLink");
      if (link === "linked")
        list = list.filter((product) => !!product.pokewalletCardId);
      if (link === "unlinked")
        list = list.filter((product) => !product.pokewalletCardId);
      if (params.get("needsAttention") === "true")
        list = list.filter((product) => product.needsAttention);
      const meta =
        db.role === "admin"
          ? {
              unresolvedCount: db.products.filter(
                (product) => product.needsAttention && !product.archivedAt,
              ).length,
            }
          : undefined;
      return paged(
        sortBy(
          list,
          params.get("sort") ?? "displayName:asc",
          (p, f) => (p as Record<string, unknown>)[f],
        ),
        params,
        meta,
      );
    }),
    http.get(r("products.get"), ({ params }) => {
      const product = db.products.find((p) => p.id === params.id);
      return product
        ? ok(product)
        : fail(404, "NOT_FOUND", "Product not found.");
    }),
    http.get(r("products.categories"), () =>
      ok([
        ...new Set(
          db.products.map((p) => p.category).filter((c): c is string => !!c),
        ),
      ]),
    ),
    http.post(r("products.create"), async ({ request }) => {
      const product = resolveProduct(db, (await request.json()) as Json);
      return product
        ? ok(product, undefined, 201)
        : fail(400, "VALIDATION_ERROR", "Product name is required.");
    }),
    http.patch(r("products.update"), async ({ params, request }) => {
      const body = (await request.json()) as Json;
      const index = db.products.findIndex((p) => p.id === params.id);
      if (index === -1) return fail(404, "NOT_FOUND", "Product not found.");
      const prev = db.products[index]!;
      const name = typeof body.name === "string" ? body.name : prev.name;
      const variant = (body.variant as Variant | undefined) ?? prev.variant;
      const duplicate = findProductByKey(db, name, variant);
      if (duplicate && duplicate.id !== prev.id)
        return fail(
          409,
          "CONFLICT",
          "A product with that name and variant already exists.",
        );
      const next = buildUpdatedProduct(prev, name, variant, body);
      db.products[index] = next;
      return ok(next);
    }),

    http.post(r("products.link.preview"), async ({ params, request }) => {
      const { cardId } = (await request.json()) as { cardId: string };
      const product = db.products.find((p) => p.id === params.id);
      const card = db.cards.find((c) => c.id === cardId);
      if (!(product && card))
        return fail(404, "NOT_FOUND", "Product not found.");
      const name = productName(card);
      const active = db.products.filter(
        (p) => p.id !== product.id && !(p.archivedAt || p.mergedIntoId),
      );
      const mergeProducts = active.filter(
        (p) => p.pokewalletCardId === card.id && p.variant === product.variant,
      );
      const collision = active.find(
        (p) =>
          p.displayName === displayName(name, product.variant) &&
          !mergeProducts.includes(p),
      );
      const counts = {
        transactionCount: 0,
        conversionInputCount: 0,
        conversionOutputCount: 0,
      };
      return ok({
        productId: product.id,
        cardId,
        name,
        variant: product.variant,
        ...counts,
        collisionProductIds: collision ? [collision.id] : [],
        mergeProducts: mergeProducts.map((p) => ({
          productId: p.id,
          displayName: p.displayName,
          ...counts,
        })),
        impactHash: "a".repeat(64),
      });
    }),
    http.post(r("products.link.confirm"), async ({ params, request }) => {
      const { cardId } = (await request.json()) as { cardId: string };
      const product = db.products.find((p) => p.id === params.id);
      const card = db.cards.find((c) => c.id === cardId);
      if (!(product && card))
        return fail(404, "NOT_FOUND", "Product not found.");
      for (const duplicate of db.products.filter(
        (p) =>
          p.id !== product.id &&
          p.pokewalletCardId === card.id &&
          p.variant === product.variant &&
          !p.archivedAt,
      )) {
        duplicate.archivedAt = NOW();
        duplicate.mergedIntoId = product.id;
      }
      const name = productName(card);
      Object.assign(product, {
        name,
        displayName: displayName(name, product.variant),
        setName: card.setName || null,
        cardNumber: card.number || null,
        rarity: card.rarity || null,
        pokewalletCardId: card.id,
        source: "pokewallet",
        marketPrice: marketPriceForVariant(card, product.variant),
        marketPriceAt: NOW(),
        updatedAt: NOW(),
      });
      return ok(product);
    }),
    http.post(r("products.mergeGroup.preview"), async ({ request }) => {
      if (db.role !== "admin")
        return fail(403, "FORBIDDEN", "You do not have permission to do that.");
      const plan = mergePlan(db, (await request.json()) as MergeGroupBody);
      return plan.ok ? ok(plan.preview) : plan.error;
    }),
    http.post(r("products.mergeGroup"), async ({ request }) => {
      if (db.role !== "admin")
        return fail(403, "FORBIDDEN", "You do not have permission to do that.");
      const body = (await request.json()) as MergeGroupBody;
      const plan = mergePlan(db, body);
      if (!plan.ok) return plan.error;
      const survivor = applyMergeGroup(db, plan);
      return ok({ groupId: mockId(), product: survivor });
    }),
    http.patch(r("products.exclude"), async ({ params, request }) => {
      if (db.role !== "admin")
        return fail(403, "FORBIDDEN", "You do not have permission to do that.");
      const { excluded } = (await request.json()) as { excluded: boolean };
      const product = db.products.find((p) => p.id === params.id);
      if (!product) return fail(404, "NOT_FOUND", "Product not found.");
      product.pokewalletExcludedAt = excluded ? NOW() : null;
      product.updatedAt = NOW();
      return ok(product);
    }),

    http.patch(r("products.attention"), async ({ params, request }) => {
      const body = (await request.json()) as { needsAttention: boolean };
      if (db.role === "viewer" || (!body.needsAttention && db.role !== "admin"))
        return fail(403, "FORBIDDEN", "You do not have permission to do that.");
      const product = db.products.find((item) => item.id === params.id);
      if (!product) return fail(404, "NOT_FOUND", "Product not found.");
      product.needsAttention = body.needsAttention;
      product.updatedAt = NOW();
      return ok(product);
    }),

    http.get(r("counterparties.list"), ({ request }) => {
      const params = new URL(request.url).searchParams;
      const kind = params.get("kind");
      return ok(
        db.counterparties.filter(
          (c) =>
            (!kind || c.kind === kind) &&
            (params.get("includeArchived") === "true" || !c.archivedAt),
        ),
      );
    }),
    http.post(r("counterparties.create"), async ({ request }) => {
      const body = (await request.json()) as {
        kind: "supplier" | "customer";
        name: string;
      };
      const existing = db.counterparties.find(
        (c) =>
          c.kind === body.kind &&
          c.name.toLowerCase() === body.name.trim().toLowerCase(),
      );
      if (existing) return ok(existing, undefined, 201);
      const cp = {
        id: mockId(),
        kind: body.kind,
        name: body.name.trim(),
        archivedAt: null,
        createdAt: NOW(),
      };
      db.counterparties.push(cp);
      return ok(cp, undefined, 201);
    }),
    http.patch(r("counterparties.update"), async ({ params, request }) => {
      const body = (await request.json()) as {
        name?: string;
        archived?: boolean;
      };
      const cp = db.counterparties.find((c) => c.id === params.id);
      if (!cp) return fail(404, "NOT_FOUND", "Not found.");
      if (body.name !== undefined) cp.name = body.name.trim();
      if (body.archived !== undefined)
        cp.archivedAt = body.archived ? NOW() : null;
      return ok(cp);
    }),

    http.get(r("transactions.list"), ({ request }) => {
      const params = new URL(request.url).searchParams;
      const q = normalizeKey(params.get("q") ?? "");
      const includeVoided =
        params.get("includeVoided") === "true" ||
        params.get("includeVoided") === "1";
      const list = db.transactions.filter(
        (t) =>
          (includeVoided || !t.voidedAt) &&
          (params.get("needsAttention") !== "true" || t.needsAttention) &&
          (!params.get("type") || t.type === params.get("type")) &&
          (!params.get("from") || t.occurredOn >= params.get("from")!) &&
          (!params.get("to") || t.occurredOn <= params.get("to")!) &&
          (!params.get("productId") ||
            t.product.id === params.get("productId")) &&
          (!params.get("counterpartyId") ||
            t.counterparty?.id === params.get("counterpartyId")) &&
          (!q ||
            normalizeKey(
              [t.product.displayName, t.product.setName, t.note].join(" "),
            ).includes(q)),
      );
      const sorted = sortBy(
        list,
        params.get("sort") ?? "createdAt:desc",
        (t, f) =>
          f === "product"
            ? t.product.displayName
            : f === "counterparty"
              ? t.counterparty?.name
              : (t as Record<string, unknown>)[f],
      );
      const counted = list.filter((t) => !t.voidedAt);
      return paged(sorted, params, {
        ...(db.role === "admin"
          ? {
              unresolvedCount: db.transactions.filter(
                (t) => t.needsAttention && !t.voidedAt,
              ).length,
            }
          : {}),
        totals: {
          quantity: counted.reduce((s, t) => s + t.quantity, 0),
          total:
            Math.round(counted.reduce((s, t) => s + t.total, 0) * 100) / 100,
        },
      });
    }),
    http.get(r("transactions.get"), ({ params }) => {
      const t = db.transactions.find((x) => x.id === params.id);
      return t ? ok(t) : fail(404, "NOT_FOUND", "Transaction not found.");
    }),
    http.post(r("transactions.create"), async ({ request }) => {
      const t = buildTransaction(db, (await request.json()) as Json, null);
      if (t instanceof Response) return t;
      db.transactions.unshift(t);
      return ok({ transaction: t, ...negativeWarning(db, t) }, undefined, 201);
    }),
    http.post(r("transactions.amend"), async ({ params, request }) => {
      const old = db.transactions.find((x) => x.id === params.id);
      if (!old) return fail(404, "NOT_FOUND", "Transaction not found.");
      if (old.voidedAt)
        return fail(
          409,
          "CONFLICT",
          "This transaction was already changed. Reload and try again.",
        );
      const t = buildTransaction(db, (await request.json()) as Json, old.id);
      if (t instanceof Response) return t;
      t.createdAt = old.createdAt;
      t.createdBy = old.createdBy;
      t.needsAttention = old.needsAttention;
      old.voidedAt = NOW();
      old.voidReason = "amended";
      db.transactions.splice(db.transactions.indexOf(old), 0, t);
      return ok({ transaction: t, ...negativeWarning(db, t) }, undefined, 201);
    }),
    http.patch(r("transactions.assignment"), async ({ params, request }) => {
      if (db.role !== "admin")
        return fail(403, "FORBIDDEN", "You do not have permission to do that.");
      const t = db.transactions.find((x) => x.id === params.id);
      if (!t) return fail(404, "NOT_FOUND", "Transaction not found.");
      if (t.voidedAt)
        return fail(409, "CONFLICT", "Cannot reassign a voided transaction.");
      const body = (await request.json()) as { userId: string };
      const person = db.users.find(
        (x) => x.id === body.userId && !x.disabledAt,
      );
      if (!person)
        return fail(400, "VALIDATION_ERROR", "Choose an active user.");
      t.createdBy = { id: person.id, displayName: person.displayName };
      return ok(t);
    }),
    http.patch(r("transactions.attention"), async ({ params, request }) => {
      const body = (await request.json()) as { needsAttention: boolean };
      if (db.role === "viewer" || (!body.needsAttention && db.role !== "admin"))
        return fail(403, "FORBIDDEN", "You do not have permission to do that.");
      const t = db.transactions.find((x) => x.id === params.id);
      if (!t) return fail(404, "NOT_FOUND", "Transaction not found.");
      if (t.voidedAt)
        return fail(409, "CONFLICT", "Cannot flag a voided transaction.");
      t.needsAttention = body.needsAttention;
      return ok(t);
    }),
    http.post(r("transactions.void"), ({ params }) => {
      const t = db.transactions.find((x) => x.id === params.id);
      if (!t) return fail(404, "NOT_FOUND", "Transaction not found.");
      t.voidedAt = NOW();
      t.voidedBy = { id: user().id, displayName: user().displayName };
      return ok(t);
    }),
    http.post(r("transactions.unvoid"), ({ params }) => {
      if (db.role !== "admin")
        return fail(
          403,
          "FORBIDDEN",
          "You don't have permission to do that. Ask an admin for editor access.",
        );
      const t = db.transactions.find((x) => x.id === params.id);
      if (!t) return fail(404, "NOT_FOUND", "Transaction not found.");
      if (t.voidReason === "amended")
        return fail(
          409,
          "CONFLICT",
          "This transaction was replaced by an edit and cannot be restored.",
        );
      t.voidedAt = null;
      t.voidedBy = null;
      t.voidReason = null;
      return ok(t);
    }),

    http.get(r("conversions.list"), ({ request }) => {
      const params = new URL(request.url).searchParams;
      const includeVoided = params.get("includeVoided") === "true";
      return paged(
        db.conversions.filter((c) => includeVoided || !c.voidedAt),
        params,
      );
    }),
    http.post(r("conversions.create"), async ({ request }) => {
      const body = (await request.json()) as Json;
      const from = resolveProduct(db, body.fromProduct as Json);
      if (!from)
        return fail(
          400,
          "VALIDATION_ERROR",
          "Please fill in the Source Product details!",
        );
      const targets = (body.targets as Json[]) ?? [];
      const conversion = {
        id: mockId(),
        occurredOn: (body.date as string) || NOW().slice(0, 10),
        fromProduct: summary(from),
        originalFromProductName: null,
        originalFromProductSetName: null,
        fromQty: Number(body.fromQty),
        note: String(body.note ?? ""),
        lines: targets.map((t, i) => {
          const p = resolveProduct(db, t.product as Json)!;
          const toQty = Number(t.toQty);
          const cost = Number(t.costTransferred ?? 0);
          return {
            id: mockId(),
            lineNo: i + 1,
            product: summary(p),
            originalProductName: null,
            originalProductSetName: null,
            toQty,
            costTransferred: cost,
            unitCostAfter: cost / toQty,
          };
        }),
        createdBy: { id: user().id, displayName: user().displayName },
        createdAt: NOW(),
        voidedAt: null,
        voidedBy: null,
        voidReason: null,
        replacesId: null,
        importBatchId: null,
        sourceRow: null,
      };
      db.conversions.unshift(conversion);
      return ok({ conversion }, undefined, 201);
    }),
    http.post(r("conversions.void"), ({ params }) => {
      const c = db.conversions.find((x) => x.id === params.id);
      if (!c) return fail(404, "NOT_FOUND", "Not found.");
      c.voidedAt = NOW();
      return ok(c);
    }),
    http.post(r("conversions.unvoid"), ({ params }) => {
      const c = db.conversions.find((x) => x.id === params.id);
      if (!c) return fail(404, "NOT_FOUND", "Not found.");
      c.voidedAt = null;
      return ok(c);
    }),

    http.get(r("inventory.list"), ({ request }) => {
      const params = new URL(request.url).searchParams;
      const q = normalizeKey(params.get("q") ?? "");
      const stock = params.get("stock") ?? "all";
      let rows = inventoryRows(db).filter(
        (row) => !q || normalizeKey(row.name + " " + row.category).includes(q),
      );
      rows = rows.filter((row) => matchesStockFilter(row, stock));
      const productIds = params.get("productIds")?.split(",");
      if (productIds)
        rows = rows.filter((row) => productIds.includes(row.productId));
      const sorted = sortBy(
        rows,
        params.get("sort") ?? "name:asc",
        (row, f) => (row as Record<string, unknown>)[f],
      );
      const priced = rows.filter((x) => x.marketValue !== null);
      return paged(sorted, params, {
        totals: {
          items: rows.length,
          inStock: rows.reduce((s, x) => s + x.inStock, 0),
          inventoryValue: rows.reduce((s, x) => s + x.inventoryValue, 0),
          marketValue: priced.reduce((s, x) => s + (x.marketValue ?? 0), 0),
          unrealizedPnl: priced.reduce((s, x) => s + (x.unrealizedPnl ?? 0), 0),
          totalProfit: rows.reduce((s, x) => s + x.totalProfit, 0),
          itemsWithoutMarketPrice: rows.length - priced.length,
        },
      });
    }),
    http.get(r("inventory.get"), ({ params }) => {
      const row =
        inventoryRows(db).find((x) => x.productId === params.productId) ?? null;
      let running = 0;
      const movements = db.transactions
        .filter((t) => !t.voidedAt && t.product.id === params.productId)
        .sort((a, b) => a.occurredOn.localeCompare(b.occurredOn))
        .map((t) => {
          const qtyDelta = t.type === "buy" ? t.quantity : -t.quantity;
          running += qtyDelta;
          return {
            date: t.occurredOn,
            kind: t.type,
            refId: t.id,
            qtyDelta,
            amount: t.total,
            runningStock: running,
          };
        });
      return ok({ row, movements });
    }),

    http.get(r("dashboard.summary"), ({ request }) => {
      const params = new URL(request.url).searchParams;
      const from = params.get("from") ?? "0000";
      const to = params.get("to") ?? "9999";
      const inPeriod = db.transactions.filter(
        (t) => !t.voidedAt && t.occurredOn >= from && t.occurredOn <= to,
      );
      const rows = inventoryRows(db);
      const avg = new Map(rows.map((x) => [x.productId, x.avgBuyCost]));
      const sells = inPeriod.filter((t) => t.type === "sell");
      const buys = inPeriod.filter((t) => t.type === "buy");
      const revenue = sells.reduce((s, t) => s + t.total, 0);
      const profit = sells.reduce(
        (s, t) => s + (t.unitPrice - (avg.get(t.product.id) ?? 0)) * t.quantity,
        0,
      );
      const inStock = rows.filter((x) => x.inStock > 0);
      const priced = inStock.filter((x) => x.marketValue !== null);
      return ok({
        from: from === "0000" ? "2026-01-01" : from,
        to: to === "9999" ? NOW().slice(0, 10) : to,
        inventoryValue: inStock.reduce((s, x) => s + x.inventoryValue, 0),
        itemCount: inStock.length,
        unitCount: inStock.reduce((s, x) => s + x.inStock, 0),
        marketValue: priced.reduce((s, x) => s + (x.marketValue ?? 0), 0),
        unrealizedPnl: priced.reduce((s, x) => s + (x.unrealizedPnl ?? 0), 0),
        itemsWithoutMarketPrice: inStock.length - priced.length,
        pricesAsOf: "2026-11-07T10:15:00.000Z",
        periodProfit: profit,
        periodMargin: revenue > 0 ? profit / revenue : 0,
        previousPeriodProfit: profit * 0.8,
        revenue,
        spend: buys.reduce((s, t) => s + t.total, 0),
        sellCount: sells.length,
        buyCount: buys.length,
      });
    }),
    http.get(r("dashboard.timeseries"), ({ request }) => {
      const params = new URL(request.url).searchParams;
      const bucket = params.get("bucket") === "week" ? "week" : "month";
      const from = params.get("from") ?? "0000";
      const to = params.get("to") ?? "9999";
      return ok(buildTimeseries(db.transactions, bucket, from, to));
    }),

    http.get(r("users.list"), () => ok(db.users)),
    http.get(r("entryPay.list"), () => ok(entryPay())),
    http.patch(r("entryPay.rate"), async ({ params, request }) => {
      const person = db.users.find((item) => item.id === params.id);
      if (!person) return fail(404, "NOT_FOUND", "User not found.");
      const body = (await request.json()) as {
        rate: number;
        currency: "VND" | "USD";
      };
      if (
        body.currency !== (currencies.get(person.id) ?? "VND") &&
        payments.some((payment) => payment.userId === person.id)
      ) {
        return fail(
          409,
          "CONFLICT",
          "Currency cannot be changed after a payment has been recorded.",
        );
      }
      rates.set(person.id, body.rate);
      currencies.set(person.id, body.currency ?? "VND");
      return ok(entryPay().find((item) => item.userId === person.id));
    }),
    http.get(r("entryPay.payments"), ({ params }) =>
      ok(
        payments
          .filter((payment) => payment.userId === params.id)
          .sort((a, b) => b.paidOn.localeCompare(a.paidOn)),
      ),
    ),
    http.post(r("entryPay.createPayment"), async ({ params, request }) => {
      const body = (await request.json()) as { paidOn: string; amount: number };
      const payment = {
        id: mockId(),
        userId: String(params.id),
        ...body,
        currency: currencies.get(String(params.id)) ?? "VND",
        createdAt: NOW(),
      };
      payments.push(payment);
      return ok(payment, undefined, 201);
    }),
    http.patch(r("entryPay.updatePayment"), async ({ params, request }) => {
      const target = payments.find((payment) => payment.id === params.id);
      if (!target) return fail(404, "NOT_FOUND", "Payment not found.");
      const body = (await request.json()) as { paidOn: string; amount: number };
      Object.assign(target, body);
      return ok(target);
    }),
    http.post(r("users.create"), async ({ request }) => {
      const body = (await request.json()) as Json;
      if (db.users.some((u) => u.email === String(body.email).toLowerCase()))
        return fail(409, "CONFLICT", "A user with this email already exists.", {
          email: "A user with this email already exists.",
        });
      const created = {
        ...db.users[0]!,
        id: mockId(),
        email: String(body.email).toLowerCase(),
        displayName: String(body.displayName),
        role: (body.role as "viewer") ?? "viewer",
        lastLoginAt: null,
        createdAt: NOW(),
      };
      db.users.push(created);
      return ok(created, undefined, 201);
    }),
    http.patch(r("users.update"), async ({ params, request }) => {
      const body = (await request.json()) as Json;
      const target = db.users.find((u) => u.id === params.id);
      if (!target) return fail(404, "NOT_FOUND", "User not found.");
      const conflict = applyUserPatch(db, target, body);
      if (conflict) return conflict;
      return ok(target);
    }),

    http.get(r("settings.get"), () => ok({ pokewallet: db.apiKey, quota })),
    http.put(r("settings.putPokewalletKey"), async ({ request }) => {
      const body = (await request.json()) as { apiKey?: string };
      if (!body.apiKey?.trim())
        return fail(
          400,
          "VALIDATION_ERROR",
          "No key entered. The API key was not changed.",
          { apiKey: "No key entered. The API key was not changed." },
        );
      db.apiKey = { configured: true, source: "db" };
      return ok({ pokewallet: db.apiKey, quota: null });
    }),
    http.delete(r("settings.deletePokewalletKey"), () => {
      db.apiKey = { configured: false, source: null };
      return ok({ pokewallet: db.apiKey, quota: null });
    }),

    http.get(r("thumbnails.get"), () =>
      ok({ tcgplayer: db.tcgplayerThumbnails }),
    ),
    http.put(r("settings.putThumbnails"), async ({ request }) => {
      const body = (await request.json()) as { tcgplayer?: boolean };
      db.tcgplayerThumbnails = body.tcgplayer === true;
      // Turning it on reloads the page, and mock data starts over with each load.
      window.sessionStorage.setItem(
        MOCK_THUMBNAILS_KEY,
        String(db.tcgplayerThumbnails),
      );
      return ok({ tcgplayer: db.tcgplayerThumbnails });
    }),

    http.get(r("marketLimits.get"), () => ok(marketLimits())),
    http.put(r("marketLimits.save"), async ({ params, request }) => {
      const parsed = saveMarketLimitsRequestSchema.safeParse(
        await request.json(),
      );
      if (!parsed.success) {
        const { message, fields } = validationErrorFrom(parsed.error);
        return fail(400, "VALIDATION_ERROR", message, fields);
      }
      db.marketLimits[params.side as MarketLimitSide] = parsed.data.limits;
      return ok(marketLimits());
    }),
    http.delete(r("marketLimits.reset"), ({ params }) => {
      db.marketLimits[params.side as MarketLimitSide] = null;
      return ok(marketLimits());
    }),

    http.get(url("/exports/:file"), ({ params }) => {
      const csv =
        "Date,Type,Product,Qty,Price/Item,Total\n2026-11-07,buy,Meowth ex 062/088 (Holofoil),2,10,20\n";
      return new HttpResponse(csv, {
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition":
            'attachment; filename="' + String(params.file) + '"',
        },
      });
    }),
  ];

  // Every remaining JSON route answers with its shared fixture, so the client never hits a missing handler.
  const fallback: HttpHandler[] = (
    Object.keys(responseFixtures) as JsonRouteKey[]
  ).map((key) => {
    const route = apiRoutes[key];
    const method = route.method.toLowerCase() as
      | "get"
      | "post"
      | "patch"
      | "put"
      | "delete";
    return http[method](url(route.path), () =>
      route.responseKind === "bare-json"
        ? HttpResponse.json(responseFixtures[key] as object)
        : ok(responseFixtures[key], undefined, route.status),
    );
  });

  return [...specific, ...fallback];
}
