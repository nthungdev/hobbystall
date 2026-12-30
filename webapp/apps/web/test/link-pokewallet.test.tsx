import type { Card, Product, ProductLinkPreview } from "@hobbystall/shared";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse, http } from "msw";
import { describe, expect, it, vi } from "vitest";
import { LinkPokewalletDialog } from "@/features/catalog/link-pokewallet-dialog";
import { renderApp } from "./render";
import { db, server } from "./setup";

const picked = vi.hoisted(() => ({ card: null as Card | null }));
vi.mock("@/components/product-search/product-search", () => ({
  ProductSearch: ({ onPickCard }: { onPickCard: (card: Card) => void }) => (
    <button type="button" onClick={() => onPickCard(picked.card!)}>
      Pick card
    </button>
  ),
}));

function setup(
  product: Product,
  card: Card,
  impact: Partial<
    Pick<ProductLinkPreview, "collisionProductIds" | "mergeProducts">
  > = {},
) {
  picked.card = card;
  const previewCalls: unknown[] = [];
  const confirmCalls: unknown[] = [];
  server.use(
    http.post(
      "*/api/products/:id/pokewallet-link/preview",
      async ({ request }) => {
        previewCalls.push(await request.json());
        return HttpResponse.json({
          data: {
            productId: product.id,
            cardId: card.id,
            name: card.name,
            variant: product.variant,
            transactionCount: 3,
            conversionInputCount: 1,
            conversionOutputCount: 0,
            collisionProductIds: [],
            mergeProducts: [],
            impactHash: "a".repeat(64),
            ...impact,
          },
        });
      },
    ),
    http.post(
      "*/api/products/:id/pokewallet-link/confirm",
      async ({ request }) => {
        confirmCalls.push(await request.json());
        return HttpResponse.json({ data: product });
      },
    ),
  );
  const onClose = vi.fn();
  renderApp(<LinkPokewalletDialog product={product} onClose={onClose} />);
  return { previewCalls, confirmCalls, onClose, user: userEvent.setup() };
}

describe("PokeWallet catalog linking", () => {
  it("previews affected history and preserves the source product variant before confirmation", async () => {
    const product = { ...db.products[0]!, variant: "Reverse Holo" as const };
    const card = db.cards[0]!;
    const { user, previewCalls, confirmCalls, onClose } = setup(product, card);
    await user.click(screen.getByRole("button", { name: "Pick card" }));
    expect(
      await screen.findByText(/3 transactions, 1 conversion inputs/),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/Existing variant \(Reverse Holo\) stays unchanged/),
    ).toBeInTheDocument();
    expect(confirmCalls).toEqual([]);
    await user.click(screen.getByRole("button", { name: "Confirm link" }));
    await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
    expect(previewCalls).toEqual([{ cardId: card.id }]);
    expect(confirmCalls).toEqual([
      { cardId: card.id, impactHash: "a".repeat(64) },
    ]);
  });

  it("previews a duplicate and its history as an automatic merge into the original product", async () => {
    const product = db.products[0]!;
    const card = db.cards[0]!;
    const duplicate = db.products[1]!;
    const { user, confirmCalls, onClose } = setup(product, card, {
      mergeProducts: [
        {
          productId: duplicate.id,
          displayName: "Duplicate Meowth ex",
          transactionCount: 2,
          conversionInputCount: 1,
          conversionOutputCount: 0,
        },
      ],
    });
    await user.click(screen.getByRole("button", { name: "Pick card" }));

    expect(
      await screen.findByText(
        "Products that will merge into " + product.displayName,
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole("listitem")).toHaveTextContent(
      "Duplicate Meowth ex · 2 transactions, 1 conversion inputs, 0 conversion outputs",
    );
    expect(confirmCalls).toEqual([]);
    await user.click(screen.getByRole("button", { name: "Confirm link" }));
    await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
    expect(confirmCalls).toEqual([
      { cardId: card.id, impactHash: "a".repeat(64) },
    ]);
  });

  it("blocks confirmation when preview reports collisions", async () => {
    const product = db.products[0]!;
    const { user, confirmCalls } = setup(product, db.cards[0]!, {
      collisionProductIds: [db.products[1]!.id],
    });
    await user.click(screen.getByRole("button", { name: "Pick card" }));
    expect(
      await screen.findByText(/Resolve 1 product collision/),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Confirm link" })).toBeDisabled();
    expect(confirmCalls).toEqual([]);
  });
});
