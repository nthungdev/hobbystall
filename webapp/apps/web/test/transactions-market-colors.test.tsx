import { type Transaction, transactionFixture } from "@hobbystall/shared";
import { screen, waitFor, within } from "@testing-library/react";
import { HttpResponse, http } from "msw";
import { describe, expect, it } from "vitest";
import TransactionsPage from "@/features/transactions/transactions-page";
import { renderApp } from "./render";
import { db, server } from "./setup";

// type, price, market price, shown text, color with the built-in limits, color with the user's limits
const cases = [
  ["buy", 1, 5, "20.0%", "green", "green"],
  ["buy", 1.05, 5, "21.0%", "light-green", "green"],
  ["buy", 2, 5, "40.0%", "neutral", "light-green"],
  ["buy", 3.25, 5, "65.0%", "light-red", "light-red"],
  ["buy", 4, 5, "80.0%", "red", "red"],
  ["sell", 1, 5, "20.0%", "red", "red"],
  ["sell", 1.5, 5, "30.0%", "light-red", "light-red"],
  ["sell", 3, 5, "60.0%", "neutral", "neutral"],
  ["sell", 4, 5, "80.0%", "light-green", "light-green"],
  ["sell", 4.1, 5, "82.0%", "green", "green"],
  ["buy", 1, null, "—", null, null],
  ["sell", 1, 0, "—", null, null],
  ["buy", 19.99, 100, "20.0%", "green", "green"],
  ["buy", 20.01, 100, "20.0%", "light-green", "green"],
] as const;

function showCases() {
  db.transactions = cases.map(
    ([type, unitPrice, marketPrice], index): Transaction => ({
      ...transactionFixture,
      id: "00000000-0000-4000-8000-" + String(index).padStart(12, "0"),
      type,
      unitPrice,
      marketPrice,
      total: transactionFixture.quantity * unitPrice,
      product: {
        ...transactionFixture.product,
        name: "Color case " + index,
        displayName: "Color case " + index,
      },
    }),
  );
  renderApp(<TransactionsPage />, { route: "/transactions" });
}

async function expectTones(tones: readonly (string | null)[]) {
  const grid = await screen.findByRole("grid", { name: "Transactions" });
  await waitFor(() => {
    for (const [index, [, , , text]] of cases.entries()) {
      const name = within(grid).getByText("Color case " + index);
      const row = name.closest("tr")!;
      const cell = within(row).getAllByRole("gridcell")[11]!;
      expect(cell).toHaveTextContent(text);
      const colored = cell.querySelector("[data-market-tone]");
      expect(colored?.getAttribute("data-market-tone") ?? null, text).toBe(
        tones[index],
      );
      expect(cell.querySelector(".market-percent")).toBe(colored);
    }
  });
}

describe("Transactions market colors", () => {
  it("colors the unrounded ratio with the default limits and leaves missing markets uncolored", async () => {
    showCases();
    await expectTones(cases.map((c) => c[4]));
  });

  it("follows the user's own limits, for the side that has them", async () => {
    db.marketLimits.buy = [25, 50, 60, 75];
    showCases();
    await expectTones(cases.map((c) => c[5]));
  });

  it("shows percents without a color when the limits cannot load", async () => {
    server.use(
      http.get("/api/market-limits", () =>
        HttpResponse.json(
          { error: { code: "INTERNAL", message: "x" }, requestId: "test" },
          { status: 500 },
        ),
      ),
    );
    showCases();
    await expectTones(cases.map(() => null));
  });
});
