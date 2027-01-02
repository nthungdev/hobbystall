import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { compose, docker, expect, test } from "./fixtures";

const FILES: Record<string, string> = {
  "favicon.png": "image/png",
  "apple-touch-icon.png": "image/png",
  "icon-192.png": "image/png",
  "icon-512.png": "image/png",
  "logo.png": "image/png",
  "site.webmanifest": "application/manifest+json",
};

const SECURITY_HEADERS = [
  "content-security-policy",
  "x-content-type-options",
  "referrer-policy",
  "x-frame-options",
  "strict-transport-security",
];

async function withCustomWeb(
  brandingDir: string,
  hsts: string,
  use: (origin: string) => Promise<void>,
) {
  const container = compose([
    "run",
    "-d",
    "--rm",
    "--no-deps",
    "-e",
    `HSTS=${hsts}`,
    "-v",
    `${brandingDir}:/srv/branding:ro`,
    "--publish",
    "127.0.0.1::8080",
    "web",
  ])
    .split("\n")
    .at(-1) as string;
  try {
    const origin = `http://${docker(["port", container, "8080/tcp"])}`;
    await expect
      .poll(() =>
        fetch(`${origin}/healthz`).then(
          (r) => r.status,
          () => 0,
        ),
      )
      .toBe(200);
    await use(origin);
  } finally {
    docker(["stop", container]);
  }
}

test("serves default branding files with strict headers and rejects other paths", async ({
  request,
}) => {
  for (const [file, mime] of Object.entries(FILES)) {
    const res = await request.get(`/branding/${file}`);
    expect(res.status(), file).toBe(200);
    expect(res.headers()["content-type"], file).toContain(mime);
    expect(res.headers()["cache-control"], file).toBe("no-cache");
    expect(res.headers()["x-content-type-options"], file).toBe("nosniff");
    expect(res.headers()["content-security-policy"], file).toBe(
      "default-src 'none'; sandbox",
    );
    expect(res.headers()["referrer-policy"], file).toBe(
      "strict-origin-when-cross-origin",
    );
    expect(res.headers()["x-frame-options"], file).toBe("DENY");
  }

  for (const bad of [
    "/branding/evil.svg",
    "/branding/other.png",
    "/branding/sub/favicon.png",
  ]) {
    const res = await request.get(bad);
    expect(res.status(), bad).toBe(404);
    expect(res.headers()["cache-control"], bad).toBe("no-store");
    expect(res.headers()["content-security-policy"], bad).toBe(
      "default-src 'none'; sandbox",
    );
  }
});

test("serves mounted branding overrides per file while preserving HSTS and headers", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "hs-e2e-branding-"));
  const hsts = "max-age=15552000";
  const manifest = JSON.stringify({
    name: "Override Shop",
    short_name: "Override",
    display: "standalone",
    icons: [],
  });
  try {
    chmodSync(dir, 0o755);
    const manifestPath = path.join(dir, "site.webmanifest");
    const svgPath = path.join(dir, "evil.svg");
    writeFileSync(manifestPath, manifest);
    writeFileSync(svgPath, "<svg></svg>");
    chmodSync(manifestPath, 0o644);
    chmodSync(svgPath, 0o644);

    await withCustomWeb(dir, hsts, async (origin) => {
      const override = await fetch(`${origin}/branding/site.webmanifest`);
      expect(override.status).toBe(200);
      expect(await override.text()).toBe(manifest);
      expect(override.headers.get("content-type")).toContain(
        "application/manifest+json",
      );
      expect(override.headers.get("cache-control")).toBe("no-cache");
      expect(override.headers.get("content-security-policy")).toBe(
        "default-src 'none'; sandbox",
      );
      for (const name of SECURITY_HEADERS) {
        expect(override.headers.get(name), name).toBeTruthy();
      }
      expect(override.headers.get("strict-transport-security")).toBe(hsts);

      const fallback = await fetch(`${origin}/branding/favicon.png`);
      expect(fallback.status).toBe(200);
      expect(fallback.headers.get("content-type")).toContain("image/png");
      expect(fallback.headers.get("strict-transport-security")).toBe(hsts);

      const blocked = await fetch(`${origin}/branding/evil.svg`);
      expect(blocked.status).toBe(404);
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
