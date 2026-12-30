import react from "@vitejs/plugin-react";
import { defineProject } from "vitest/config";

const root = decodeURIComponent(new URL(".", import.meta.url).pathname);

export default defineProject({
  plugins: [react()],
  resolve: { alias: { "@": root + "src" } },
  test: {
    name: "web",
    environment: "jsdom",
    setupFiles: ["./test/setup.ts"],
    include: ["test/**/*.test.{ts,tsx}"],
    css: false,
  },
});
