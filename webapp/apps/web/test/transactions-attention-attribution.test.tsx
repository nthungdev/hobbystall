import { INTERNAL_ERROR_MESSAGE } from "@hobbystall/shared";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http } from "msw";
import { describe, expect, it } from "vitest";
import TransactionsPage from "@/features/transactions/transactions-page";
import { formatDateTime } from "@/lib/format";
import { fail } from "@/mocks/handlers";
import { renderApp } from "./render";
import { db, server } from "./setup";

function seedRows() {
  db.transactions = db.transactions.slice(0, 3).map((row, i) => ({
    ...row,
    needsAttention: i < 2,
    voidedAt: i === 1 ? new Date().toISOString() : null,
    product: { ...row.product, name: `Item ${i}`, displayName: `Item ${i}` },
  }));
}
async function actions(name = "Item 0") {
  const user = userEvent.setup();
  await screen.findByRole("columnheader", { name: "Product" });
  await waitFor(() =>
    expect(
      screen.getByRole("button", { name: `Actions for ${name}` }),
    ).toBeInTheDocument(),
  );
  await user.click(
    await screen.findByRole("button", { name: `Actions for ${name}` }),
  );
  return user;
}
async function showBy() {
  const user = userEvent.setup();
  await screen.findByRole("grid");
  await user.click(screen.getByRole("button", { name: "Columns and density" }));
  await user.click(screen.getByRole("menuitemcheckbox", { name: "By" }));
  await user.keyboard("{Escape}");
  return user;
}

