import { type Card, cardFixture } from "@hobbystall/shared";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse, http } from "msw";
import { describe, expect, it, vi } from "vitest";
import { TradeForm } from "@/features/transactions/trade-form";
import { renderApp } from "./render";
import { server } from "./setup";

const price = (variant: string, market: number | null) => ({
  variant,
  market,
  low: null,
  mid: null,
  high: null,
  directLow: null,
  updatedAt: "2026-11-01T00:00:00Z",
});

const priced: Card = {
  ...cardFixture,
  id: "pk-alpha",
  name: "Alpha ex",
  number: "7/165",
  setName: "Test Set",
  variants: ["Normal", "Reverse Holofoil"],
  tcgplayer: {
    url: "https://www.tcgplayer.com/product/7",
    prices: [price("Normal", 1), price("Reverse Holofoil", 3)],
  },
};
const unpriced: Card = {
  ...priced,
  id: "pk-beta",
  name: "Beta ex",
  number: "8/165",
  tcgplayer: null,
};
const beta: Card = {
  ...unpriced,
  tcgplayer: {
    url: "https://www.tcgplayer.com/product/8",
    prices: [price("Normal", 2), price("Reverse Holofoil", 4)],
  },
};
const duplicatedNumber: Card = {
  ...priced,
  id: "pk-lucario",
  name: "Mega Lucario ex - 033",
  number: "33",
};

function useCards(detailGate?: Promise<void>) {
  server.use(
    http.get("*/api/pokewallet/search", () =>
      HttpResponse.json({
        data: {
          cards: [priced, unpriced, duplicatedNumber],
          page: 1,
          total: 3,
          totalPages: 1,
          hasMore: false,
        },
        meta: { quota: { hour: 50, day: 500 } },
      }),
    ),
    http.get("*/api/pokewallet/cards/:id", async () => {
      await detailGate;
      return HttpResponse.json({
        data: beta,
        meta: { quota: { hour: 49, day: 499 } },
      });
    }),
  );
}

async function search(user: ReturnType<typeof userEvent.setup>) {
  await user.type(screen.getByLabelText("Find product"), "test card{Enter}");
  return screen.findByRole("list", { name: "Search results" });
}

describe("TradeForm market price rules", () => {
  it("leaves Market price empty after a PokeWallet pick or variant change and preserves manual entry", async () => {
    useCards();
    const user = userEvent.setup();
    renderApp(<TradeForm onSaved={vi.fn()} />);
    const results = await search(user);
    await user.click(within(results).getByRole("button", { name: /Alpha ex/ }));

    const variant = screen.getByLabelText("Variant");
    const market = screen.getByLabelText("Market price");
    expect(screen.getByLabelText(/Product name/)).toHaveValue(
      "Alpha ex 007/165",
    );
    expect(variant).toHaveValue("Normal");
    expect(market).toHaveValue("");
    expect(
      screen.getByRole("link", { name: "View on TCGplayer ↗" }),
    ).toHaveAttribute("rel", "noopener noreferrer");

    await user.selectOptions(variant, "Reverse Holo");
    expect(market).toHaveValue("");
    await user.selectOptions(variant, "Holofoil");
    expect(market).toHaveValue("");

    await user.type(market, "5");
    await user.selectOptions(variant, "Normal");
    expect(market).toHaveValue("5");
  });

  it("keeps the variant and manual market price when a late API price arrives", async () => {
    let release!: () => void;
    useCards(
      new Promise<void>((resolve) => {
        release = resolve;
      }),
    );
    const user = userEvent.setup();
    renderApp(<TradeForm onSaved={vi.fn()} />);
    const results = await search(user);
    await user.click(within(results).getByRole("button", { name: /Beta ex/ }));

    expect(await screen.findByText("Loading price…")).toBeInTheDocument();
    const variant = screen.getByLabelText("Variant");
    const market = screen.getByLabelText("Market price");
    expect(market).toHaveValue("");

    await user.selectOptions(variant, "Reverse Holo");
    await user.type(market, "5");
    release();
    await waitFor(() =>
      expect(screen.queryByText("Loading price…")).not.toBeInTheDocument(),
    );
    expect(variant).toHaveValue("Reverse Holo");
    expect(market).toHaveValue("5");
  });

  it("leaves Market price empty when an API price arrives after selection", async () => {
    let release!: () => void;
    useCards(
      new Promise<void>((resolve) => {
        release = resolve;
      }),
    );
    const user = userEvent.setup();
    renderApp(<TradeForm onSaved={vi.fn()} />);
    const results = await search(user);
    await user.click(within(results).getByRole("button", { name: /Beta ex/ }));

    const market = screen.getByLabelText("Market price");
    release();
    await waitFor(() =>
      expect(screen.queryByText("Loading price…")).not.toBeInTheDocument(),
    );
    expect(market).toHaveValue("");
  });

  it("editing Product name drops the preview but keeps Set, Variant and Market price", async () => {
    useCards();
    const user = userEvent.setup();
    renderApp(<TradeForm onSaved={vi.fn()} />);
    const results = await search(user);
    await user.click(within(results).getByRole("button", { name: /Alpha ex/ }));
    await user.selectOptions(screen.getByLabelText("Variant"), "Reverse Holo");
    await user.type(screen.getByLabelText("Market price"), "5");

    await user.type(screen.getByLabelText(/Product name/), " NM");
    expect(
      screen.queryByRole("link", { name: "View on TCGplayer ↗" }),
    ).not.toBeInTheDocument();
    expect(screen.getByLabelText("Variant")).toHaveValue("Reverse Holo");
    expect(screen.getByLabelText("Market price")).toHaveValue("5");
    expect(screen.getByRole("combobox", { name: /Set/ })).toHaveTextContent(
      "Test Set",
    );
  });

  it("shows a PokeWallet card number once in the Sell form", async () => {
    useCards();
    const user = userEvent.setup();
    renderApp(<TradeForm initial={{ type: "sell" }} onSaved={vi.fn()} />);
    const results = await search(user);
    await user.click(
      within(results).getByRole("button", { name: /Mega Lucario ex/ }),
    );

    expect(screen.getByLabelText(/Product name/)).toHaveValue(
      "Mega Lucario ex - 033",
    );
    expect(screen.getByLabelText("Market price")).toHaveValue("");
  });

  it("says so when a new location cannot be added", async () => {
    const user = userEvent.setup();
    server.use(http.post("*/api/counterparties", () => HttpResponse.error()));
    renderApp(<TradeForm onSaved={vi.fn()} />);
    await user.click(screen.getByRole("combobox", { name: /Where/ }));
    await user.keyboard("New Card Shop");
    await user.click(await screen.findByRole("option", { name: /Add/ }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Could not reach the server. Check your connection and try again.",
    );
  });

  it("flags missing required fields and focuses the first one", async () => {
    const user = userEvent.setup();
    renderApp(<TradeForm onSaved={vi.fn()} />);
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Please fill in all required fields!",
    );
    expect(screen.getAllByText("Required.").length).toBeGreaterThanOrEqual(3);
    expect(screen.getByRole("combobox", { name: /Set/ })).toHaveFocus();
  });
});
