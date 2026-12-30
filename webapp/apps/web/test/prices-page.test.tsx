import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import PricesPage from "@/features/prices/prices-page";
import { renderApp } from "./render";

describe("PricesPage", () => {
  it("validates short queries and searches PokeWallet on submit", async () => {
    const user = userEvent.setup();
    renderApp(<PricesPage />, { route: "/prices" });

    expect(
      await screen.findByRole("heading", { name: "Price Checker" }),
    ).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "Search" }));
    expect(screen.getByText("Enter something to search for.")).toBeTruthy();

    const search = screen.getByRole("searchbox", { name: "Search cards" });
    await user.type(search, "Charizard");
    await user.click(screen.getByRole("button", { name: "Search" }));

    expect(screen.getByTestId("location")).toHaveTextContent(
      "/prices?q=Charizard",
    );
    expect(await screen.findByText(/Showing \d+ of \d+ loaded/)).toBeTruthy();
  });
});
