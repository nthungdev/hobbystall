import { createHash, randomUUID } from "node:crypto";
import {
  type Card,
  marketPriceForVariant,
  type ProductMergeGroupPreview,
  productName,
  type Variant,
} from "@hobbystall/shared";
import { and, asc, eq, inArray, isNull, or } from "drizzle-orm";
import { type Executor, pgErrorCode, UNIQUE_VIOLATION } from "../db/client";
import { productMerges, products } from "../db/schema";
import { conflict, notFound } from "../lib/errors";
import { recordAudit } from "./audit";
import type { ServiceCtx } from "./context";
import {
  mergeProducts,
  moveProductRows,
  previewProductMerge,
  productMovements,
  recordProductMovements,
} from "./product-merges";
import {
  findProductByName,
  type ProductRow,
  serializeProduct,
} from "./products";

/** The Final Product with its PokeWallet card already fetched. `variant` must be set when the products' variants differ. */
export type MergeGroupFinal =
  | { source: "pokewallet"; card: Card; variant?: Variant }
  | {
      source: "manual";
      name: string;
      setName: string | null;
      variant?: Variant;
    };

type Movements = Awaited<ReturnType<typeof productMovements>>;

function displayNameOf(name: string, variant: string): string {
  return variant === "Normal" ? name : `${name} (${variant})`;
}

function countMovements(rows: Movements) {
  return {
    transactionCount: rows.filter((row) => row.movementType === "transaction")
      .length,
    conversionInputCount: rows.filter(
      (row) => row.movementType === "conversion_from",
    ).length,
    conversionOutputCount: rows.filter(
      (row) => row.movementType === "conversion_to",
    ).length,
  };
}

/**
 * The survivor keeps its id and absorbs the others: the product already linked to the final card, otherwise the one with
 * the most history, then the oldest.
 */
function pickSurvivor(
  selected: ProductRow[],
  movements: Map<string, Movements>,
  cardId: string | null,
): ProductRow {
  const linked = cardId
    ? selected.filter((product) => product.pokewalletCardId === cardId)
    : [];
  const candidates = linked.length ? linked : selected;
  return [...candidates].sort(
    (a, b) =>
      (movements.get(b.id)?.length ?? 0) - (movements.get(a.id)?.length ?? 0) ||
      a.createdAt.getTime() - b.createdAt.getTime() ||
      a.id.localeCompare(b.id),
  )[0]!;
}

async function loadActiveProducts(
  db: Executor,
  productIds: string[],
): Promise<ProductRow[]> {
  const rows = await db
    .select()
    .from(products)
    .where(inArray(products.id, productIds));
  const byId = new Map(rows.map((row) => [row.id, row]));
  return productIds.map((id) => {
    const row = byId.get(id);
    if (!row) throw notFound("One of the selected products no longer exists.");
    if (row.archivedAt || row.mergedIntoId)
      throw conflict(
        `${row.displayName} is archived or already merged. Remove it from the merge.`,
        { productId: row.id },
      );
    return row;
  });
}

function resolveGroupVariant(
  selected: ProductRow[],
  final: MergeGroupFinal,
): { variant: Variant; mixedVariants: boolean } {
  const mixedVariants = new Set(selected.map((row) => row.variant)).size > 1;
  if (mixedVariants && !final.variant)
    throw conflict(
      "The selected products have different variants. Choose the final variant.",
    );
  if (
    !mixedVariants &&
    final.variant &&
    final.variant !== selected[0]!.variant
  ) {
    throw conflict(
      `The selected products are all ${selected[0]!.variant}. A final variant can only be chosen when their variants differ.`,
    );
  }
  if (new Set(selected.map((row) => row.kind)).size > 1)
    throw conflict(
      "Cards and sealed products cannot be merged. Change their type first.",
    );
  return { variant: final.variant ?? selected[0]!.variant, mixedVariants };
}

async function assertNoGroupCollisions(
  db: Executor,
  finalName: string,
  variant: Variant,
  cardId: string | null,
  selectedIds: Set<string>,
): Promise<void> {
  const nameOwner = await findProductByName(db, finalName, variant);
  if (nameOwner && !selectedIds.has(nameOwner.id)) {
    throw conflict(
      `${nameOwner.displayName} already uses this name. Add it to the merge or choose another name.`,
      { collisionProductId: nameOwner.id },
    );
  }
  if (!cardId) return;
  const linked = await db
    .select()
    .from(products)
    .where(
      and(
        eq(products.pokewalletCardId, cardId),
        eq(products.variant, variant),
        isNull(products.archivedAt),
        isNull(products.mergedIntoId),
      ),
    );
  const outside = linked.find((row) => !selectedIds.has(row.id));
  if (outside)
    throw conflict(
      `${outside.displayName} is already linked to this PokeWallet card. Add it to the merge.`,
      { collisionProductId: outside.id },
    );
}

