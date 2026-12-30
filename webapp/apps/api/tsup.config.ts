import { defineConfig } from "tsup";

export default defineConfig({
  entry: ["src/index.ts", "src/seed.ts"],
  format: ["esm"],
  platform: "node",
  target: "node22",
  outDir: "dist",
  clean: true,
  sourcemap: true,
  // The built server is strict unless NODE_ENV says otherwise, also when NODE_ENV is blank.
  define: { __DEFAULT_NODE_ENV__: JSON.stringify("production") },
  // @hobbystall/shared ships TypeScript source only, so it must be bundled.
  noExternal: ["@hobbystall/shared"],
});
