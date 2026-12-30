export interface InventoryProduct {
  id: string;
  /** Display name (variant included). */
  name: string;
  /** Only read from buys: category comes from the first buy that has one. */
  category?: string | null;
}

export interface BuyMovement {
  kind: "buy";
  product: InventoryProduct;
  quantity: number;
  total: number;
}

export interface SellMovement {
  kind: "sell";
  product: InventoryProduct;
  quantity: number;
  total: number;
}

export interface ConversionTargetMovement {
  product: InventoryProduct;
  toQty: number;
  costTransferred: number;
}

/** One conversion header: `fromQty` leaves the source once, however many targets there are (D1). */
export interface ConversionMovement {
  kind: "conversion";
  from: InventoryProduct;
  fromQty: number;
  targets: readonly ConversionTargetMovement[];
}

/** A non-voided ledger entry; callers drop voided rows before computing. */
export type InventoryMovement = BuyMovement | SellMovement | ConversionMovement;

export interface InventoryTotalsBreakdown {
  buyQty: number;
  buyCost: number;
  convertedInQty: number;
  convertedInCost: number;
  convertedOutQty: number;
  sellQty: number;
  sellRevenue: number;
}

export interface ComputedInventoryRow {
  productId: string;
  name: string;
  /** 'N/A' when no buy carried one. */
  category: string;
  inStock: number;
  avgBuyCost: number;
  inventoryValue: number;
  sellQty: number;
  avgSoldPrice: number;
  totalProfit: number;
  profitMargin: number;
}