function buildGroupWarnings(
  selected: ProductRow[],
  survivor: ProductRow,
  final: MergeGroupFinal,
  variant: Variant,
  mixedVariants: boolean,
): string[] {
  const warnings: string[] = [];
  if (mixedVariants) {
    warnings.push(
      `The selected products have different variants. Their stock is combined as ${variant}, and average cost is recalculated over all buys, so stock value and profit can change.`,
    );
  }
  const linkedCards = new Set(
    selected.flatMap((row) =>
      row.pokewalletCardId ? [row.pokewalletCardId] : [],
    ),
  );
  if (linkedCards.size > 1)
    warnings.push(
      `The selected products are linked to ${linkedCards.size} different PokeWallet cards. Only the final product's link is kept.`,
    );
  if (final.source === "manual" && survivor.pokewalletCardId) {
    warnings.push(
      `${survivor.displayName} will be marked Not on PokeWallet. Its PokeWallet link, card number, rarity and market price will be removed.`,
    );
  } else if (final.source === "manual" && linkedCards.size) {
    warnings.push("The merged product will be marked Not on PokeWallet.");
  }
  return warnings;
}

async function groupState(
  db: Executor,
  productIds: string[],
  final: MergeGroupFinal,
) {
  const selected = await loadActiveProducts(db, productIds);
  const { variant, mixedVariants } = resolveGroupVariant(selected, final);
  const movements = new Map(
    await Promise.all(
      selected.map(
        async (row) => [row.id, await productMovements(db, row.id)] as const,
      ),
    ),
  );
  const cardId = final.source === "pokewallet" ? final.card.id : null;
  const survivor = pickSurvivor(selected, movements, cardId);
  const finalName =
    final.source === "pokewallet" ? productName(final.card) : final.name;
  const finalSetName =
    final.source === "pokewallet" ? final.card.setName || null : final.setName;

  await assertNoGroupCollisions(
    db,
    finalName,
    variant,
    cardId,
    new Set(productIds),
  );
  const warnings = buildGroupWarnings(
    selected,
    survivor,
    final,
    variant,
    mixedVariants,
  );
  const category =
    survivor.category ?? selected.find((row) => row.category)?.category ?? null;
  // The market price is left out: it is not shown in the review, and a price refresh between preview and confirm should
  // not fail the merge. Confirm applies the price current at that moment.
  const finalPayload =
    final.source === "pokewallet"
      ? [
          final.card.id,
          finalName,
          final.card.setName,
          final.card.number,
          final.card.rarity,
          final.card.productType,
        ]
      : [finalName, finalSetName];
  const impactHash = createHash("sha256")
    .update(
      JSON.stringify({
        products: selected.map((row) => [row.id, row.updatedAt.toISOString()]),
        movements: selected.map((row) =>
          (movements.get(row.id) ?? []).map((m) => [
            m.movementType,
            m.movementId,
            m.snapshot,
            m.setSnapshot,
          ]),
        ),
        survivor: survivor.id,
        final: finalPayload,
        variant,
        category,
      }),
    )
    .digest("hex");

  return {
    selected,
    movements,
    survivor,
    variant,
    finalName,
    finalSetName,
    category,
    warnings,
    impactHash,
  };
}

export async function previewProductMergeGroup(
  db: Executor,
  productIds: string[],
  final: MergeGroupFinal,
): Promise<ProductMergeGroupPreview> {
  const state = await groupState(db, productIds, final);
  return {
    survivorProductId: state.survivor.id,
    finalName: state.finalName,
    finalDisplayName: displayNameOf(state.finalName, state.variant),
    finalSetName: state.finalSetName,
    variant: state.variant,
    products: state.selected.map((row) => ({
      productId: row.id,
      displayName: row.displayName,
      setName: row.setName,
      pokewalletCardId: row.pokewalletCardId,
      ...countMovements(state.movements.get(row.id) ?? []),
    })),
    warnings: state.warnings,
    impactHash: state.impactHash,
  };
}

