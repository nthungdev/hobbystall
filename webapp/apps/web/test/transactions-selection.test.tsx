import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import TransactionsPage from "@/features/transactions/transactions-page";
import { renderApp } from "./render";
import { db } from "./setup";

function seedRows(count = 7) {
  const template = db.transactions[0]!;
  db.transactions = Array.from({ length: count }, (_, i) => ({
    ...template,
    id: crypto.randomUUID(),
    voidedAt: null,
    createdAt: new Date(Date.UTC(2026, 10, 10, 12, count - i)).toISOString(),
    product: {
      ...template.product,
      name: `Item ${i}`,
      displayName: `Item ${i}`,
    },
  }));
}
const boxes = () => screen.getAllByRole("checkbox", { name: /^Select Item/ });

describe("Transactions selection", () => {
  it("selects an exact subset and Shift-click range, skips voided rows and resets the anchor on Clear", async () => {
    seedRows();
    db.transactions[3]!.voidedAt = new Date().toISOString();
    const user = userEvent.setup();
    renderApp(<TransactionsPage />, { route: "/transactions?voided=1" });
    await screen.findByRole("checkbox", { name: "Select Item 0" });
    await user.click(boxes()[6]!);
    await user.click(boxes()[1]!);
    fireEvent.click(boxes()[4]!, { shiftKey: true });
    expect(boxes()[3]).toBeDisabled();
    boxes().forEach((box, i) => {
      expect(box).toHaveAttribute(
        "aria-checked",
        String([1, 2, 4, 6].includes(i)),
      );
    });
    expect(screen.getByText(/4 selected · Total/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Clear" }));
    fireEvent.click(boxes()[4]!, { shiftKey: true });
    expect(screen.getByText(/1 selected · Total/)).toBeInTheDocument();
    boxes().forEach((box, i) => {
      expect(box).toHaveAttribute("aria-checked", String(i === 4));
    });
  });

  it("supports keyboard checkbox selection and page-wide selection without including voided rows", async () => {
    seedRows();
    db.transactions[3]!.voidedAt = new Date().toISOString();
    const user = userEvent.setup();
    renderApp(<TransactionsPage />, { route: "/transactions?voided=1" });
    const first = await screen.findByRole("checkbox", {
      name: "Select Item 0",
    });
    first.focus();
    await user.keyboard(" ");
    expect(first).toBeChecked();
    await user.keyboard(" ");
    expect(first).not.toBeChecked();
    fireEvent.click(first, { detail: 0 });
    expect(first).toBeChecked();
    await user.click(
      screen.getByRole("checkbox", { name: "Select all rows on this page" }),
    );
    expect(screen.getByText(/6 selected · Total/)).toBeInTheDocument();
    expect(
      screen.getByRole("checkbox", { name: "Select Item 3" }),
    ).not.toBeChecked();
    await user.click(
      screen.getByRole("checkbox", { name: "Select all rows on this page" }),
    );
    expect(screen.queryByText(/selected · Total/)).not.toBeInTheDocument();
  });

  it.each(["type", "sort", "page", "pageSize", "attention", "search"] as const)(
    "clears selection after %s changes",
    async (change) => {
      seedRows(30);
      const user = userEvent.setup();
      renderApp(<TransactionsPage />, { route: "/transactions?pageSize=25" });
      await user.click(
        await screen.findByRole("checkbox", { name: "Select Item 0" }),
      );
      if (change === "type")
        await user.click(screen.getByRole("radio", { name: "Buys" }));
      if (change === "sort")
        await user.click(
          within(screen.getByRole("grid")).getByRole("button", { name: "Qty" }),
        );
      if (change === "page")
        await user.click(screen.getByRole("button", { name: "Next page" }));
      if (change === "pageSize")
        await user.selectOptions(
          screen.getByRole("combobox", { name: "Rows" }),
          "50",
        );
      if (change === "attention")
        await user.click(
          screen.getByRole("button", { name: /^Needs attention/ }),
        );
      if (change === "search")
        await user.type(
          screen.getByRole("searchbox", { name: "Search" }),
          "Item 0",
        );
      await waitFor(() =>
        expect(screen.queryByText(/selected · Total/)).not.toBeInTheDocument(),
      );
    },
  );

  it("retains selection during background refresh and bulk Void affects only the selected rows", async () => {
    seedRows();
    const user = userEvent.setup();
    const { queryClient } = renderApp(<TransactionsPage />, {
      route: "/transactions",
    });
    await user.click(
      await screen.findByRole("checkbox", { name: "Select Item 1" }),
    );
    await user.click(screen.getByRole("checkbox", { name: "Select Item 4" }));
    expect(screen.getByText(/2 selected · Total/)).toBeInTheDocument();
    await act(async () => {
      await queryClient.invalidateQueries({ queryKey: ["transactions"] });
    });
    expect(screen.getByText(/2 selected · Total/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Void" }));
    await waitFor(() =>
      expect(db.transactions.filter((row) => row.voidedAt)).toHaveLength(2),
    );
    expect(
      db.transactions
        .filter((row) => row.voidedAt)
        .map((row) => row.product.name),
    ).toEqual(["Item 1", "Item 4"]);
  });
});
