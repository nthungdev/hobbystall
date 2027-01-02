import { existsSync, readFileSync, statSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig, loadEnv } from "vite";
import {
  BRANDING_CSP,
  BRANDING_FILE_NAMES,
  BRANDING_FILES,
  isBrandingFile,
} from "../../packages/shared/src/core/branding";
import {
  brandHtml,
  buildWebManifest,
  DEFAULT_APP_NAME,
  sourceUrl,
} from "./src/lib/branding";

const root = path.dirname(fileURLToPath(import.meta.url));
const envDir = path.resolve(root, "../..");
const defaultBrandingDir = path.join(root, "default-branding");

function readIfFile(filePath: string | undefined): Buffer | undefined {
  if (!(filePath && existsSync(filePath) && statSync(filePath).isFile()))
    return undefined;
  return readFileSync(filePath);
}

function readBrandingAsset(
  name: keyof typeof BRANDING_FILES,
  brandingDir: string | undefined,
  defaultManifest: string,
): Buffer | string | undefined {
  const custom = readIfFile(
    brandingDir ? path.resolve(brandingDir, name) : undefined,
  );
  if (custom) return custom;
  if (name === "site.webmanifest") return defaultManifest;
  return readIfFile(path.join(defaultBrandingDir, name));
}

function requestFileName(url: string | undefined): string {
  const reqPath = (url ?? "").split("?")[0] ?? "";
  return reqPath.startsWith("/") ? reqPath.slice(1) : reqPath;
}

function isReadMethod(method: string | undefined): boolean {
  return method === "GET" || method === "HEAD";
}

function sendBrandingNotFound(res: ServerResponse): void {
  res.statusCode = 404;
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Content-Security-Policy", BRANDING_CSP);
  res.end("Not found");
}

function createBrandingMiddleware(
  brandingDir: string | undefined,
  defaultManifest: string,
): (req: IncomingMessage, res: ServerResponse) => void {
  return (req, res) => {
    const name = requestFileName(req.url);
    if (!(isReadMethod(req.method) && isBrandingFile(name))) {
      sendBrandingNotFound(res);
      return;
    }
    const body = readBrandingAsset(name, brandingDir, defaultManifest);
    if (!body) {
      sendBrandingNotFound(res);
      return;
    }
    res.statusCode = 200;
    res.setHeader("Content-Type", BRANDING_FILES[name]);
    res.setHeader("Cache-Control", "no-cache");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Content-Security-Policy", BRANDING_CSP);
    res.end(req.method === "HEAD" ? undefined : body);
  };
}

export default defineConfig(({ mode }) => {
  const rootEnv = loadEnv(mode, envDir, [
    "VITE_",
    "PORT",
    "APP_NAME",
    "SOURCE_URL",
    "BRANDING_DIR",
  ]);
  const localEnv = loadEnv(mode, root, [
    "VITE_",
    "PORT",
    "APP_NAME",
    "SOURCE_URL",
    "BRANDING_DIR",
  ]);
  const env = { ...rootEnv, ...localEnv };
  const mock = env.VITE_API_MOCK === "1";
  const apiPort = env.PORT?.trim() || process.env.PORT?.trim() || "3000";
  const appName =
    process.env.APP_NAME?.trim() || env.APP_NAME?.trim() || DEFAULT_APP_NAME;
  const source = sourceUrl(process.env.SOURCE_URL?.trim() || env.SOURCE_URL);
  const rawBrandingDir =
    process.env.BRANDING_DIR?.trim() || env.BRANDING_DIR?.trim();
  const brandingDir = rawBrandingDir
    ? path.resolve(envDir, rawBrandingDir)
    : undefined;
  const defaultManifest = buildWebManifest(appName);
  const brandingMiddleware = createBrandingMiddleware(
    brandingDir,
    defaultManifest,
  );

  return {
    plugins: [
      react(),
      {
        name: "app-name",
        transformIndexHtml: (html: string) => brandHtml(html, appName),
      },
      {
        name: "default-branding",
        configureServer(server) {
          server.middlewares.use("/branding", brandingMiddleware);
        },
        configurePreviewServer(server) {
          server.middlewares.use("/branding", brandingMiddleware);
        },
        generateBundle() {
          for (const file of BRANDING_FILE_NAMES) {
            this.emitFile({
              type: "asset",
              fileName: `default-branding/${file}`,
              source:
                file === "site.webmanifest"
                  ? defaultManifest
                  : readFileSync(path.join(defaultBrandingDir, file)),
            });
          }
        },
      },
      // Browsers download the bundled packages, so their license texts go with them.
      {
        name: "third-party-notices",
        generateBundle() {
          this.emitFile({
            type: "asset",
            fileName: "third-party-notices.txt",
            source: readFileSync(
              path.join(envDir, "third-party-notices.txt"),
              "utf8",
            ),
          });
        },
      },
      // Nothing renders before the session check, so it runs while the scripts download. `fetch` in api-client.ts reuses
      // the response only while its credentials mode stays 'include'. Mock mode has no API to preload from.
      {
        name: "preload-session",
        transformIndexHtml: () =>
          mock
            ? []
            : [
                {
                  tag: "link",
                  attrs: {
                    rel: "preload",
                    as: "fetch",
                    href: "/api/auth/me",
                    crossorigin: "use-credentials",
                  },
                  injectTo: "head" as const,
                },
              ],
      },
    ],
    define: {
      __APP_NAME__: JSON.stringify(appName),
      __SOURCE_URL__: JSON.stringify(source),
    },
    resolve: { alias: { "@": path.join(root, "src") } },
    // The MSW worker is served only in mock mode so production builds never ship it.
    publicDir: mock ? "mock-public" : false,
    server: {
      proxy: { "/api": `http://localhost:${apiPort}` },
    },
    build: { sourcemap: false, chunkSizeWarningLimit: 700 },
  };
});