function buildFinalProductFields(
  final: MergeGroupFinal,
  survivor: ProductRow,
  variant: Variant,
  now: Date,
): Partial<typeof products.$inferInsert> {
  if (final.source === "pokewallet") {
    const marketPrice = marketPriceForVariant(final.card, variant);
    return {
      pokewalletCardId: final.card.id,
      pokewalletExcludedAt: null,
      source: "pokewallet",
      cardNumber: final.card.number || null,
      rarity: final.card.rarity || null,
      marketPrice,
      marketPriceAt: marketPrice === null ? null : now,
    };
  }
  return {
    pokewalletCardId: null,
    pokewalletExcludedAt: survivor.pokewalletExcludedAt ?? now,
    // Card number, rarity and price came from the card whose link is removed; nothing would refresh them.
    ...(survivor.pokewalletCardId
      ? { source: "manual" as const, cardNumber: null, rarity: null }
      : {}),
    // A price without a card belongs to the variant it was entered for.
    ...(survivor.pokewalletCardId || survivor.variant !== variant
      ? { marketPrice: null, marketPriceAt: null }
      : {}),
  };
}

async function updateSurvivorProduct(
  tx: Executor,
  survivorId: string,
  values: Partial<typeof products.$inferInsert>,
): Promise<ProductRow> {
  let updated: ProductRow | undefined;
  try {
    [updated] = await tx
      .update(products)
      .set(values)
      .where(and(eq(products.id, survivorId), isNull(products.mergedIntoId)))
      .returning();
  } catch (error) {
    // Another product took the final name after the check above.
    if (pgErrorCode(error) === UNIQUE_VIOLATION)
      throw conflict(
        "Another product now uses this name. Review the merge again.",
      );
    throw error;
  }
  if (!updated) throw notFound("Product not found.");
  return updated;
}

/**
 * Merges every selected product into the survivor in one transaction, then gives the survivor the Final Product's name,
 * variant, set and PokeWallet link. Each pairwise merge shares one group id so undo reverses the whole merge.
 */
export async function confirmProductMergeGroup(
  tx: Executor,
  productIds: string[],
  final: MergeGroupFinal,
  expectedHash: string,
  ctx: ServiceCtx,
) {
  const cardId = final.source === "pokewallet" ? final.card.id : null;
  await tx
    .select({ id: products.id })
    .from(products)
    .where(
      cardId
        ? or(
            inArray(products.id, productIds),
            eq(products.pokewalletCardId, cardId),
          )
        : inArray(products.id, productIds),
    )
    .orderBy(asc(products.id))
    .for("update");
  const state = await groupState(tx, productIds, final);
  if (state.impactHash !== expectedHash)
    throw conflict(
      "The products changed since the preview. Review the merge again.",
    );

  const { survivor } = state;
  const before = serializeProduct(survivor);
  const survivorRows = state.movements.get(survivor.id) ?? [];
  const groupId = randomUUID();
  let lastMergeId: string | undefined;
  for (const source of state.selected) {
    if (source.id === survivor.id) continue;
    const preview = await previewProductMerge(tx, source.id, survivor.id, true);
    lastMergeId = (
      await mergeProducts(
        tx,
        source.id,
        survivor.id,
        preview.impactHash,
        ctx,
        groupId,
        true,
      )
    ).id;
  }
  if (!lastMergeId) throw conflict("Choose at least 2 products to merge.");

  const now = new Date();
  const finalFields = buildFinalProductFields(
    final,
    survivor,
    state.variant,
    now,
  );
  const updated = await updateSurvivorProduct(tx, survivor.id, {
    ...finalFields,
    name: state.finalName,
    variant: state.variant,
    setName: state.finalSetName,
    category: state.category,
    updatedAt: now,
  });
  const after = serializeProduct(updated);
  // Undo restores the survivor's fields from the newest row, so it must hold the final state.
  await tx
    .update(productMerges)
    .set({ survivorAfter: after })
    .where(eq(productMerges.id, lastMergeId));

  // The survivor's own history keeps the label it was recorded under.
  const labelChanged =
    survivor.displayName !== updated.displayName ||
    survivor.setName !== updated.setName;
  const snapshotRows = labelChanged
    ? survivorRows.filter((row) => row.snapshot === null)
    : [];
  await recordProductMovements(tx, lastMergeId, survivor.id, snapshotRows);
  await moveProductRows(tx, survivor, survivor.id, snapshotRows);

  await recordAudit(tx, {
    ctx,
    action: "product.merge.group",
    entityType: "product",
    entityId: survivor.id,
    before,
    after: {
      ...after,
      groupId,
      sourceProductIds: state.selected
        .filter((row) => row.id !== survivor.id)
        .map((row) => row.id)
        .join(","),
    },
  });
  return { groupId, product: after };
}
