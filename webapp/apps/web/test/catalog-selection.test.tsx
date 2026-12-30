import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import CatalogPage from "@/features/catalog/catalog-page";
import { renderApp } from "./render";
import { db } from "./setup";

describe("Catalog selection", () => {
  it("selects a Shift-click range in displayed order while preserving another selected row", async () => {
    const user = userEvent.setup();
    renderApp(<CatalogPage />, { route: "/catalog" });
    await screen.findByRole("checkbox", {
      name: "Select all products on this page",
    });
    const boxes = screen
      .getAllByRole("checkbox", { name: /^Select / })
      .slice(1);
    await user.click(boxes[6]!);
    await user.click(boxes[1]!);
    fireEvent.click(boxes[4]!, { shiftKey: true });
    for (let i = 0; i < boxes.length; i++)
      expect(boxes[i]).toHaveAttribute(
        "aria-checked",
        String((i >= 1 && i <= 4) || i === 6),
      );
    expect(
      screen.getByRole("toolbar", { name: "Selected catalog products" }),
    ).toHaveTextContent("5 selected");
    await user.click(screen.getByRole("button", { name: "Clear" }));
    fireEvent.click(boxes[4]!, { shiftKey: true });
    expect(
      screen.getByRole("toolbar", { name: "Selected catalog products" }),
    ).toHaveTextContent("1 selected");
  });

  it.each(["type", "link", "archived", "search", "attention"] as const)(
    "clears selection and its range anchor after a %s filter change",
    async (filter) => {
      const user = userEvent.setup();
      renderApp(<CatalogPage />, { route: "/catalog" });
      await user.click(
        await screen.findByRole("checkbox", {
          name: `Select ${db.products[0]!.displayName}`,
        }),
      );
      if (filter === "type")
        await user.click(screen.getByRole("radio", { name: "Cards" }));
      if (filter === "link")
        await user.click(screen.getByRole("radio", { name: "Linked" }));
      if (filter === "archived")
        await user.click(
          screen.getByRole("checkbox", { name: "Show archived" }),
        );
      if (filter === "search")
        await user.type(
          screen.getByRole("searchbox", { name: "Search" }),
          "Meowth",
        );
      if (filter === "attention")
        await user.click(
          screen.getByRole("button", { name: /^Needs attention/ }),
        );
      await waitFor(() =>
        expect(
          screen.queryByRole("toolbar", { name: "Selected catalog products" }),
        ).not.toBeInTheDocument(),
      );
      await waitFor(() =>
        expect(
          screen
            .queryAllByRole("checkbox", { name: /^Select / })
            .slice(1)
            .every((box) => !box.hasAttribute("disabled")),
        ).toBe(true),
      );
      const boxes = screen
        .queryAllByRole("checkbox", { name: /^Select / })
        .slice(1);
      if (boxes.length > 2) {
        fireEvent.click(boxes[2]!, { shiftKey: true });
        expect(
          screen.getByRole("toolbar", { name: "Selected catalog products" }),
        ).toHaveTextContent("1 selected");
      }
    },
  );

  it("clears selection on explicit page changes", async () => {
    const user = userEvent.setup();
    const template = db.products[0]!;
    for (let index = 0; index < 55; index++)
      db.products.push({
        ...template,
        id: crypto.randomUUID(),
        name: `Z extra ${index}`,
        displayName: `Z extra ${index}`,
      });
    renderApp(<CatalogPage />, { route: "/catalog" });
    await user.click(
      await screen.findByRole("checkbox", {
        name: `Select ${template.displayName}`,
      }),
    );
    await user.click(screen.getByRole("button", { name: "Next" }));
    await waitFor(() =>
      expect(
        screen.queryByRole("toolbar", { name: "Selected catalog products" }),
      ).not.toBeInTheDocument(),
    );
    expect(screen.getByTestId("location")).toHaveTextContent("page=2");
    await user.click(screen.getByRole("button", { name: "Previous" }));
    expect(
      await screen.findByRole("checkbox", {
        name: `Select ${template.displayName}`,
      }),
    ).not.toBeChecked();
  });

  it("retains selection through a background refresh", async () => {
    const user = userEvent.setup();
    const product = db.products[0]!;
    const { queryClient } = renderApp(<CatalogPage />, { route: "/catalog" });
    await user.click(
      await screen.findByRole("checkbox", {
        name: `Select ${product.displayName}`,
      }),
    );
    await act(async () => {
      await queryClient.invalidateQueries({ queryKey: ["products"] });
    });
    expect(
      screen.getByRole("checkbox", { name: `Select ${product.displayName}` }),
    ).toBeChecked();
    expect(
      screen.getByRole("toolbar", { name: "Selected catalog products" }),
    ).toHaveTextContent("1 selected");
  });
});
