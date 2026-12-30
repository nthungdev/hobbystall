import {
  displayName,
  FIXTURE_IDS,
  inventoryRowFixture,
  type Product,
  productName,
} from "@hobbystall/shared";
import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse, http } from "msw";
import { describe, expect, it } from "vitest";
import { ME_QUERY_KEY } from "@/components/auth/auth-provider";
import ProductDetailPage from "@/features/catalog/product-detail-page";
import { renderApp } from "./render";
import { db, server } from "./setup";

const impactHash = "b".repeat(64);
const linkLabel = "Link to PokeWallet";
const relinkLabel = "Re-link to PokeWallet";

function renderDetail(product: Product, beforeConfirm?: () => Promise<void>) {
  const route = "/catalog/" + product.id;
  const card = db.cards[1]!;
  const name = productName(card);
  const linked = {
    ...product,
    name,
    displayName: displayName(name, product.variant),
    cardNumber: card.number,
    setName: card.setName,
    pokewalletCardId: card.id,
  };
  const confirmCalls: unknown[] = [];
  const movementDate = "2025-04-03";
  let current = product;
  server.use(
    http.get("*/api/products/" + product.id, () =>
      HttpResponse.json({ data: current }),
    ),
    http.get("*/api/inventory/" + product.id, () =>
      HttpResponse.json({
        data: {
          row: null,
          movements:
            current === linked
              ? [
                  {
                    date: movementDate,
                    kind: "buy",
                    refId: FIXTURE_IDS.buy,
                    qtyDelta: 1,
                    amount: 3,
                    runningStock: 1,
                  },
                ]
              : [],
        },
      }),
    ),
    http.post("*/api/products/" + product.id + "/pokewallet-link/preview", () =>
      HttpResponse.json({
        data: {
          productId: product.id,
          cardId: card.id,
          name,
          variant: product.variant,
          transactionCount: 1,
          conversionInputCount: 0,
          conversionOutputCount: 0,
          collisionProductIds: [],
          mergeProducts: [],
          impactHash,
        },
      }),
    ),
    http.post(
      "*/api/products/" + product.id + "/pokewallet-link/confirm",
      async ({ request }) => {
        confirmCalls.push(await request.json());
        await beforeConfirm?.();
        current = linked;
        return HttpResponse.json({ data: linked });
      },
    ),
  );
  const { queryClient } = renderApp(<ProductDetailPage />, {
    route,
    path: "/catalog/:id",
  });
  const user = userEvent.setup();

  async function previewLink(label: string) {
    await user.click(await screen.findByRole("button", { name: label }));
    const dialog = within(await screen.findByRole("dialog"));
    await user.type(
      dialog.getByRole("searchbox", { name: "Find product" }),
      card.name,
    );
    await user.click(dialog.getByRole("button", { name: "Search" }));
    const results = within(
      await dialog.findByRole("list", { name: "Search results" }),
    );
    await user.click(
      results.getByRole("button", { name: new RegExp(card.name) }),
    );
    await dialog.findByRole("button", { name: "Confirm link" });
    return dialog;
  }

  return {
    card,
    confirmCalls,
    linked,
    movementDate,
    previewLink,
    queryClient,
    route,
    user,
  };
}

