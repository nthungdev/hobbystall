import {
  API_KEY_MENU_PATH,
  AUTH_MESSAGES,
  INTERNAL_ERROR_MESSAGE,
  KEY_MISSING_MESSAGE,
} from "@hobbystall/shared";
import { isApiError, NETWORK_ERROR_MESSAGE } from "./api-client";

export const POKEWALLET_OFFLINE_MESSAGE =
  "Could not reach PokeWallet. Check your connection and try again.";
export const BAD_KEY_MESSAGE =
  "PokeWallet rejected the API key. Ask an admin to update it in " +
  API_KEY_MENU_PATH +
  ".";
export const CONCURRENT_MESSAGE =
  "Another update is running. Try again in a moment.";

/** A message that is safe to show for any thrown value. */
export function errorMessage(error: unknown): string {
  if (isApiError(error)) {
    if (error.code === "NETWORK") return NETWORK_ERROR_MESSAGE;
    if (error.code === "FORBIDDEN") return AUTH_MESSAGES.forbidden;
    if (error.code === "INTERNAL" || error.code === "PARSE")
      return INTERNAL_ERROR_MESSAGE;
    return error.message;
  }
  return INTERNAL_ERROR_MESSAGE;
}

export type PokewalletErrorKind =
  | "key-missing"
  | "bad-key"
  | "quota"
  | "offline"
  | "other";

export function pokewalletErrorKind(error: unknown): PokewalletErrorKind {
  if (!isApiError(error)) return "other";
  if (error.code === "POKEWALLET_KEY_MISSING") return "key-missing";
  if (error.code === "POKEWALLET_QUOTA") return "quota";
  if (error.code === "NETWORK") return "offline";
  // The API has no dedicated code for a rejected key, so the upstream 401/403 message is matched.
  if (
    error.code === "POKEWALLET_UPSTREAM" &&
    /rejected the api key/i.test(error.message)
  )
    return "bad-key";
  return "other";
}

/** PokeWallet errors in the ux-spec copy; the key never appears because the API never returns it. */
export function pokewalletErrorMessage(error: unknown): string {
  switch (pokewalletErrorKind(error)) {
    case "key-missing":
      return KEY_MISSING_MESSAGE;
    case "bad-key":
      return BAD_KEY_MESSAGE;
    case "offline":
      return POKEWALLET_OFFLINE_MESSAGE;
    default:
      return errorMessage(error);
  }
}

/** Form-level server error: "Error: <message>", with the concurrency copy for 409s without a field. */
export function formErrorMessage(error: unknown): string {
  if (isApiError(error) && error.code === "CONFLICT" && !error.fields)
    return CONCURRENT_MESSAGE;
  return "Error: " + errorMessage(error);
}
