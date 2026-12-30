import { describe, expect, it } from "vitest";
import {
  appInitial,
  brandHtml,
  DEFAULT_SOURCE_URL,
  sourceUrl,
} from "@/lib/branding";
// The real file, so the replaced text cannot drift from it.
import html from "../index.html?raw";

describe("app name", () => {
  it.each([
    ["HobbyStall", "H"],
    ["Card Shop (Staging)", "C"],
    ["card shop", "C"],
    ["  (étoile)", "É"],
    ["151 Cards", "1"],
    ["カード", "カ"],
    ["!!", "?"],
  ])("uses the first letter of %s as the logo", (name, letter) => {
    expect(appInitial(name)).toBe(letter);
  });

  it("puts the name and letter in index.html", () => {
    const branded = brandHtml(html, "Card Shop");
    expect(branded).toContain("<title>Card Shop</title>");
    expect(branded).toContain("fill='white'%3EC%3C/text%3E");
    expect(branded).not.toContain("HobbyStall");
  });

  it("leaves index.html alone for the default name", () => {
    expect(brandHtml(html, "HobbyStall")).toBe(html);
  });

  it("escapes a name with markup or replacement patterns", () => {
    expect(brandHtml(html, "</title><script>$& & Co")).toContain(
      "<title>&lt;/title&gt;&lt;script&gt;$&amp; &amp; Co</title>",
    );
  });
});

describe("source link", () => {
  it("falls back to the public repo", () => {
    expect(sourceUrl(undefined)).toBe(DEFAULT_SOURCE_URL);
    expect(sourceUrl(" ")).toBe(DEFAULT_SOURCE_URL);
  });

  it("keeps a web address and refuses anything else", () => {
    expect(sourceUrl("https://git.example.com/shop")).toBe(
      "https://git.example.com/shop",
    );
    for (const bad of ["javascript:alert(1)", "git.example.com", "https://"])
      expect(() => sourceUrl(bad)).toThrow("SOURCE_URL");
  });
});
