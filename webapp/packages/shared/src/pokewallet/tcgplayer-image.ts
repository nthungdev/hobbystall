import { isSafeHttpsUrl } from "../price-checker/safe-url";

/** TCGplayer's picture server. The web pages may load pictures from it only while the setting is on. */
export const TCGPLAYER_IMAGE_ORIGIN = "https://tcgplayer-cdn.tcgplayer.com";

const PRODUCT_HOSTS: readonly string[] = ["tcgplayer.com", "www.tcgplayer.com"];
const PRODUCT_PATH = /^\/product\/(\d{1,12})(?:\/|$)/;

/**
 * The small picture of the product that a TCGplayer page address names, or null for any other address.
 * Only the product number is taken over, so the result can point to no other host.
 */
export function tcgplayerThumbnailUrl(
  productUrl: string | null | undefined,
): string | null {
  if (!isSafeHttpsUrl(productUrl)) return null;
  // isSafeHttpsUrl rules out a port and a user name, so the host ends at the first '/', '?' or '#'.
  const [, host = "", path = ""] =
    /^https:\/\/([^/?#]+)([^?#]*)/i.exec(productUrl) ?? [];
  if (!PRODUCT_HOSTS.includes(host.toLowerCase())) return null;
  const id = PRODUCT_PATH.exec(path)?.[1];
  return id ? `${TCGPLAYER_IMAGE_ORIGIN}/product/${id}_in_200x200.jpg` : null;
}
