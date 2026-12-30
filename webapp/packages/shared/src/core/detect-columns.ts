import { asArray, toText } from "./text";

export type KeywordMap<K extends string = string> = Readonly<
  Record<K, readonly string[]>
>;

export interface DetectedColumns<K extends string = string> {
  /** 0-based index of the header row. */
  headerRowIdx: number;
  /** 0-based column per key, -1 when not found. */
  indices: Record<K, number>;
  totalColumns: number;
}

function mapKeys<K extends string>(
  keys: KeywordMap<K>,
  pick: (keywords: readonly string[]) => number,
): Record<K, number> {
  // Safe: the loop below assigns every key of `keys`.
  const out = {} as Record<K, number>;
  for (const key in keys) out[key] = pick(keys[key]);
  return out;
}

/** True when a lowercased, trimmed header cell equals or contains any keyword. */
export function matchesKeyword(
  cellText: string,
  keywords: readonly string[],
): boolean {
  return keywords.some((kw) => cellText === kw || cellText.indexOf(kw) !== -1);
}

/** Lowercased, trimmed text of a sheet cell value. */
export function headerText(cell: unknown): string {
  return toText(cell).toLowerCase().trim();
}

/**
 * Adaptive header detection over the first maxRows (default 15) rows of a values grid. For each row,
 * every key maps to the first matching column (or -1); the row with the most matched keys wins (first on ties).
 */
export function detectColumns<K extends string>(
  values: readonly (readonly unknown[])[] | null | undefined,
  expectedKeys: KeywordMap<K>,
  maxRows = 15,
): DetectedColumns<K> {
  const data = asArray(values);
  const limit = Math.min(data.length, maxRows || 15);
  let bestRow = 0;
  let maxScore = -1;
  let bestIndices: Record<K, number> | null = null;
  for (let r = 0; r < limit; r++) {
    const row = asArray(data[r]).map(headerText);
    const current = mapKeys(expectedKeys, (keywords) =>
      row.findIndex((cellText) => matchesKeyword(cellText, keywords)),
    );
    let score = 0;
    for (const key in current) if (current[key] !== -1) score++;
    if (score > maxScore) {
      maxScore = score;
      bestRow = r;
      bestIndices = current;
    }
  }
  if (!bestIndices) bestIndices = mapKeys(expectedKeys, () => -1);
  const header = data[bestRow];
  return {
    headerRowIdx: bestRow,
    indices: bestIndices,
    totalColumns: Math.max(header ? header.length : 10, 10),
  };
}
