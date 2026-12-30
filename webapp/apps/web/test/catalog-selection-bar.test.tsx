import {
  type Card,
  cardFixture,
  type Product,
  productFixture,
} from "@hobbystall/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { beforeEach, describe, expect, it } from "vitest";
import { AuthProvider } from "@/components/auth/auth-provider";
import { TooltipProvider } from "@/components/ui/tooltip";
import CatalogPage from "@/features/catalog/catalog-page";
import LinkProductsPage from "@/features/catalog/link-products-page";
import {
  MAX_LINK_SELECTION,
  readLinkSession,
  saveCatalogSelection,
  summarizeLinkSelection,
} from "@/features/catalog/link-session";
import { renderApp } from "./render";
import { db } from "./setup";

const legacy = (name: string, patch: Partial<Product> = {}): Product => ({
  ...productFixture,
  id: crypto.randomUUID(),
  name,
  displayName: name,
  variant: "Normal",
  kind: "card",
  pokewalletCardId: null,
  source: "manual",
  setName: null,
  cardNumber: null,
  rarity: null,
  archivedAt: null,
  mergedIntoId: null,
  needsAttention: false,
  ...patch,
});
const pwCard = (id: string, name: string, patch: Partial<Card> = {}): Card => ({
  ...cardFixture,
  id,
  name,
  variants: ["Normal"],
  tcgplayer: {
    url: "",
    prices: [
      {
        variant: "Normal",
        market: 2.5,
        low: 1,
        mid: 2,
        high: 3,
        directLow: null,
        updatedAt: "2026-11-01T00:00:00Z",
      },
    ],
  },
  ...patch,
});

const bar = () =>
  screen.queryByRole("toolbar", { name: "Selected catalog products" });
const liveRegion = () => document.querySelector('[aria-live="polite"]');
const linked = () =>
  db.products.filter(
    (product) => product.pokewalletCardId && !product.archivedAt,
  );
const unlinked = () =>
  db.products.filter(
    (product) =>
      !(product.pokewalletCardId || product.archivedAt || product.mergedIntoId),
  );

describe("summarizeLinkSelection", () => {
  const free = (n: number) =>
    Array.from({ length: n }, (_, index) => legacy(`Free ${index}`));
  it("says how many of the selection can be linked and why", () => {
    expect(summarizeLinkSelection(free(3)).label).toBe("Link to PokeWallet");
    const mixed = [
      ...free(8),
      ...Array.from({ length: 4 }, (_, index) =>
        legacy(`Linked ${index}`, { pokewalletCardId: `pk-${index}` }),
      ),
    ];
    expect(summarizeLinkSelection(mixed).label).toBe(
      "Link 8 of 12 (4 already linked)",
    );
    expect(
      summarizeLinkSelection([
        ...free(1),
        legacy("Old", { archivedAt: "2026-01-01T00:00:00Z" }),
      ]).label,
    ).toBe("Link 1 of 2 (1 archived)");
  });
  it("caps the session and says so", () => {
    const summary = summarizeLinkSelection(free(63));
    expect(summary.label).toBe(
      `Link ${MAX_LINK_SELECTION} of 63 (limit ${MAX_LINK_SELECTION})`,
    );
    expect(summary.capped).toBe(true);
    expect(summary.toLink).toHaveLength(MAX_LINK_SELECTION);
    expect(summary.toLink[0]!.name).toBe("Free 0");
  });
  it("disables linking when nothing selected can be linked", () => {
    const summary = summarizeLinkSelection([
      legacy("Linked", { pokewalletCardId: "pk-1" }),
    ]);
    expect(summary.toLink).toHaveLength(0);
    expect(summary.disabledReason).toBe(
      "None of the selection can be linked (1 already linked).",
    );
  });
});

