import { render, screen, within } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { App } from "@/app";
import { Credits } from "@/components/credits";
import { DEFAULT_SOURCE_URL } from "@/lib/branding";

afterEach(() => window.history.replaceState(null, "", "/"));

it("credits PokéWallet, links to the source and states that the app is not affiliated", () => {
  render(<Credits />);
  expect(screen.getByRole("link", { name: "PokéWallet" })).toHaveAttribute(
    "href",
    "https://www.pokewallet.io",
  );
  expect(screen.getByRole("link", { name: "Source code" })).toHaveAttribute(
    "href",
    DEFAULT_SOURCE_URL,
  );
  expect(screen.getByText(/Not affiliated with Nintendo/)).toBeVisible();
});

it("shows the credits below a page of the app", async () => {
  window.history.replaceState(null, "", "/catalog");
  render(<App />);
  await screen.findByRole("heading", { name: "Catalog" }, { timeout: 5000 });
  const footer = screen.getByRole("contentinfo");
  expect(
    within(footer).getByRole("link", { name: "Source code" }),
  ).toBeVisible();
});
