import {
  BRANDING_FILE_NAMES,
  BRANDING_FILES,
  isBrandingFile,
} from "@hobbystall/shared";
import { describe, expect, it } from "vitest";
import {
  appInitial,
  brandHtml,
  buildWebManifest,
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

  it("links the fixed branding files in index.html without an inline SVG", () => {
    expect(html).toContain('href="/branding/favicon.png"');
    expect(html).toContain('type="image/png"');
    expect(html).toContain('sizes="32x32"');
    expect(html).toContain('href="/branding/apple-touch-icon.png"');
    expect(html).toContain('sizes="180x180"');
    expect(html).toContain('href="/branding/site.webmanifest"');
    expect(html).not.toContain("data:image/svg+xml");
  });

  it("puts the name in index.html while keeping branding links", () => {
    const branded = brandHtml(html, "Card Shop");
    expect(branded).toContain("<title>Card Shop</title>");
    expect(branded).toContain('href="/branding/favicon.png"');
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

describe("web manifest and allowlist", () => {
  it("builds a valid standalone manifest with the app name", () => {
    const manifest = JSON.parse(buildWebManifest("Card Shop (Staging)"));
    expect(manifest).toEqual({
      name: "Card Shop (Staging)",
      short_name: "Card Shop (Staging)",
      display: "standalone",
      icons: [
        {
          src: "/branding/icon-192.png",
          sizes: "192x192",
          type: "image/png",
        },
        {
          src: "/branding/icon-512.png",
          sizes: "512x512",
          type: "image/png",
        },
      ],
    });
  });

  it("allowlists only the five PNGs and site.webmanifest", () => {
    expect(BRANDING_FILE_NAMES).toEqual([
      "favicon.png",
      "apple-touch-icon.png",
      "icon-192.png",
      "icon-512.png",
      "logo.png",
      "site.webmanifest",
    ]);
    expect(BRANDING_FILES["site.webmanifest"]).toBe(
      "application/manifest+json",
    );
    for (const bad of [
      "favicon.svg",
      "logo.svg",
      "other.png",
      "../favicon.png",
      "__proto__",
      "toString",
    ]) {
      expect(isBrandingFile(bad)).toBe(false);
    }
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
