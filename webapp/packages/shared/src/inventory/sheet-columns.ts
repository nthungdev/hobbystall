/** Header names of the sheet's Conversions tab (also used for the conversions CSV export). */
export const CONVERSIONS_HEADERS = [
  "Date",
  "From Product",
  "From Qty",
  "To Product",
  "To Qty",
  "Cost Transferred",
  "Unit Cost After Conversion",
  "Note",
] as const;

/** Inventory tab columns A–I as named in the legacy Update Inventory code (inventory CSV export). */
export const INVENTORY_HEADERS = [
  "Product Name",
  "Category",
  "Qty In Stock",
  "Avg Buy Cost",
  "Inventory Value",
  "Sell Qty",
  "Avg Sold Price",
  "Total Profit",
  "Profit Margin %",
] as const;

export const BUY_SCAN_KEYWORDS = {
  name: ["product name", "item", "name"],
  qty: ["qty", "quantity"],
  total: ["total"],
  price: ["price / item", "price/item", "price"],
  category: ["category", "set"],
} as const;

export const SELL_SCAN_KEYWORDS = {
  name: ["product name", "item", "name"],
  qty: ["quantity", "quantity sold", "qty"],
  price: ["sell price", "price/unit", "price / unit", "price"],
  total: ["total revenue", "total"],
} as const;

/** Number from a cell value: numbers pass through, text keeps only digits, "." and "-"; else 0. */
export function parseCurrency(value: unknown): number {
  if (typeof value === "number") return value;
  if (!value) return 0;
  return parseFloat(String(value).replace(/[^0-9.-]+/g, "")) || 0;
}
