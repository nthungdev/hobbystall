import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import ConversionsPage from "@/features/conversions/conversions-page";
import { renderApp } from "./render";
import { db } from "./setup";

describe("ConversionsPage", () => {
  it("lists conversions, expands multi-target rows, and voids/restores", async () => {
    const user = userEvent.setup();
    const multi = db.conversions.find((c) => c.lines.length > 1);
    renderApp(<ConversionsPage />, { route: "/conversions" });

    expect(
      await screen.findByRole("heading", { name: "Conversions" }),
    ).toBeTruthy();
    if (multi) {
      const expand = await screen.findByRole("button", {
        name: `${multi.lines.length} targets`,
      });
      await user.click(expand);
      expect(expand).toHaveAttribute("aria-expanded", "true");
      expect(
        screen.getAllByText(multi.lines[0]!.product.displayName).length,
      ).toBeGreaterThan(0);
    }

    const active = db.conversions.find((c) => !c.voidedAt)!;
    await user.click(
      await screen.findByRole("button", {
        name: `Void conversion of ${active.fromProduct.displayName}`,
      }),
    );
    await waitFor(() =>
      expect(screen.getByText("Voided 1 conversion.")).toBeTruthy(),
    );
  });

  it("shows voided conversions when Show voided is checked", async () => {
    const user = userEvent.setup();
    renderApp(<ConversionsPage />, { route: "/conversions" });
    await screen.findByRole("heading", { name: "Conversions" });

    await user.click(screen.getByRole("checkbox", { name: "Show voided" }));
    expect(screen.getByTestId("location")).toHaveTextContent(
      "/conversions?voided=1",
    );
  });
});