describe("Transaction attention and attribution", () => {
  it("shows a global active unresolved count despite search, filters and solves flags", async () => {
    seedRows();
    const user = userEvent.setup();
    renderApp(<TransactionsPage />, { route: "/transactions?q=absent&page=2" });
    await user.click(
      await screen.findByRole("button", { name: "Needs attention (1)" }),
    );
    expect(screen.getByTestId("location")).toHaveTextContent(
      "needsAttention=true",
    );
    expect(screen.getByTestId("location")).not.toHaveTextContent("page=2");
    expect(
      screen.queryByRole("img", { name: "Needs attention" }),
    ).not.toBeInTheDocument();
    await user.clear(screen.getByRole("searchbox", { name: "Search" }));
    await screen.findByRole("img", { name: "Needs attention" });
    expect(
      screen.getByRole("img", { name: "Needs attention" }).closest("tr"),
    ).toHaveClass("[&_td]:bg-warning-soft");
    await actions();
    await user.click(
      screen.getByRole("menuitem", { name: "Solve attention flag" }),
    );
    expect(
      await screen.findByRole("button", { name: "Needs attention (0)" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("img", { name: "Needs attention" }),
    ).not.toBeInTheDocument();
  });

  it.each(["editor", "viewer"] as const)(
    "limits %s controls while showing attention flags",
    async (role) => {
      seedRows();
      db.role = role;
      renderApp(<TransactionsPage />, { route: "/transactions" });
      await screen.findByRole("img", { name: "Needs attention" });
      expect(
        screen.queryByRole("button", { name: /^Needs attention/ }),
      ).not.toBeInTheDocument();
      let user = await actions();
      expect(
        screen.queryByRole("menuitem", { name: "Solve attention flag" }),
      ).not.toBeInTheDocument();
      await user.keyboard("{Escape}");
      user = await actions("Item 2");
      if (role === "editor") {
        await user.click(
          screen.getByRole("menuitem", { name: "Flag for attention" }),
        );
        await waitFor(() =>
          expect(db.transactions[2]!.needsAttention).toBe(true),
        );
        expect(
          screen.getAllByRole("img", { name: "Needs attention" }),
        ).toHaveLength(2);
      } else
        expect(
          screen.queryByRole("menuitem", { name: "Flag for attention" }),
        ).not.toBeInTheDocument();
      await user.keyboard("{Escape}");
      await showBy();
      expect(
        screen.queryByRole("button", { name: /^Change By/ }),
      ).not.toBeInTheDocument();
    },
  );

  it("hides attention mutations and reassignment for voided rows", async () => {
    seedRows();
    renderApp(<TransactionsPage />, { route: "/transactions?voided=1" });
    const user = await actions("Item 1");
    expect(
      screen.queryByRole("menuitem", {
        name: /Solve attention|Flag for attention/,
      }),
    ).not.toBeInTheDocument();
    await user.keyboard("{Escape}");
    await showBy();
    expect(
      screen.queryByRole("button", { name: "Change By for Item 1" }),
    ).not.toBeInTheDocument();
  });

  it("keeps the flag visible when solving fails", async () => {
    seedRows();
    server.use(
      http.patch("*/api/transactions/:id/attention", () =>
        fail(500, "INTERNAL", "Cannot solve this flag."),
      ),
    );
    renderApp(<TransactionsPage />, { route: "/transactions" });
    await screen.findByRole("button", { name: "Needs attention (1)" });
    const user = await actions();
    await user.click(
      await screen.findByRole("menuitem", { name: "Solve attention flag" }),
    );
    expect(await screen.findByText(INTERNAL_ERROR_MESSAGE)).toBeInTheDocument();
    expect(
      screen.getByRole("img", { name: "Needs attention" }),
    ).toBeInTheDocument();
  });

  it("reassigns By to an active user, preserves Added on and refreshes entry-pay", async () => {
    seedRows();
    const row = db.transactions[0]!;
    const added = row.createdAt;
    const target = db.users.find(
      (person) => person.id !== row.createdBy?.id && !person.disabledAt,
    )!;
    const disabled = {
      ...target,
      id: crypto.randomUUID(),
      displayName: "Disabled person",
      disabledAt: new Date().toISOString(),
    };
    db.users.push(disabled);
    const { queryClient } = renderApp(<TransactionsPage />, {
      route: "/transactions",
    });
    queryClient.setQueryData(["entry-pay", "summary"], []);
    const user = await showBy();
    await user.click(
      screen.getByRole("button", { name: "Change By for Item 0" }),
    );
    const dialog = screen.getByRole("dialog", { name: "Change By" });
    await waitFor(() =>
      expect(within(dialog).getByRole("combobox")).not.toBeDisabled(),
    );
    expect(
      within(dialog).queryByRole("option", { name: disabled.displayName }),
    ).not.toBeInTheDocument();
    await user.selectOptions(
      within(dialog).getByRole("combobox", { name: "By" }),
      target.id,
    );
    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );
    expect(row.createdBy?.id).toBe(target.id);
    expect(row.createdAt).toBe(added);
    expect(
      screen.getByRole("button", { name: "Change By for Item 0" }),
    ).toHaveTextContent(target.displayName);
    expect(screen.getAllByText(formatDateTime(added)).length).toBeGreaterThan(
      0,
    );
    expect(
      queryClient.getQueryState(["entry-pay", "summary"])?.isInvalidated,
    ).toBe(true);
  });

  it("keeps attribution unchanged and the dialog open if reassignment fails", async () => {
    seedRows();
    const originalBy = db.transactions[0]!.createdBy;
    const target = db.users.find(
      (person) => person.id !== originalBy?.id && !person.disabledAt,
    )!;
    server.use(
      http.patch("*/api/transactions/:id/assignment", () =>
        fail(409, "CONFLICT", "Reload before reassigning."),
      ),
    );
    renderApp(<TransactionsPage />, { route: "/transactions" });
    const user = await showBy();
    await user.click(
      screen.getByRole("button", { name: "Change By for Item 0" }),
    );
    const dialog = screen.getByRole("dialog", { name: "Change By" });
    await waitFor(() =>
      expect(within(dialog).getByRole("combobox")).not.toBeDisabled(),
    );
    await user.selectOptions(within(dialog).getByRole("combobox"), target.id);
    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(
      await screen.findByText("Reload before reassigning."),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("dialog", { name: "Change By" }),
    ).toBeInTheDocument();
    expect(db.transactions[0]!.createdBy).toEqual(originalBy);
  });

  it("preserves Added on, By and attention through an inline correction", async () => {
    seedRows();
    const original = db.transactions[0]!;
    const { createdAt, createdBy } = original;
    renderApp(<TransactionsPage />, { route: "/transactions" });
    const user = userEvent.setup();
    await screen.findByRole("img", { name: "Needs attention" });
    const row = screen
      .getByRole("button", { name: "Actions for Item 0" })
      .closest("tr")!;
    await user.dblClick(
      within(row).getByText(String(original.quantity), { exact: true }),
    );
    const input = within(row).getByRole("textbox");
    await user.clear(input);
    await user.type(input, "7{Enter}");
    await waitFor(() => expect(original.voidedAt).not.toBeNull());
    const replacement = db.transactions.find(
      (item) => item.id !== original.id && item.quantity === 7,
    )!;
    expect(replacement.createdAt).toBe(createdAt);
    expect(replacement.createdBy).toEqual(createdBy);
    expect(replacement.needsAttention).toBe(true);
  });
});
