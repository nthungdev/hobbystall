import { describe, expect, it } from "vitest";
import { tcgplayerThumbnailUrl } from "../src";

const picture =
  "https://tcgplayer-cdn.tcgplayer.com/product/556443_in_200x200.jpg";

describe("tcgplayerThumbnailUrl", () => {
  it.each([
    "https://www.tcgplayer.com/product/556443",
    "https://tcgplayer.com/product/556443",
    "https://www.tcgplayer.com/product/556443/pokemon-pikachu",
    "https://www.tcgplayer.com/product/556443?Language=English",
  ])("names the picture of %s", (url) => {
    expect(tcgplayerThumbnailUrl(url)).toBe(picture);
  });

  it.each([
    "",
    null,
    undefined,
    "http://www.tcgplayer.com/product/556443",
    "https://evil.example/product/556443",
    "https://tcgplayer.com.evil.example/product/556443",
    "https://shop.tcgplayer.com/product/556443",
    "https://www.tcgplayer.com@evil.example/product/556443",
    "https://www.tcgplayer.com/search?q=/product/556443",
    "https://www.tcgplayer.com/product/abc",
    "https://www.tcgplayer.com/product/556443abc",
    "https://www.tcgplayer.com/product/1234567890123",
  ])("has no picture for %s", (url) => {
    expect(tcgplayerThumbnailUrl(url)).toBeNull();
  });
});
