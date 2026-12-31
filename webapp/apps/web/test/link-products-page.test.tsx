import {
  type Card,
  cardFixture,
  type Product,
  productFixture,
} from "@hobbystall/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse, http } from "msw";
import { lazy, Suspense } from "react";
import {
  createBrowserRouter,
  createMemoryRouter,
  RouterProvider,
  useLocation,
} from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import LinkProductsPage from "@/features/catalog/link-products-page";
import { startLinkSession } from "@/features/catalog/link-session";
import { db, server } from "./setup";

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

function seed() {
  const frog = legacy("Frogadier - 089/086", {
    cardNumber: "089/086",
    setName: "SV: White Flare",
  });
  const pack = legacy("151 Booster Pack", {
    kind: "sealed",
    setName: "SV: Scarlet & Violet 151",
  });
  const meowth = legacy("Meowth ex 062/088", { setName: "Pokemon Card 151" });
  const untouched = legacy("Not selected 001/100");
  db.products.push(frog, pack, meowth, untouched);
  db.cards.push(
    pwCard("pk-frog", "Frogadier - 089/086", {
      number: "089/086",
      setName: "SV: White Flare",
      rarity: "Illustration Rare",
    }),
    pwCard("pk-pack", "Scarlet & Violet 151 Booster Pack", {
      number: "",
      rarity: "",
      setName: "SV: Scarlet & Violet 151",
      productType: "sealed",
    }),
  );
  return { frog, pack, meowth, untouched };
}

function searches() {
  const queries: string[] = [];
  server.events.on("request:start", ({ request }) => {
    const url = new URL(request.url);
    if (url.pathname.endsWith("/pokewallet/search"))
      queries.push(url.searchParams.get("q") ?? "");
  });
  return queries;
}

function renderPage(
  router = createMemoryRouter(
    [
      { path: "/catalog/link", element: <LinkProductsPage /> },
      { path: "/catalog", element: <p>Catalog page</p> },
      { path: "/catalog/:id", element: <p>Product page</p> },
    ],
    { initialEntries: ["/catalog?q=frog", "/catalog/link"], initialIndex: 1 },
  ),
) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const view = render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  return { ...view, router, user: userEvent.setup() };
}

const rowNames = () =>
  screen
    .getAllByRole("listitem")
    .filter((item) => item.hasAttribute("data-product-id"))
    .map((item) => item.getAttribute("aria-label"));

