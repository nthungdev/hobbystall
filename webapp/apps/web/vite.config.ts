import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig, loadEnv } from "vite";
import { brandHtml, DEFAULT_APP_NAME, sourceUrl } from "./src/lib/branding";

const root = path.dirname(fileURLToPath(import.meta.url));
const envDir = path.resolve(root, "../..");

export default defineConfig(({ mode }) => {
  const rootEnv = loadEnv(mode, envDir, [
    "VITE_",
    "PORT",
    "APP_NAME",
    "SOURCE_URL",
  ]);
  const localEnv = loadEnv(mode, root, [
    "VITE_",
    "PORT",
    "APP_NAME",
    "SOURCE_URL",
  ]);
  const env = { ...rootEnv, ...localEnv };
  const mock = env.VITE_API_MOCK === "1";
  const apiPort = env.PORT?.trim() || process.env.PORT?.trim() || "3000";
  const appName =
    process.env.APP_NAME?.trim() || env.APP_NAME?.trim() || DEFAULT_APP_NAME;
  const source = sourceUrl(process.env.SOURCE_URL?.trim() || env.SOURCE_URL);

  return {
    plugins: [
      react(),
      {
        name: "app-name",
        transformIndexHtml: (html: string) => brandHtml(html, appName),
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
