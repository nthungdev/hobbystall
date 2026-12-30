import { isObject, toInt } from "../core/text";
import type { Quota } from "./types";

/** A fetch `Headers`-like object. */
export interface HeaderGetter {
  get(name: string): string | null;
}

export type HeaderSource =
  | HeaderGetter
  | Readonly<Record<string, unknown>>
  | null
  | undefined;

function hasGetter(headers: HeaderSource): headers is HeaderGetter {
  return !!headers && "get" in headers && typeof headers.get === "function";
}

/** Reads a header value case-insensitively from fetch Headers or a plain object. */
export function headerValue(headers: HeaderSource, name: string): unknown {
  if (hasGetter(headers)) return headers.get(name);
  if (!isObject(headers)) return undefined;
  const wanted = name.toLowerCase();
  for (const key of Object.keys(headers)) {
    if (key.toLowerCase() === wanted) return headers[key];
  }
  return undefined;
}

/** Reads remaining hour/day quota from response headers (any case); null when absent. */
export function parseQuota(headers: HeaderSource): Quota | null {
  const pick = (name: string): number | null => {
    const value = headerValue(headers, name);
    return toInt(Array.isArray(value) ? value[0] : value);
  };
  const hour = pick("x-ratelimit-remaining-hour");
  const day = pick("x-ratelimit-remaining-day");
  return hour === null && day === null ? null : { hour, day };
}
