import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  BRANDING_CSP,
  BRANDING_FILE_NAMES,
  BRANDING_FILES,
} from "@hobbystall/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../../src/app";
import type { Db } from "../../src/db/client";
import { loadEnv } from "../../src/env";
import { createLogger } from "../../src/logger";
import type { ThumbnailSetting } from "../../src/services/thumbnails";

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function makeApp(options: {
  staticDir: string;
  brandingDir?: string;
  hsts?: string;
}) {
  const thumbnails = { get: vi.fn(async () => ({ tcgplayer: true })) };
  const env = loadEnv({
    DATABASE_URL: "postgres://u:p@localhost/db",
    STATIC_DIR: options.staticDir,
    BRANDING_DIR: options.brandingDir,
    HSTS: options.hsts,
  });
  return {
    app: createApp({
      env,
      db: {} as Db,
      logger: createLogger("silent"),
      thumbnails: thumbnails as unknown as ThumbnailSetting,
    }),
    thumbnails,
  };
}

function seedDefaults(staticDir: string) {
  const defaultsDir = path.join(staticDir, "default-branding");
  mkdirSync(defaultsDir, { recursive: true });
  writeFileSync(
    path.join(staticDir, "index.html"),
    "<!doctype html><html></html>",
  );
  for (const name of BRANDING_FILE_NAMES) {
    writeFileSync(path.join(defaultsDir, name), `default:${name}`);
  }
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("branding asset serving in standalone mode", () => {
  it("falls back to default-branding when BRANDING_DIR is unset", async () => {
    const staticDir = makeTempDir("hs-static-");
    seedDefaults(staticDir);
    const { app, thumbnails } = makeApp({ staticDir });

    for (const name of BRANDING_FILE_NAMES) {
      const res = await app.request(`/branding/${name}`);
      expect(res.status, name).toBe(200);
      expect(await res.text(), name).toBe(`default:${name}`);
      expect(res.headers.get("content-type"), name).toContain(
        BRANDING_FILES[name],
      );
      expect(res.headers.get("cache-control"), name).toBe("no-cache");
      expect(res.headers.get("x-content-type-options"), name).toBe("nosniff");
      expect(res.headers.get("content-security-policy"), name).toBe(
        BRANDING_CSP,
      );
      expect(res.headers.get("referrer-policy"), name).toBe(
        "strict-origin-when-cross-origin",
      );
      expect(res.headers.get("x-frame-options"), name).toBe("DENY");
      expect(res.headers.has("strict-transport-security"), name).toBe(false);
    }
    expect(thumbnails.get).not.toHaveBeenCalled();
  });

  it("serves overrides from BRANDING_DIR and falls back per file", async () => {
    const staticDir = makeTempDir("hs-static-");
    const brandingDir = makeTempDir("hs-branding-");
    seedDefaults(staticDir);
    writeFileSync(path.join(brandingDir, "logo.png"), "custom:logo.png");
    writeFileSync(
      path.join(brandingDir, "site.webmanifest"),
      '{"name":"Custom"}',
    );
    writeFileSync(path.join(brandingDir, "secret.txt"), "do-not-serve");
    writeFileSync(path.join(brandingDir, "evil.svg"), "<svg></svg>");

    const hsts = "max-age=15552000";
    const { app } = makeApp({ staticDir, brandingDir, hsts });

    const logo = await app.request("/branding/logo.png");
    expect(logo.status).toBe(200);
    expect(await logo.text()).toBe("custom:logo.png");
    expect(logo.headers.get("strict-transport-security")).toBe(hsts);
    expect(logo.headers.get("content-security-policy")).toBe(BRANDING_CSP);

    const manifest = await app.request("/branding/site.webmanifest");
    expect(manifest.status).toBe(200);
    expect(await manifest.text()).toBe('{"name":"Custom"}');
    expect(manifest.headers.get("content-type")).toContain(
      "application/manifest+json",
    );

    const favicon = await app.request("/branding/favicon.png");
    expect(favicon.status).toBe(200);
    expect(await favicon.text()).toBe("default:favicon.png");
    expect(favicon.headers.get("strict-transport-security")).toBe(hsts);
  });

  it("falls back to default-branding when an override file is unreadable", async () => {
    if (process.getuid?.() === 0) return;
    const staticDir = makeTempDir("hs-static-");
    const brandingDir = makeTempDir("hs-branding-");
    seedDefaults(staticDir);
    const unreadable = path.join(brandingDir, "logo.png");
    writeFileSync(unreadable, "custom:unreadable");
    chmodSync(unreadable, 0o000);

    try {
      const { app } = makeApp({ staticDir, brandingDir });
      const res = await app.request("/branding/logo.png");
      expect(res.status).toBe(200);
      expect(await res.text()).toBe("default:logo.png");
      expect(res.headers.get("content-type")).toContain("image/png");
      expect(res.headers.get("content-security-policy")).toBe(BRANDING_CSP);
    } finally {
      chmodSync(unreadable, 0o644);
    }
  });

  it.each([
    "/branding/evil.svg",
    "/branding/favicon.svg",
    "/branding/secret.txt",
    "/branding/other.png",
    "/branding/..%2Fsecret.txt",
    "/branding/..%5Csecret.txt",
    "/branding/sub/favicon.png",
    "/branding/__proto__",
    "/branding/toString",
    "/branding/constructor",
  ])("rejects %s with 404 and locked-down headers", async (reqPath) => {
    const staticDir = makeTempDir("hs-static-");
    const brandingDir = makeTempDir("hs-branding-");
    seedDefaults(staticDir);
    writeFileSync(path.join(staticDir, "secret.txt"), "outside");
    writeFileSync(path.join(brandingDir, "evil.svg"), "<svg></svg>");
    writeFileSync(path.join(brandingDir, "secret.txt"), "inside");

    const { app, thumbnails } = makeApp({ staticDir, brandingDir });
    const res = await app.request(reqPath);
    expect(res.status, reqPath).toBe(404);
    expect(res.headers.get("cache-control"), reqPath).toBe("no-store");
    expect(res.headers.get("x-content-type-options"), reqPath).toBe("nosniff");
    expect(res.headers.get("content-security-policy"), reqPath).toBe(
      BRANDING_CSP,
    );
    expect(thumbnails.get).not.toHaveBeenCalled();
  });
});