describe("Link to PokeWallet page", () => {
  beforeEach(() => {
    sessionStorage.clear();
    server.events.removeAllListeners();
  });

  it("looks up only the selected products, once each, and keeps every row in place", async () => {
    const { frog, pack, meowth } = seed();
    const queries = searches();
    server.use(
      http.post("*/api/products/:id/pokewallet-link/confirm", ({ params }) =>
        params.id === meowth.id
          ? HttpResponse.json(
              {
                error: {
                  code: "CONFLICT",
                  message: "Product link impact changed.",
                },
                requestId: "t",
              },
              { status: 409 },
            )
          : undefined,
      ),
    );
    startLinkSession([frog, pack, meowth], { [frog.id]: 3 }, "/catalog?q=frog");
    const { user, unmount } = renderPage();

    const linkFrog = await screen.findByRole("button", {
      name: "Link Frogadier - 089/086 to Frogadier - 089/086",
    });
    await screen.findByRole("button", {
      name: "Link 151 Booster Pack to Scarlet & Violet 151 Booster Pack",
    });
    const order = rowNames();
    // Icon-only on mobile: the visible label is screen-reader text plus a tooltip, the heading stays in the accessibility tree.
    expect(
      screen.getByRole("heading", { name: "Link to PokeWallet" }),
    ).toHaveClass("max-md:sr-only");
    const search = screen.getByRole("button", {
      name: "Search for a different match for Frogadier - 089/086",
    });
    expect(search).toHaveAttribute("title", "Search for a different match");
    expect(within(search).getByText("Search")).toHaveClass("max-lg:sr-only");
    expect(order).toEqual([
      "Frogadier - 089/086",
      "151 Booster Pack",
      "Meowth ex 062/088",
    ]);
    expect(screen.getByText("Stock 3", { exact: false })).toBeInTheDocument();

    await user.click(linkFrog);
    expect(
      await screen.findByText(
        "Linked. Name, set, number and rarity saved from PokeWallet.",
      ),
    ).toBeInTheDocument();
    await user.click(
      screen.getByRole("button", { name: "Skip 151 Booster Pack" }),
    );
    expect(screen.getByText("Skipped for this session.")).toBeInTheDocument();
    await user.click(
      await screen.findByRole("button", {
        name: /^Link Meowth ex 062\/088 to /,
      }),
    );
    expect(
      await screen.findByText("Product link impact changed."),
    ).toBeInTheDocument();
    expect(
      within(
        screen.getByRole("listitem", { name: "Meowth ex 062/088" }),
      ).getByRole("button", { name: /^Link Meowth/ }),
    ).toHaveTextContent("Retry");
    expect(rowNames()).toEqual(order);

    await user.click(
      screen.getByRole("button", { name: "Undo for 151 Booster Pack" }),
    );
    expect(
      screen.getByRole("button", { name: "Skip 151 Booster Pack" }),
    ).toBeInTheDocument();
    expect(rowNames()).toEqual(order);

    // One search per selected product (a name-only retry for Meowth), none for the unselected product.
    expect(queries).toEqual(
      expect.arrayContaining([
        "Frogadier - 089/086",
        "151 Booster Pack",
        "Meowth ex 062/088",
      ]),
    );
    expect(queries.some((q) => q.startsWith("Not selected"))).toBe(false);
    const count = queries.length;

    unmount();
    renderPage();
    expect(
      await screen.findByText(
        "Linked. Name, set, number and rarity saved from PokeWallet.",
      ),
    ).toBeInTheDocument();
    expect(rowNames()).toEqual(order);
    expect(queries).toHaveLength(count);
  });

  it("links selected rows one at a time in list order while the next cards are fetched", async () => {
    const names = ["Alphamon", "Betamon", "Gammamon", "Deltamon"];
    const items = names.map((name, i) =>
      legacy(`${name} 00${i + 1}/100`, { cardNumber: `00${i + 1}/100` }),
    );
    db.products.push(...items);
    db.cards.push(
      ...items.map((item, i) =>
        pwCard("pk-" + names[i], item.name, { number: item.cardNumber! }),
      ),
    );
    const log: string[] = [];
    let previews = 0;
    let mostPreviews = 0;
    const nameOf = (id: unknown) =>
      items.find((item) => item.id === id)!.name.split(" ")[0];
    server.use(
      http.post("*/api/products/:id/pokewallet-link/preview", async () => {
        mostPreviews = Math.max(mostPreviews, ++previews);
        await new Promise((resolve) => setTimeout(resolve, 15));
        previews -= 1;
      }),
      http.post(
        "*/api/products/:id/pokewallet-link/confirm",
        async ({ params }) => {
          log.push("start " + nameOf(params.id));
          await new Promise((resolve) => setTimeout(resolve, 15));
          log.push("end " + nameOf(params.id));
        },
      ),
    );
    startLinkSession(items, {}, "/catalog");
    const { user } = renderPage();
    await user.click(
      await screen.findByRole("checkbox", { name: "Select confident (4)" }),
    );
    await user.click(
      screen.getByRole("checkbox", { name: "Select Betamon 002/100" }),
    );
    await user.click(screen.getByRole("button", { name: "Link selected (3)" }));
    await waitFor(() =>
      expect(screen.getAllByText(/^Linked\. Name/)).toHaveLength(3),
    );
    expect(log).toEqual(
      ["Alphamon", "Gammamon", "Deltamon"].flatMap((name) => [
        "start " + name,
        "end " + name,
      ]),
    );
    // Two cards ahead plus the row being linked.
    expect(mostPreviews).toBeGreaterThan(1);
    expect(mostPreviews).toBeLessThanOrEqual(3);
    expect(
      db.products.find((item) => item.id === items[1]!.id)!.pokewalletCardId,
    ).toBeNull();
  });

  it("leaves a more specific match out of Select confident until the user picks it", async () => {
    const generic = legacy("30th Celebration ex Box", { kind: "sealed" });
    const tin = legacy("151 Mini Tin [Weezing & Scyther]", { kind: "sealed" });
    db.products.push(generic, tin);
    const sealed = { number: "", rarity: "", productType: "sealed" } as const;
    db.cards.push(
      pwCard("pk-sylveon", "30th Celebration Sylveon ex Box", {
        ...sealed,
        setName: "30th Celebration",
      }),
      pwCard("pk-tin", tin.name, {
        ...sealed,
        setName: "SV: Scarlet & Violet 151",
      }),
    );
    startLinkSession([generic, tin], {}, "/catalog");
    const { user } = renderPage();
    const row = screen.getByRole("listitem", { name: generic.name });
    expect(await within(row).findByText("89% match")).toBeInTheDocument();
    expect(
      within(row).getByText(/your product name doesn’t say “sylveon”/),
    ).toBeInTheDocument();
    await screen.findByText("100% match");

    await user.click(
      screen.getByRole("checkbox", { name: "Select confident (1)" }),
    );
    expect(
      screen.getByRole("checkbox", { name: "Select " + tin.name }),
    ).toBeChecked();
    const box = screen.getByRole("checkbox", {
      name: "Select " + generic.name,
    });
    expect(box).not.toBeChecked();
    // The user can still choose it, one row at a time.
    await user.click(box);
    expect(
      screen.getByRole("button", { name: "Link selected (2)" }),
    ).toBeEnabled();

    await user.click(
      within(row).getByRole("button", { name: /^Search for a different/ }),
    );
    await user.click(
      within(screen.getByRole("dialog")).getByRole("button", {
        name: /30th Celebration Sylveon ex Box.*89% match/,
      }),
    );
    expect(await within(row).findByText("Picked")).toBeInTheDocument();
    expect(within(row).queryByText(/doesn’t say/)).not.toBeInTheDocument();
    expect(
      screen.getByRole("checkbox", { name: "Select confident (2)" }),
    ).toBeInTheDocument();
  });

  it("stops fetching ahead when PokeWallet fails and reports the error on every selected row", async () => {
    const items = Array.from({ length: 6 }, (_, i) =>
      legacy(`Failmon 00${i + 1}/100`, { cardNumber: `00${i + 1}/100` }),
    );
    db.products.push(...items);
    db.cards.push(
      ...items.map((item, i) =>
        pwCard("pk-fail-" + i, item.name, { number: item.cardNumber! }),
      ),
    );
    let previews = 0;
    server.use(
      http.post("*/api/products/:id/pokewallet-link/preview", () => {
        previews += 1;
        return HttpResponse.json(
          {
            error: {
              code: "POKEWALLET_UPSTREAM",
              message: "PokeWallet is down.",
            },
            requestId: "t",
          },
          { status: 502 },
        );
      }),
    );
    startLinkSession(items, {}, "/catalog");
    const { user } = renderPage();
    await user.click(
      await screen.findByRole("checkbox", { name: "Select confident (6)" }),
    );
    await user.click(screen.getByRole("button", { name: "Link selected (6)" }));
    await waitFor(() =>
      expect(screen.getAllByText("PokeWallet is down.")).toHaveLength(6),
    );
    // One request per row, as without fetching ahead.
    expect(previews).toBe(6);
  });

  it("marks rows changed elsewhere as unavailable in place, without looking them up", async () => {
    const { frog, pack, meowth } = seed();
    const queries = searches();
    startLinkSession([frog, pack, meowth], {}, "/catalog");
    // Linked in another tab, archived on the detail page, and deleted after the session started.
    db.products.find((item) => item.id === pack.id)!.pokewalletCardId =
      "pk-pack";
    db.products.find((item) => item.id === meowth.id)!.archivedAt =
      "2026-11-20T00:00:00.000Z";
    const { user } = renderPage();
    expect(
      await screen.findByText("Already linked to PokeWallet elsewhere."),
    ).toBeInTheDocument();
    expect(
      await screen.findByText("Archived since this list was made."),
    ).toBeInTheDocument();
    expect(rowNames()).toEqual([
      "Frogadier - 089/086",
      "151 Booster Pack",
      "Meowth ex 062/088",
    ]);
    const packRow = screen.getByRole("listitem", { name: "151 Booster Pack" });
    expect(
      within(packRow).queryByRole("button", { name: /^Link 151 Booster Pack/ }),
    ).not.toBeInTheDocument();
    expect(
      within(packRow).getByRole("link", { name: "Open 151 Booster Pack" }),
    ).toBeInTheDocument();
    expect(within(packRow).getByRole("checkbox")).toBeDisabled();
    await user.click(
      await screen.findByRole("button", { name: /^Link Frogadier/ }),
    );
    expect(await screen.findByText(/^Linked\./)).toBeInTheDocument();
    expect(queries).toEqual(["Frogadier - 089/086"]);
  });

  it("reports duplicates merged by the link with a pointer to undo", async () => {
    const { frog } = seed();
    db.products.push(
      legacy("Frogadier old", {
        pokewalletCardId: "pk-frog",
        source: "pokewallet",
      }),
    );
    startLinkSession([frog], {}, "/catalog");
    const { user } = renderPage();
    await user.click(
      await screen.findByRole("button", { name: /^Link Frogadier/ }),
    );
    expect(
      await screen.findByText(/Linked\. Merged 1 duplicate into it\./),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Undo from the product’s history" }),
    ).toHaveAttribute("href", "/catalog/" + frog.id);
  });

  it("marks a product as not on PokeWallet and undoes it", async () => {
    const { pack } = seed();
    const bodies: unknown[] = [];
    server.events.on("request:start", async ({ request }) => {
      if (request.url.includes("/exclusion"))
        bodies.push(await request.clone().json());
    });
    startLinkSession([pack], {}, "/catalog");
    const { user } = renderPage();
    await user.click(
      await screen.findByRole("button", {
        name: "Mark 151 Booster Pack as not on PokeWallet",
      }),
    );
    expect(
      await screen.findByText(/Marked as not on PokeWallet/),
    ).toBeInTheDocument();
    await user.click(
      screen.getByRole("button", { name: "Undo for 151 Booster Pack" }),
    );
    await screen.findByRole("button", {
      name: "Mark 151 Booster Pack as not on PokeWallet",
    });
    expect(bodies).toEqual([{ excluded: true }, { excluded: false }]);
  });

  it("asks before leaving while a link is saving, then goes back to the catalog it came from", async () => {
    const { frog } = seed();
    let release: () => void = () => {};
    server.use(
      http.post(
        "*/api/products/:id/pokewallet-link/confirm",
        () =>
          new Promise<undefined>((resolve) => {
            release = () => resolve(undefined);
          }),
      ),
    );
    startLinkSession([frog], {}, "/catalog?q=frog");
    const { user, router } = renderPage();
    await user.click(
      await screen.findByRole("button", { name: /^Link Frogadier/ }),
    );
    await screen.findAllByText("Linking…");
    await user.click(screen.getByRole("button", { name: "Back to catalog" }));
    expect(
      await screen.findByRole("alertdialog", {
        name: "A link is still saving",
      }),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Stay" }));
    expect(router.state.location.pathname).toBe("/catalog/link");
    release();
    expect(await screen.findByText(/^Linked\./)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Back to catalog" }));
    await waitFor(() =>
      expect(
        router.state.location.pathname + router.state.location.search,
      ).toBe("/catalog?q=frog"),
    );
  });

  it("points back to the catalog when nothing is selected", async () => {
    renderPage();
    expect(
      await screen.findByText("No products selected."),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Select products" }),
    ).toHaveAttribute("href", "/catalog?pokewalletLink=unlinked");
  });
});

describe("Leaving with the Back button while a link is saving", () => {
  let router: ReturnType<typeof createBrowserRouter>;
  let finishSaving: () => void;

  beforeEach(() => sessionStorage.clear());
  afterEach(() => {
    finishSaving();
    router.dispose();
    window.history.replaceState(null, "", "/");
  });

  // A memory router goes back at once. Only a browser router goes back later, as the Back button does.
  async function goBackWhileSaving(
    routes = [
      { path: "/catalog/link", element: <LinkProductsPage /> },
      { path: "*", element: <p>Catalog page</p> },
    ],
  ) {
    const { frog } = seed();
    const saving = new Promise<undefined>((resolve) => {
      finishSaving = () => resolve(undefined);
    });
    server.use(
      http.post("*/api/products/:id/pokewallet-link/confirm", () => saving),
    );
    startLinkSession([frog], {}, "/catalog?q=frog");
    window.history.replaceState(null, "", "/catalog?q=frog");
    router = createBrowserRouter(routes);
    await router.navigate("/catalog/link");
    const { user } = renderPage(router);
    await user.click(
      await screen.findByRole("button", { name: /^Link Frogadier/ }),
    );
    await screen.findAllByText("Linking…");
    window.history.back();
    await screen.findByRole("alertdialog", { name: "A link is still saving" });
    return user;
  }
  const dialogCloses = () =>
    waitFor(() =>
      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument(),
    );

  it("leaves after Leave anyway", async () => {
    const user = await goBackWhileSaving();
    await user.click(screen.getByRole("button", { name: "Leave anyway" }));
    expect(await screen.findByText("Catalog page")).toBeVisible();
    expect(window.location.pathname + window.location.search).toBe(
      "/catalog?q=frog",
    );
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  it("stays after Stay, and asks again the next time", async () => {
    const user = await goBackWhileSaving();
    await user.click(screen.getByRole("button", { name: "Stay" }));
    await dialogCloses();
    expect(window.location.pathname).toBe("/catalog/link");
    window.history.back();
    await user.click(
      await screen.findByRole("button", { name: "Leave anyway" }),
    );
    expect(await screen.findByText("Catalog page")).toBeVisible();
  });

  it("still asks after a double click on Leave anyway when the page stays open, as under a drawer", async () => {
    const user = await goBackWhileSaving([
      { path: "*", element: <LinkProductsPage /> },
    ]);
    const leave = screen.getByRole("button", { name: "Leave anyway" });
    act(() => {
      leave.click();
      leave.click();
    });
    await waitFor(() => expect(window.location.pathname).toBe("/catalog"));
    await dialogCloses();
    act(() => void router.navigate("/inventory"));
    await user.click(await screen.findByRole("button", { name: "Stay" }));
    await dialogCloses();
    expect(window.location.pathname).toBe("/catalog");
  });

  it("goes back without a second question while a drawer over the page loads, and asks the next time", async () => {
    let drawerLoaded = () => {};
    const Drawer = lazy(
      () =>
        new Promise<{ default: () => JSX.Element }>((resolve) => {
          drawerLoaded = () => resolve({ default: () => <p>Drawer</p> });
        }),
    );
    function PageWithDrawer() {
      const { pathname } = useLocation();
      return (
        <>
          <LinkProductsPage />
          <Suspense fallback={null}>
            {pathname === "/transactions/new" ? <Drawer /> : null}
          </Suspense>
        </>
      );
    }
    const user = await goBackWhileSaving([
      { path: "*", element: <PageWithDrawer /> },
    ]);
    await user.click(screen.getByRole("button", { name: "Stay" }));
    await dialogCloses();
    act(() => void router.navigate("/transactions/new"));
    await user.click(
      await screen.findByRole("button", { name: "Leave anyway" }),
    );
    expect(window.location.pathname).toBe("/transactions/new");

    // React keeps the old page and its dialog on screen until the drawer is there.
    window.history.back();
    await waitFor(() =>
      expect(router.state.location.pathname).toBe("/catalog/link"),
    );
    await dialogCloses();
    await act(async () => drawerLoaded());
    expect(screen.queryByText("Drawer")).not.toBeInTheDocument();
    act(() => void router.navigate("/inventory"));
    await user.click(await screen.findByRole("button", { name: "Stay" }));
    await dialogCloses();
    expect(window.location.pathname).toBe("/catalog/link");
  });
});
