import { asArray, foldText } from "../core/text";
import { headlinePrice } from "./headline";
import type { SortableCard, SortKey } from "./types";

function compareChunk(as: string, bs: string): number {
  const aDigit = /^\d/.test(as);
  const bDigit = /^\d/.test(bs);
  if (aDigit && bDigit) {
    const diff = parseInt(as, 10) - parseInt(bs, 10);
    return diff === 0 ? 0 : diff < 0 ? -1 : 1;
  }
  if (aDigit !== bDigit) return aDigit ? -1 : 1;
  if (as === bs) return 0;
  return as < bs ? -1 : 1;
}

/** Natural compare: "2" < "10", "010" < "010a" < "011", "062/088" by leading number. */
export function naturalCompare(a: unknown, b: unknown): number {
  const ax = foldText(a).match(/\d+|\D+/g) || [];
  const bx = foldText(b).match(/\d+|\D+/g) || [];
  const len = Math.min(ax.length, bx.length);
  for (let i = 0; i < len; i++) {
    const cmp = compareChunk(ax[i] ?? "", bx[i] ?? "");
    if (cmp !== 0) return cmp;
  }
  return ax.length - bx.length;
}

/** Returns a sorted copy; unknown keys (and 'relevance') keep API order. Unpriced cards sort last on price. */
export function sortCards<T extends SortableCard>(
  cards: readonly T[] | null | undefined,
  sortKey?: SortKey | string,
): T[] {
  const list = asArray<T>(cards).slice();
  const byName = (a: T, b: T): number =>
    a.name.localeCompare(b.name) || naturalCompare(a.number, b.number);
  if (sortKey === "name") return list.sort(byName);
  if (sortKey === "number")
    return list.sort(
      (a, b) => naturalCompare(a.number, b.number) || byName(a, b),
    );
  if (sortKey === "price-desc" || sortKey === "price-asc") {
    const sign = sortKey === "price-desc" ? -1 : 1;
    return list.sort((a, b) => {
      const pa = headlinePrice(a);
      const pb = headlinePrice(b);
      if (!(pa && pb)) return pa ? -1 : pb ? 1 : byName(a, b);
      return (pa.value - pb.value) * sign || byName(a, b);
    });
  }
  return list;
}
