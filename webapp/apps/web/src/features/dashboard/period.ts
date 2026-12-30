import { localIsoDay } from "@hobbystall/shared";

export const PERIODS = ["7d", "30d", "mtd", "qtd", "ytd", "custom"] as const;
export type Period = (typeof PERIODS)[number];
export const PERIOD_LABELS: Record<Period, string> = {
  "7d": "7d",
  "30d": "30d",
  mtd: "MTD",
  qtd: "QTD",
  ytd: "YTD",
  custom: "Custom",
};

export interface Range {
  from: string;
  to: string;
}

/** Local-time date range for a period preset. */
export function periodRange(
  period: Period,
  now = new Date(),
  custom?: Partial<Range>,
): Range {
  const to = localIsoDay(now);
  const d = new Date(now);
  switch (period) {
    case "7d":
      d.setDate(d.getDate() - 6);
      return { from: localIsoDay(d), to };
    case "30d":
      d.setDate(d.getDate() - 29);
      return { from: localIsoDay(d), to };
    case "qtd":
      return {
        from: localIsoDay(
          new Date(now.getFullYear(), Math.floor(now.getMonth() / 3) * 3, 1),
        ),
        to,
      };
    case "ytd":
      return { from: localIsoDay(new Date(now.getFullYear(), 0, 1)), to };
    case "custom":
      return {
        from:
          custom?.from ||
          localIsoDay(new Date(now.getFullYear(), now.getMonth(), 1)),
        to: custom?.to || to,
      };
    case "mtd":
    default:
      return {
        from: localIsoDay(new Date(now.getFullYear(), now.getMonth(), 1)),
        to,
      };
  }
}

export function daysBetween(range: Range): number {
  return (
    Math.round((Date.parse(range.to) - Date.parse(range.from)) / 86_400_000) + 1
  );
}
