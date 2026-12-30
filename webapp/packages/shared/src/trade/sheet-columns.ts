import { matchesKeyword } from "../core/detect-columns";
import { asArray, toText } from "../core/text";
import { padProductNumber } from "./pokewallet-mapping";

export const BUY_KEYWORDS = {
  date: ["date"],
  name: ["product name", "item", "name"],
  category: ["category", "set"],
  qty: ["qty", "quantity"],
  price: ["price / item", "price/item"],
  marketPrice: ["market price", "market", "value", "tcg price"],
  total: ["total"],
  where: ["where"],
  note: ["note", "notes"],
} as const;

// `percent` stays so header-row scoring matches the sheet; the "%" column itself is never imported.
export const SELL_KEYWORDS = {
  date: ["date"],
  customer: ["customer", "where"],
  name: ["product name", "item", "name"],
  category: ["category", "set"],
  qty: ["quantity", "quantity sold", "qty"],
  price: ["sell price", "price/unit", "price / unit"],
  marketPrice: ["market price", "market", "value", "tcg price"],
  percent: ["%"],
  total: ["total revenue", "total"],
  note: ["note", "notes"],
} as const;

export const BUY_LOCATION_KEYWORDS: readonly string[] = [
  "where",
  "market",
  "supplier",
  "source",
];
export const SELL_LOCATION_KEYWORDS: readonly string[] = [
  "customer",
  "buyer",
  "sell",
];

export interface MasterProduct {
  fullName: string;
  category: string;
}

/** Trimmed text of a truthy cell, else '' (legacy `cell ? cell.toString().trim() : ""`). */
function cellString(cell: unknown): string {
  return cell ? String(cell).trim() : "";
}

/**
 * Product List rows (A category, B card name, C number; name + padded number) followed by
 * Sealed List rows (A category, B product name). Row 1 is the header; rows without a name are skipped.
 */
export function masterProducts(
  productValues: unknown,
  sealedValues: unknown,
): MasterProduct[] {
  const products: MasterProduct[] = [];
  const prod = asArray(productValues);
  for (let i = 1; i < prod.length; i++) {
    const row = asArray(prod[i]);
    const cardName = cellString(row[1]);
    if (cardName === "") continue;
    let number = cellString(row[2]);
    if (number !== "") number = padProductNumber(number);
    products.push({
      fullName: number !== "" ? cardName + " " + number : cardName,
      category: cellString(row[0]),
    });
  }
  const sealed = asArray(sealedValues);
  for (let j = 1; j < sealed.length; j++) {
    const row = asArray(sealed[j]);
    const prodName = cellString(row[1]);
    if (prodName !== "")
      products.push({ fullName: prodName, category: cellString(row[0]) });
  }
  return products;
}

/** Non-empty values below the header in the first Config column whose header matches a keyword. */
export function configValues(
  values: unknown,
  keywords: readonly string[],
): string[] {
  const data = asArray(values);
  if (data.length <= 1) return [];
  const headers = asArray(data[0]).map((h) => toText(h).toLowerCase().trim());
  const colIdx = headers.findIndex((cellText) =>
    matchesKeyword(cellText, keywords),
  );
  if (colIdx === -1) return [];
  const results: string[] = [];
  for (let i = 1; i < data.length; i++) {
    const text = cellString(asArray(data[i])[colIdx]);
    if (text !== "") results.push(text);
  }
  return results;
}

/** {buyLocs, sellLocs} from the Config grid (suppliers and customers). */
export function formLocations(configGrid: unknown): {
  buyLocs: string[];
  sellLocs: string[];
} {
  return {
    buyLocs: configValues(configGrid, BUY_LOCATION_KEYWORDS),
    sellLocs: configValues(configGrid, SELL_LOCATION_KEYWORDS),
  };
}
