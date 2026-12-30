import { createHash } from "node:crypto";
import {
  type Card,
  marketPriceForVariant,
  productName,
} from "@hobbystall/shared";
import { and, asc, eq, isNull, or } from "drizzle-orm";
import type { Executor } from "../db/client";
import { productMerges, products } from "../db/schema";
import { conflict, notFound } from "../lib/errors";
import { recordAudit } from "./audit";
import type { ServiceCtx } from "./context";
import {
  mergeProducts,
  moveProductRows,
  previewProductMerge,
  productMovements,
  recordProductChange,
  recordProductMovements,
} from "./product-merges";
import { findProductByName, getProduct, serializeProduct } from "./products";

async function linkState(db: Executor, productId: string, card: Card) {
  const target = await getProduct(db, productId);
  if (target.archivedAt) throw conflict("Archived products cannot be linked.");
  const name = productName(card);
  const canonicalName =
    target.variant === "Normal" ? name : `${name} (${target.variant})`;
  const sameId = await db
    .select()
    .from(products)
    .where(
      and(
        eq(products.pokewalletCardId, card.id),
        isNull(products.archivedAt),
        isNull(products.mergedIntoId),
      ),
    );
  const eligible = sameId
    .filter((p) => p.id !== target.id && p.variant === target.variant)
    .sort((a, b) => a.id.localeCompare(b.id));
  const collisionProductIds = new Set<string>();
  const nameCollision = await findProductByName(db, name, target.variant);
  if (
    nameCollision &&
    nameCollision.id !== target.id &&
    !eligible.some((p) => p.id === nameCollision.id)
  )
    collisionProductIds.add(nameCollision.id);
  const mergePreviews = await Promise.all(
    eligible.map(async (source) => ({
      productId: source.id,
      displayName: source.displayName,
      ...(await previewProductMerge(db, source.id, target.id)),
    })),
  );
  const targetMovements = await productMovements(db, target.id);
  const txCount =
    targetMovements.filter((row) => row.movementType === "transaction").length +
    mergePreviews.reduce((n, p) => n + p.transactionCount, 0);
  const fromCount =
    targetMovements.filter((row) => row.movementType === "conversion_from")
      .length + mergePreviews.reduce((n, p) => n + p.conversionInputCount, 0);
  const toCount =
    targetMovements.filter((row) => row.movementType === "conversion_to")
      .length + mergePreviews.reduce((n, p) => n + p.conversionOutputCount, 0);
  const payload = JSON.stringify({
    productId: target.id,
    targetUpdatedAt: target.updatedAt.toISOString(),
    card: [
      card.id,
      name,
      card.setName,
      card.number,
      card.rarity,
      card.productType,
      marketPriceForVariant(card, target.variant),
    ],
    mergePreviews: mergePreviews.map(({ productId, impactHash }) => [
      productId,
      impactHash,
    ]),
    collisions: [...collisionProductIds].sort(),
    targetMovements,
  });
  return {
    target,
    targetMovements,
    mergePreviews,
    mergeProducts: eligible,
    name,
    canonicalName,
    collisionProductIds: [...collisionProductIds].sort(),
    transactionCount: txCount,
    conversionInputCount: fromCount,
    conversionOutputCount: toCount,
    impactHash: createHash("sha256").update(payload).digest("hex"),
  };
}

export async function previewProductLink(
  db: Executor,
  productId: string,
  card: Card,
) {
  const state = await linkState(db, productId, card);
  return {
    productId,
    cardId: card.id,
    name: state.name,
    variant: state.target.variant,
    transactionCount: state.transactionCount,
    conversionInputCount: state.conversionInputCount,
    conversionOutputCount: state.conversionOutputCount,
    collisionProductIds: state.collisionProductIds,
    mergeProducts: state.mergePreviews.map(
      ({
        productId,
        displayName,
        transactionCount,
        conversionInputCount,
        conversionOutputCount,
      }) => ({
        productId,
        displayName,
        transactionCount,
        conversionInputCount,
        conversionOutputCount,
      }),
    ),
    impactHash: state.impactHash,
  };
}

