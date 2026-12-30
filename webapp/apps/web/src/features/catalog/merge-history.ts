import type { ProductMerge } from "@hobbystall/shared";

/** One history entry: a single merge or link, or every pairwise row of one multi-product merge. */
export type MergeHistoryEntry = {
  /** Newest row of the entry; undoing it undoes the whole group. */
  id: string;
  sourceProductIds: string[];
  targetProductId: string;
  createdAt: string;
  undone: boolean;
  /** False while a later change touches one of the entry's products (undo runs newest first). */
  undoAvailable: boolean;
};

const keyOf = (row: ProductMerge) => row.groupId ?? row.id;

/** History entries that touch the product, newest first. `merges` is the API list, newest first. */
export function mergeHistoryFor(
  merges: ProductMerge[],
  productId: string,
): MergeHistoryEntry[] {
  const latestByProduct = new Map<string, string>();
  for (const row of merges) {
    if (row.undoneAt) continue;
    for (const id of [row.sourceProductId, row.targetProductId]) {
      if (id && !latestByProduct.has(id)) latestByProduct.set(id, keyOf(row));
    }
  }
  const groups = new Map<string, ProductMerge[]>();
  for (const row of merges)
    groups.set(keyOf(row), [...(groups.get(keyOf(row)) ?? []), row]);
  return [...groups].flatMap(([key, rows]) => {
    const newest = rows[0]!;
    const productIds = rows.flatMap((row) =>
      row.sourceProductId
        ? [row.sourceProductId, row.targetProductId]
        : [row.targetProductId],
    );
    if (!productIds.includes(productId)) return [];
    return [
      {
        id: newest.id,
        sourceProductIds: rows
          .flatMap((row) => (row.sourceProductId ? [row.sourceProductId] : []))
          .reverse(),
        targetProductId: newest.targetProductId,
        createdAt: newest.createdAt,
        undone: rows.every((row) => row.undoneAt),
        undoAvailable: productIds.every(
          (id) => latestByProduct.get(id) === key,
        ),
      },
    ];
  });
}
