import { matchesKeyword } from "../core/detect-columns";
import { normalizeKey } from "../core/text";
import { MAX_TEXT_LENGTH, userError } from "../core/validation";
import {
  BUY_LOCATION_KEYWORDS,
  SELL_LOCATION_KEYWORDS,
} from "../trade/sheet-columns";
import { cellAt, isBlankCell, RowContext, readTextCell } from "./cells";
import type {
  CounterpartyImportData,
  ImportRowResult,
  ParseImportOptions,
} from "./types";

export interface ParsedConfig {
  kind: "config";
  headerRow: number;
  rows: ImportRowResult<CounterpartyImportData>[];
}

const LOCATION_COLUMNS: readonly {
  kind: CounterpartyImportData["kind"];
  keywords: readonly string[];
}[] = [
  { kind: "supplier", keywords: BUY_LOCATION_KEYWORDS },
  { kind: "customer", keywords: SELL_LOCATION_KEYWORDS },
];

function parseConfigCell(
  raw: string,
  kind: CounterpartyImportData["kind"],
  rowNumber: number,
  seen: Map<string, number>,
): ImportRowResult<CounterpartyImportData> {
  const ctx = new RowContext(rowNumber);
  ctx.values.kind = kind;
  const label = kind === "supplier" ? "Supplier" : "Customer";
  const name = ctx.capture("name", raw, () =>
    readTextCell(raw, label, MAX_TEXT_LENGTH, true),
  );
  if (name) {
    const key = `${kind}:${normalizeKey(name)}`;
    const first = seen.get(key);
    if (first !== undefined) ctx.warnings.push(`Same name as row ${first}.`);
    else seen.set(key, rowNumber);
  }
  return ctx.result(name ? { kind, name } : null);
}

/**
 * Config tab locations, read like `formLocations`: the first header column matching the supplier
 * (Where) or customer keywords, non-empty cells below it. Repeats of a name are kept with a warning.
 */
export function parseConfig(
  grid: readonly (readonly string[])[],
  options: Pick<ParseImportOptions, "headerRow">,
): ParsedConfig {
  const headerRowIdx = (options.headerRow ?? 1) - 1;
  if (headerRowIdx < 0 || headerRowIdx >= grid.length)
    throw userError(
      `Header row ${headerRowIdx + 1} is past the end of the file.`,
    );
  const headers = (grid[headerRowIdx] ?? []).map((h) => h.toLowerCase().trim());
  const found = LOCATION_COLUMNS.map((c) => ({
    ...c,
    index: headers.findIndex((text) => matchesKeyword(text, c.keywords)),
  })).filter((c) => c.index !== -1);
  if (found.length === 0)
    throw userError(
      "Couldn't find a Where or Customer column in this Config tab.",
    );

  const rows: ImportRowResult<CounterpartyImportData>[] = [];
  const seen = new Map<string, number>();
  for (let r = headerRowIdx + 1; r < grid.length; r++) {
    for (const { kind, index } of found) {
      const raw = cellAt(grid[r], index);
      if (!isBlankCell(raw)) {
        rows.push(parseConfigCell(raw, kind, r + 1, seen));
      }
    }
  }
  return { kind: "config", headerRow: headerRowIdx + 1, rows };
}
