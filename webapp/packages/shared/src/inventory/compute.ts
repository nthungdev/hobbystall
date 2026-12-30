import type {
  ComputedInventoryRow,
  InventoryMovement,
  InventoryProduct,
  InventoryTotalsBreakdown,
} from "./types";

export const NO_CATEGORY = "N/A";

interface Accumulator extends InventoryTotalsBreakdown {
  productId: string;
  name: string;
  category: string;
}

function getOrCreateAccumulator(
  items: Map<string, Accumulator>,
  product: InventoryProduct,
  category?: string | null,
): Accumulator {
  let entry = items.get(product.id);
  if (!entry) {
    entry = {
      productId: product.id,
      name: product.name.trim(),
      category: NO_CATEGORY,
      buyQty: 0,
      buyCost: 0,
      convertedInQty: 0,
      convertedInCost: 0,
      convertedOutQty: 0,
      sellQty: 0,
      sellRevenue: 0,
    };
    items.set(product.id, entry);
  }
  const text = category ? category.trim() : "";
  if (text && text !== NO_CATEGORY && entry.category === NO_CATEGORY) {
    entry.category = text;
  }
  return entry;
}

function applyMovement(
  items: Map<string, Accumulator>,
  movement: InventoryMovement,
): void {
  if (movement.kind === "buy") {
    const entry = getOrCreateAccumulator(
      items,
      movement.product,
      movement.product.category,
    );
    entry.buyQty += movement.quantity;
    entry.buyCost += movement.total;
    return;
  }
  if (movement.kind === "sell") {
    const entry = getOrCreateAccumulator(items, movement.product);
    entry.sellQty += movement.quantity;
    entry.sellRevenue += movement.total;
    return;
  }
  getOrCreateAccumulator(items, movement.from).convertedOutQty +=
    movement.fromQty;
  for (const target of movement.targets) {
    const entry = getOrCreateAccumulator(items, target.product);
    entry.convertedInQty += target.toQty;
    entry.convertedInCost += target.costTransferred;
  }
}

function toComputedRow(entry: Accumulator): ComputedInventoryRow | null {
  const totalQtyIn = entry.buyQty + entry.convertedInQty;
  if (totalQtyIn <= 0 && entry.sellQty <= 0 && entry.convertedOutQty <= 0) {
    return null;
  }
  const inStock =
    entry.buyQty + entry.convertedInQty - entry.sellQty - entry.convertedOutQty;
  const totalCostIn = entry.buyCost + entry.convertedInCost;
  const avgBuyCost = totalQtyIn > 0 ? totalCostIn / totalQtyIn : 0;
  const avgSoldPrice =
    entry.sellQty > 0 ? entry.sellRevenue / entry.sellQty : 0;
  return {
    productId: entry.productId,
    name: entry.name,
    category: entry.category,
    inStock,
    avgBuyCost,
    inventoryValue: inStock * avgBuyCost,
    sellQty: entry.sellQty,
    avgSoldPrice,
    totalProfit: (avgSoldPrice - avgBuyCost) * entry.sellQty,
    profitMargin:
      avgSoldPrice > 0 ? (avgSoldPrice - avgBuyCost) / avgSoldPrice : 0,
  };
}

/**
 * Live inventory from ledger movements, ported from the sheet's aggregateInventory + inventoryRows:
 * all-time weighted average cost (converted-out cost is not subtracted), negative stock allowed, and a
 * product is listed once it has stock in, sales or conversions out. Rows keep first-seen order.
 */
export function computeInventory(
  movements: Iterable<InventoryMovement>,
): ComputedInventoryRow[] {
  const items = new Map<string, Accumulator>();
  for (const movement of movements) applyMovement(items, movement);

  const rows: ComputedInventoryRow[] = [];
  for (const entry of items.values()) {
    const row = toComputedRow(entry);
    if (row) rows.push(row);
  }
  return rows;
}
