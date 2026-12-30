import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    name: "api-integration",
    environment: "node",
    include: ["test/integration/**/*.test.ts"],
    globalSetup: ["test/helpers/global-setup.ts"],
    pool: "forks",
    testTimeout: 30_000,
    hookTimeout: 120_000,
  },
});
