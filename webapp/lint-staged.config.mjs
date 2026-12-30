const config = {
  "*.{js,ts,jsx,tsx,css,json}": [
    "prettier --write",
    "biome check --write --no-errors-on-unmatched",
  ],
  "*.{ts,tsx}": () => ["pnpm typecheck"],
};

export default config;