describe("Catalog selection bar", () => {
  beforeEach(() => {
    sessionStorage.clear();
    localStorage.clear();
  });

  it("has no link mode: appears with a selection, announces the count and disappears on Clear", async () => {
    const user = userEvent.setup();
    const product = unlinked()[0]!;
    renderApp(<CatalogPage />, { route: "/catalog" });
    expect(
      await screen.findByText("Select products to link them to PokeWallet."),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Link to PokeWallet" }),
    ).not.toBeInTheDocument();
    expect(bar()).not.toBeInTheDocument();

    await user.click(
      screen.getByRole("checkbox", { name: `Select ${product.displayName}` }),
    );
    expect(bar()).toHaveTextContent("1 selected");
    expect(liveRegion()).toHaveTextContent("1 selected");
    expect(
      screen.getByRole("button", { name: "Link to PokeWallet" }),
    ).toBeEnabled();
    expect(
      screen.getByRole("button", { name: "Change to Sealed" }),
    ).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Clear" }));
    expect(bar()).not.toBeInTheDocument();
    expect(liveRegion()).toHaveTextContent("");
    expect(
      screen.getByRole("checkbox", {
        name: "Select all products on this page",
      }),
    ).toHaveFocus();
  });

  it("lets linked products be selected and counts only linkable ones for Link", async () => {
    const user = userEvent.setup();
    const all = db.products.filter((product) => !product.archivedAt);
    renderApp(<CatalogPage />, { route: "/catalog" });
    expect(
      await screen.findByRole("checkbox", {
        name: `Select ${linked()[0]!.displayName}`,
      }),
    ).toBeEnabled();
    await user.click(
      screen.getByRole("checkbox", {
        name: "Select all products on this page",
      }),
    );
    const label = `Link ${unlinked().length} of ${all.length} (${linked().length} already linked)`;
    await user.click(screen.getByRole("button", { name: label }));

    await waitFor(() =>
      expect(screen.getByTestId("location")).toHaveTextContent("/catalog/link"),
    );
    const shown = [...unlinked()]
      .sort((a, b) => a.displayName.localeCompare(b.displayName))
      .map((product) => product.id);
    expect(readLinkSession()!.products.map((product) => product.id)).toEqual(
      shown,
    );
    expect(readLinkSession()!.returnTo).toBe("/catalog");
  });

  it("disables Link with the reason when nothing selected can be linked", async () => {
    const user = userEvent.setup();
    renderApp(<CatalogPage />, { route: "/catalog" });
    await user.click(
      await screen.findByRole("checkbox", {
        name: `Select ${linked()[0]!.displayName}`,
      }),
    );
    const button = screen.getByRole("button", { name: "Link to PokeWallet" });
    expect(button).toBeDisabled();
    expect(button).toHaveAccessibleDescription(
      "None of the selection can be linked (1 already linked).",
    );
  });

  it("selects the unlinked rows on this page from the shortcut", async () => {
    const user = userEvent.setup();
    renderApp(<CatalogPage />, { route: "/catalog" });
    await user.click(
      await screen.findByRole("button", {
        name: "Select unlinked on this page",
      }),
    );
    expect(bar()).toHaveTextContent(`${unlinked().length} selected`);
    for (const product of unlinked())
      expect(
        screen.getByRole("checkbox", { name: `Select ${product.displayName}` }),
      ).toBeChecked();
    expect(
      screen.getByRole("checkbox", {
        name: `Select ${linked()[0]!.displayName}`,
      }),
    ).not.toBeChecked();
    expect(
      screen.getByRole("button", { name: "Link to PokeWallet" }),
    ).toBeEnabled();
  });

  it("remembers a dismissed hint", async () => {
    const user = userEvent.setup();
    const { unmount } = renderApp(<CatalogPage />, { route: "/catalog" });
    await user.click(
      await screen.findByRole("button", { name: "Dismiss hint" }),
    );
    expect(
      screen.queryByText("Select products to link them to PokeWallet."),
    ).not.toBeInTheDocument();
    unmount();
    renderApp(<CatalogPage />, { route: "/catalog" });
    expect(
      await screen.findByRole("button", {
        name: "Select unlinked on this page",
      }),
    ).toBeInTheDocument();
    expect(
      screen.queryByText("Select products to link them to PokeWallet."),
    ).not.toBeInTheDocument();
  });

  it("shows only the bulk edit actions to editors", async () => {
    const user = userEvent.setup();
    db.role = "editor";
    renderApp(<CatalogPage />, { route: "/catalog" });
    await user.click(
      await screen.findByRole("checkbox", {
        name: `Select ${unlinked()[0]!.displayName}`,
      }),
    );
    expect(bar()).toHaveTextContent("1 selected");
    expect(
      screen.getByRole("button", { name: "Change to Sealed" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /^Link/ }),
    ).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Clear" }));
    expect(
      screen.queryByRole("button", { name: "Select unlinked on this page" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByText("Select products to link them to PokeWallet."),
    ).not.toBeInTheDocument();
  });

  it("drops a legacy ?mode=link from the URL", async () => {
    renderApp(<CatalogPage />, { route: "/catalog?mode=link&q=a" });
    await waitFor(() =>
      expect(screen.getByTestId("location")).toHaveTextContent(
        /^\/catalog\?q=a$/,
      ),
    );
  });

  it("asks before a selection above 20 lookups", async () => {
    const user = userEvent.setup();
    for (let index = 0; index < 22; index++)
      db.products.push(legacy(`Legacy ${index}`));
    renderApp(<CatalogPage />, { route: "/catalog?pokewalletLink=unlinked" });
    await user.click(
      await screen.findByRole("checkbox", {
        name: "Select all products on this page",
      }),
    );
    const count = unlinked().length;
    await user.click(
      screen.getByRole("button", { name: "Link to PokeWallet" }),
    );
    const dialog = await screen.findByRole("alertdialog", {
      name: `Link ${count} products?`,
    });
    expect(dialog).toHaveTextContent(
      `This will look up ${count} products on PokeWallet`,
    );
    expect(screen.getByTestId("location")).not.toHaveTextContent(
      "/catalog/link",
    );
    await user.click(
      screen.getByRole("button", { name: `Look up ${count} products` }),
    );
    await waitFor(() =>
      expect(screen.getByTestId("location")).toHaveTextContent("/catalog/link"),
    );
  });

  it("restores the selection onto a cached list on a back navigation, whatever the effect order", async () => {
    const [first, second] = unlinked();
    const queryClient = new QueryClient({
      defaultOptions: {
        queries: { retry: false, staleTime: Infinity },
        mutations: { retry: false },
      },
    });
    const router = createMemoryRouter(
      [
        { path: "/catalog", element: <CatalogPage /> },
        { path: "/elsewhere", element: <p>Elsewhere</p> },
      ],
      { initialEntries: ["/catalog"] },
    );
    render(
      <QueryClientProvider client={queryClient}>
        <AuthProvider>
          <TooltipProvider>
            <RouterProvider router={router} />
          </TooltipProvider>
        </AuthProvider>
      </QueryClientProvider>,
    );
    await screen.findByRole("checkbox", {
      name: `Select ${first!.displayName}`,
    });
    const key = router.state.location.key;
    await act(() => router.navigate("/elsewhere"));
    saveCatalogSelection({
      key,
      search: "",
      sessionId: "none",
      ids: [first!.id, second!.id],
    });
    await act(() => router.navigate(-1));
    // Cached list: the page mounts with data, so the restore runs in its first commit.
    expect(
      screen.getByRole("checkbox", { name: `Select ${first!.displayName}` }),
    ).toBeChecked();
    expect(
      screen.getByRole("checkbox", { name: `Select ${second!.displayName}` }),
    ).toBeChecked();
    expect(bar()).toHaveTextContent("2 selected");
  });

  it("does not restore on a fresh visit to the same catalog URL", async () => {
    const product = unlinked()[0]!;
    saveCatalogSelection({
      key: "an-earlier-entry",
      search: "",
      sessionId: "none",
      ids: [product.id],
    });
    renderApp(<CatalogPage />, { route: "/catalog" });
    expect(
      await screen.findByRole("checkbox", {
        name: `Select ${product.displayName}`,
      }),
    ).not.toBeChecked();
    expect(bar()).not.toBeInTheDocument();
  });

  it("keeps the selection on Back, minus the products linked on the linking page", async () => {
    const frog = legacy("Frogadier - 089/086", {
      cardNumber: "089/086",
      setName: "SV: White Flare",
    });
    const pack = legacy("151 Booster Pack", {
      kind: "sealed",
      setName: "SV: Scarlet & Violet 151",
    });
    db.products.push(frog, pack);
    db.cards.push(
      pwCard("pk-frog", "Frogadier - 089/086", {
        number: "089/086",
        setName: "SV: White Flare",
        rarity: "Illustration Rare",
      }),
    );
    const already = linked()[0]!;
    const queryClient = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
        mutations: { retry: false },
      },
    });
    const router = createMemoryRouter(
      [
        { path: "/catalog", element: <CatalogPage /> },
        { path: "/catalog/link", element: <LinkProductsPage /> },
      ],
      { initialEntries: ["/catalog"] },
    );
    render(
      <QueryClientProvider client={queryClient}>
        <AuthProvider>
          <TooltipProvider>
            <RouterProvider router={router} />
          </TooltipProvider>
        </AuthProvider>
      </QueryClientProvider>,
    );
    const user = userEvent.setup();
    for (const product of [frog, pack, already])
      await user.click(
        await screen.findByRole("checkbox", {
          name: `Select ${product.displayName}`,
        }),
      );
    await user.click(
      screen.getByRole("button", { name: "Link 2 of 3 (1 already linked)" }),
    );

    await user.click(
      await screen.findByRole("button", {
        name: "Link Frogadier - 089/086 to Frogadier - 089/086",
      }),
    );
    await waitFor(() =>
      expect(readLinkSession()?.status[frog.id]?.state).toBe("linked"),
    );
    await user.click(screen.getByRole("button", { name: "Back to catalog" }));

    await waitFor(() =>
      expect(
        screen.getByRole("checkbox", { name: `Select ${pack.displayName}` }),
      ).toBeChecked(),
    );
    expect(
      screen.getByRole("checkbox", { name: `Select ${already.displayName}` }),
    ).toBeChecked();
    expect(
      screen.getByRole("checkbox", { name: `Select ${frog.displayName}` }),
    ).not.toBeChecked();
    expect(bar()).toHaveTextContent("2 selected");
    expect(router.state.location.search).toBe("");
  });
});
