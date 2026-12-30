import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import InventoryPage from "@/features/inventory/inventory-page";
import { renderApp } from "./render";

describe("InventoryPage", () => {
  it("renders inventory rows, totals, grouping, and filter checkboxes", async () => {
    const user = userEvent.setup();
    renderApp(<InventoryPage />, { route: "/inventory" });

    expect(
      await screen.findByRole("heading", { name: "Inventory" }),
    ).toBeTruthy();
    expect(await screen.findByText(/Total \(\d+ items\)/)).toBeTruthy();

    await user.click(screen.getByRole("radio", { name: "Product type" }));
    expect(screen.getByTestId("location")).toHaveTextContent(
      "/inventory?group=type",
    );
    const groupToggle = await screen.findByRole("button", {
      name: /Card \(\d+\)/,
    });
    expect(groupToggle).toHaveAttribute("aria-expanded", "true");
    await user.click(groupToggle);
    expect(groupToggle).toHaveAttribute("aria-expanded", "false");

    await user.click(screen.getByRole("checkbox", { name: "Low stock only" }));
    expect(screen.getByTestId("location")).toHaveTextContent("low=1");
  });
});
