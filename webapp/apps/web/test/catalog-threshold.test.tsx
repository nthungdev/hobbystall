import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse, http } from "msw";
import { expect, it } from "vitest";
import CatalogPage from "@/features/catalog/catalog-page";
import { renderApp } from "./render";
import { db, server } from "./setup";

async function open() {
  const product = { ...db.products[0]!, lowStockThreshold: 1 };
  db.products = [product];
  const { queryClient } = renderApp(<CatalogPage />, { route: "/catalog" });
  const input = await screen.findByLabelText(
    `Low stock threshold for ${product.displayName}`,
  );
  /** The list answers with a threshold saved elsewhere. */
  const refresh = async (lowStockThreshold: number) => {
    db.products = [{ ...product, lowStockThreshold }];
    await queryClient.invalidateQueries({ queryKey: ["products"] });
  };
  return { input, refresh };
}

it("keeps a threshold being typed when the list refreshes, then saves it", async () => {
  const user = userEvent.setup();
  const { input, refresh } = await open();
  await user.clear(input);
  await user.type(input, "12");
  await refresh(5);
  expect(input).toHaveValue("12");
  await user.keyboard("{Enter}");
  await waitFor(() => expect(db.products[0]?.lowStockThreshold).toBe(12));
  expect(input).toHaveValue("12");
});

it("shows the saved threshold after a refresh, Escape and a failed save", async () => {
  const user = userEvent.setup();
  const { input, refresh } = await open();
  await refresh(5);
  await waitFor(() => expect(input).toHaveValue("5"));
  await user.clear(input);
  await user.type(input, "7{Escape}");
  expect(input).toHaveValue("5");
  server.use(http.patch("*/api/products/:id", () => HttpResponse.error()));
  await user.clear(input);
  await user.type(input, "8{Enter}");
  await waitFor(() => expect(input).toHaveValue("5"));
});
