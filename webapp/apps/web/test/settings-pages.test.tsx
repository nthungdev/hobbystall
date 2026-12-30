import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import AuditPage from "@/features/settings/audit-page";
import IntegrationsPage from "@/features/settings/integrations-page";
import LocationsPage from "@/features/settings/locations-page";
import UsersPage from "@/features/settings/users-page";
import { renderApp } from "./render";

describe("Settings pages", () => {
  it("renders AuditPage and expands audit row details", async () => {
    const user = userEvent.setup();
    renderApp(<AuditPage />, { route: "/settings/audit" });

    const detailsButtons = await screen.findAllByRole("button", {
      name: "Details",
    });
    expect(detailsButtons.length).toBeGreaterThan(0);
    await user.click(detailsButtons[0]!);
    expect(screen.getByText("Before")).toBeTruthy();
    expect(screen.getByText("After")).toBeTruthy();
  });

  it("renders IntegrationsPage and opens the API key form", async () => {
    const user = userEvent.setup();
    renderApp(<IntegrationsPage />, { route: "/settings/integrations" });

    expect(await screen.findByText("PokeWallet")).toBeTruthy();
    const toggle = await screen.findByRole("button", {
      name: /Replace key|Add key/,
    });
    await user.click(toggle);
    expect(screen.getByLabelText("New API key")).toBeTruthy();
  });

  it("renders LocationsPage and adds a supplier", async () => {
    const user = userEvent.setup();
    renderApp(<LocationsPage />, { route: "/settings/locations" });

    expect(await screen.findByText("Suppliers")).toBeTruthy();
    const input = screen.getByLabelText("New suppliers name");
    await user.type(input, "Card Vault");
    await user.click(screen.getAllByRole("button", { name: "Add" })[0]!);
    expect(await screen.findByText("Card Vault")).toBeTruthy();
  });

  it("renders UsersPage and lists users", async () => {
    renderApp(<UsersPage />, { route: "/settings/users" });

    expect(await screen.findByRole("button", { name: "Invite" })).toBeTruthy();
    expect((await screen.findAllByText("Active")).length).toBeGreaterThan(0);
  });
});
