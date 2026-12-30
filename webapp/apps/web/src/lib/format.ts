import { MISSING } from "@hobbystall/shared";

const money = new Intl.NumberFormat("en-US", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});
const integer = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });
const MINUS = "−";

function isNum(value: number | null | undefined): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

/** "$1,234.50", "−$12.00" for negatives, "—" when missing. USD only. */
export function formatMoney(value: number | null | undefined): string {
  if (!isNum(value)) return MISSING;
  const abs = money.format(Math.abs(value));
  return (value < 0 && abs !== "0.00" ? MINUS : "") + "$" + abs;
}

/** "+$12.00" / "−$12.00" for deltas where the sign must always show. */
export function formatSignedMoney(value: number | null | undefined): string {
  if (!isNum(value)) return MISSING;
  if (value > 0) return "+" + formatMoney(value);
  return formatMoney(value);
}

export function formatQty(value: number | null | undefined): string {
  if (!isNum(value)) return MISSING;
  const abs = integer.format(Math.abs(value));
  return (value < 0 ? MINUS : "") + abs;
}

/** 0.234 → "23.4%" (digits configurable); "—" when missing. */
export function formatPercent(
  ratio: number | null | undefined,
  digits = 1,
): string {
  if (!isNum(ratio)) return MISSING;
  const text = Math.abs(ratio * 100).toFixed(digits) + "%";
  return (ratio < 0 && Number(text.slice(0, -1)) !== 0 ? MINUS : "") + text;
}

export function signedPercent(
  ratio: number | null | undefined,
  digits = 1,
): string {
  if (!isNum(ratio)) return MISSING;
  return (ratio > 0 ? "+" : "") + formatPercent(ratio, digits);
}

const relative = new Intl.RelativeTimeFormat("en", { numeric: "auto" });
const dateTime = new Intl.DateTimeFormat("en-US", {
  dateStyle: "medium",
  timeStyle: "short",
});

/** "2 days ago", "yesterday"; falls back to the ISO day. */
export function relativeTime(
  iso: string | null | undefined,
  now = Date.now(),
): string {
  if (!iso) return MISSING;
  const ts = Date.parse(iso.length === 10 ? iso + "T12:00:00" : iso);
  if (Number.isNaN(ts)) return iso;
  const seconds = Math.round((ts - now) / 1000);
  const abs = Math.abs(seconds);
  if (abs < 60) return relative.format(seconds, "second");
  if (abs < 3600) return relative.format(Math.round(seconds / 60), "minute");
  if (abs < 86400) return relative.format(Math.round(seconds / 3600), "hour");
  if (abs < 86400 * 30)
    return relative.format(Math.round(seconds / 86400), "day");
  return iso.slice(0, 10);
}

export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return MISSING;
  const ts = Date.parse(iso);
  return Number.isNaN(ts) ? iso : dateTime.format(ts);
}

/** Money input text → number, or null when blank/invalid. */
export function parseMoneyInput(text: string): number | null {
  const cleaned = text.replace(/[$,\s]/g, "");
  if (cleaned === "") return null;
  const n = Number(cleaned);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

/** Number → text for a money field ("2.5" stays "2.5" so user-typed values round-trip). */
export function moneyInputText(value: number | null | undefined): string {
  return isNum(value) ? String(Math.round(value * 100) / 100) : "";
}