async function resolveLinkMergeSources(
  tx: Executor,
  state: Awaited<ReturnType<typeof linkState>>,
  productId: string,
) {
  const activeNameCollision = await findProductByName(
    tx,
    state.name,
    state.target.variant,
  );
  if (
    activeNameCollision &&
    activeNameCollision.id !== state.target.id &&
    !state.mergeProducts.some((p) => p.id === activeNameCollision.id)
  ) {
    throw conflict("The linked product name is already in use.", {
      collisionProductId: activeNameCollision.id,
    });
  }
  const sources = state.mergeProducts.filter(
    (source) => source.id !== activeNameCollision?.id,
  );
  if (activeNameCollision && activeNameCollision.id !== productId) {
    sources.push(activeNameCollision);
  }
  return sources;
}

async function recordLinkChangeId(
  tx: Executor,
  lastMergeId: string | undefined,
  before: ReturnType<typeof serializeProduct>,
  after: ReturnType<typeof serializeProduct>,
  ctx: ServiceCtx,
): Promise<string> {
  if (lastMergeId) {
    await tx
      .update(productMerges)
      .set({ survivorAfter: after })
      .where(eq(productMerges.id, lastMergeId));
    return lastMergeId;
  }
  return (await recordProductChange(tx, null, before, after, ctx)).id;
}

export async function confirmProductLink(
  tx: Executor,
  productId: string,
  card: Card,
  expectedHash: string,
  ctx: ServiceCtx,
) {
  await tx
    .select({ id: products.id })
    .from(products)
    .where(
      and(
        or(eq(products.id, productId), eq(products.pokewalletCardId, card.id)),
        isNull(products.archivedAt),
        isNull(products.mergedIntoId),
      ),
    )
    .orderBy(asc(products.id))
    .for("update");
  const state = await linkState(tx, productId, card);
  if (state.impactHash !== expectedHash)
    throw conflict("Product link impact changed. Preview the link again.");
  if (state.collisionProductIds.length)
    throw conflict(
      "The linked product name conflicts with another active product. Resolve the name conflict before linking.",
      { collisionProductIds: state.collisionProductIds.join(",") },
    );

  const before = serializeProduct(state.target);
  const sources = await resolveLinkMergeSources(tx, state, productId);
  let lastMergeId: string | undefined;
  for (const source of sources) {
    const merge = await previewProductMerge(tx, source.id, productId);
    lastMergeId = (
      await mergeProducts(tx, source.id, productId, merge.impactHash, ctx)
    ).id;
  }
  const labelChanging =
    state.target.displayName !== state.canonicalName ||
    state.target.setName !== (card.setName || null);
  const snapshotRows = labelChanging
    ? state.targetMovements.filter((row) => row.snapshot === null)
    : [];
  const marketPrice = marketPriceForVariant(card, state.target.variant);
  const [linked] = await tx
    .update(products)
    .set({
      name: state.name,
      pokewalletCardId: card.id,
      pokewalletExcludedAt: null,
      source: "pokewallet",
      setName: card.setName || null,
      cardNumber: card.number || null,
      rarity: card.rarity || null,
      marketPrice,
      marketPriceAt: marketPrice === null ? null : new Date(),
      updatedAt: new Date(),
    })
    .where(and(eq(products.id, productId), isNull(products.mergedIntoId)))
    .returning();
  if (!linked) throw notFound("Product not found.");
  const after = serializeProduct(linked);
  const changeId = await recordLinkChangeId(
    tx,
    lastMergeId,
    before,
    after,
    ctx,
  );
  await recordProductMovements(tx, changeId, productId, snapshotRows);
  await moveProductRows(tx, state.target, productId, snapshotRows);
  await recordAudit(tx, {
    ctx,
    action: "product.pokewallet.link",
    entityType: "product",
    entityId: productId,
    before,
    after,
  });
  return after;
}
