import { defineProject } from "vitest/config";

// Integration tests need Postgres; they run separately via `test:int` (vitest.integration.config.ts).
export default defineProject({
  test: {
    name: "api",
    environment: "node",
    include: ["test/unit/**/*.test.ts"],
    exclude: ["test/integration/**", "node_modules/**"],
  },
});
