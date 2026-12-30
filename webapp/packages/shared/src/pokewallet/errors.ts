import { toInt } from "../core/text";
import type { Quota } from "./types";

export const API_KEY_MENU_PATH = "Settings → Integrations";
export const KEY_MISSING_MESSAGE =
  "No PokeWallet API key set. Ask an admin to add it in " +
  API_KEY_MENU_PATH +
  ".";
export const AMBIGUOUS_SET_MESSAGE =
  "That set code matches several sets. Pick the set from the Set dropdown instead.";
export const HOURLY_QUOTA_MESSAGE =
  "Hourly PokeWallet quota used up. Try again later.";
export const DAILY_QUOTA_MESSAGE =
  "Daily PokeWallet quota used up. Try again tomorrow.";

/** User-facing message for an upstream HTTP status (0 = network failure). */
export function errorForStatus(
  status: number,
  retryAfter?: unknown,
  quota?: Quota | null,
): string {
  if (status === 0)
    return "Could not reach PokeWallet. Check your connection and try again.";
  if (status === 400)
    return "PokeWallet rejected the request. Check the search text and filters.";
  if (status === 401 || status === 403) {
    return (
      "PokeWallet rejected the API key. Use " +
      API_KEY_MENU_PATH +
      " to update it."
    );
  }
  if (status === 404) return "Not found on PokeWallet.";
  if (status === 429)
    return quota && quota.day === 0
      ? DAILY_QUOTA_MESSAGE
      : HOURLY_QUOTA_MESSAGE;
  if (status === 503) {
    const seconds = toInt(retryAfter);
    return (
      "PokeWallet search timed out. " +
      (seconds !== null && seconds > 0
        ? "Try again in " + seconds + " s."
        : "Try again shortly.")
    );
  }
  if (status >= 500) return "PokeWallet is having trouble. Try again later.";
  return "Unexpected PokeWallet response (HTTP " + status + ").";
}