describe("PokeWallet linking from product detail", () => {
  it.each([
    { label: linkLabel, previouslyLinked: false },
    { label: relinkLabel, previouslyLinked: true },
  ])(
    "lets an editor use $label and refreshes the original detail route",
    async ({ label, previouslyLinked }) => {
      db.role = "editor";
      const product = {
        ...db.products[0]!,
        pokewalletCardId: previouslyLinked ? db.cards[0]!.id : null,
      };
      const {
        card,
        confirmCalls,
        linked,
        movementDate,
        previewLink,
        route,
        user,
      } = renderDetail(product);
      const dialog = await previewLink(label);
      expect(confirmCalls).toEqual([]);

      await user.click(dialog.getByRole("button", { name: "Confirm link" }));

      expect(
        await screen.findByRole("heading", { name: linked.displayName }),
      ).toBeInTheDocument();
      expect(
        await screen.findByRole("cell", { name: movementDate }),
      ).toBeInTheDocument();
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      expect(
        screen.getByRole("button", { name: relinkLabel }),
      ).toBeInTheDocument();
      expect(screen.getByTestId("location").textContent).toBe(route);
      expect(confirmCalls).toEqual([{ cardId: card.id, impactHash }]);
    },
  );

  it("closes a preview without confirming and clears it on reopen", async () => {
    db.role = "editor";
    const product = { ...db.products[0]!, pokewalletCardId: null };
    const { confirmCalls, previewLink, route, user } = renderDetail(product);
    const dialog = await previewLink(linkLabel);

    await user.click(dialog.getByRole("button", { name: "Close" }));

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: product.displayName }),
    ).toBeInTheDocument();
    expect(screen.getByTestId("location").textContent).toBe(route);
    expect(confirmCalls).toEqual([]);
    await user.click(screen.getByRole("button", { name: linkLabel }));
    expect(
      within(await screen.findByRole("dialog")).queryByRole("button", {
        name: "Confirm link",
      }),
    ).not.toBeInTheDocument();
  });

  it("keeps the dialog closed if the product becomes ineligible during confirmation", async () => {
    db.role = "editor";
    const product = { ...db.products[0]!, pokewalletCardId: null };
    let finishConfirmation = () => {};
    const confirmation = new Promise<void>((resolve) => {
      finishConfirmation = resolve;
    });
    const { confirmCalls, linked, previewLink, queryClient, user } =
      renderDetail(product, () => confirmation);
    const dialog = await previewLink(linkLabel);
    await user.click(dialog.getByRole("button", { name: "Confirm link" }));
    await waitFor(() => expect(confirmCalls).toHaveLength(1));

    try {
      act(() => {
        queryClient.setQueryData(["products", "detail", product.id], {
          ...product,
          archivedAt: product.updatedAt,
        });
      });
      await waitFor(() =>
        expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
      );
    } finally {
      finishConfirmation();
    }

    await screen.findByText(linked.displayName, { selector: "h1" });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: relinkLabel }),
    ).toBeInTheDocument();
  });

  it("shows market value from the inventory snapshot until inventory refreshes", async () => {
    db.role = "editor";
    const product = { ...db.products[0]!, marketPrice: 2.5 };
    const { queryClient } = renderDetail(product);
    await screen.findByRole("heading", { name: product.displayName });
    const row = {
      ...inventoryRowFixture,
      productId: product.id,
      inStock: 2,
      marketPrice: 2.5,
      marketValue: 5,
    };
    act(() => {
      queryClient.setQueryData(["inventory", "detail", product.id], {
        row,
        movements: [],
      });
      queryClient.setQueryData(["products", "detail", product.id], {
        ...product,
        marketPrice: 12,
      });
    });

    await screen.findByText("$12.00");
    const marketValue = screen.getByText("Value at market").nextElementSibling;
    expect(marketValue).toHaveTextContent("$5.00");
    act(() => {
      queryClient.setQueryData(["inventory", "detail", product.id], {
        row: { ...row, inStock: 3, marketPrice: 12, marketValue: 36 },
        movements: [],
      });
    });
    await waitFor(() => expect(marketValue).toHaveTextContent("$36.00"));
  });

  it.each([
    { role: "viewer", state: "active", linked: false },
    { role: "viewer", state: "active", linked: true },
    { role: "editor", state: "archived", linked: false },
    { role: "editor", state: "merged", linked: true },
  ] as const)(
    "hides linking actions for a $role on a $state product (linked: $linked)",
    async ({ role, state, linked }) => {
      db.role = role;
      const product = {
        ...db.products[0]!,
        pokewalletCardId: linked ? db.cards[0]!.id : null,
        archivedAt: state === "archived" ? "2026-11-07T10:15:00.000Z" : null,
        mergedIntoId: state === "merged" ? db.products[1]!.id : null,
      };
      const { queryClient } = renderDetail(product);

      await screen.findByRole("heading", { name: product.displayName });
      await waitFor(() =>
        expect(queryClient.getQueryData(ME_QUERY_KEY)).toMatchObject({ role }),
      );
      if (role === "editor")
        await screen.findByRole("button", { name: "New buy" });
      expect(
        screen.queryByRole("button", { name: linkLabel }),
      ).not.toBeInTheDocument();
      expect(
        screen.queryByRole("button", { name: relinkLabel }),
      ).not.toBeInTheDocument();
    },
  );
});
