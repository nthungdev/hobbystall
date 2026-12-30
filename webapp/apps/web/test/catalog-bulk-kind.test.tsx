import { fireEvent, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse, http } from "msw";
import { describe, expect, it } from "vitest";
import CatalogPage from "@/features/catalog/catalog-page";
import { fail } from "@/mocks/handlers";
import { renderApp } from "./render";
import { db, server } from "./setup";

describe("Catalog bulk type change", () => {
  it("converts selected cards while preserving their identities and other fields", async () => {
    const user = userEvent.setup();
    const cards = db.products
      .filter((product) => product.kind === "card")
      .slice(0, 2);
    const before = cards.map((product) => ({ ...product }));
    renderApp(<CatalogPage />, { route: "/catalog" });

    for (const product of cards)
      await user.click(
        await screen.findByRole("checkbox", {
          name: `Select ${product.displayName}`,
        }),
      );
    await user.click(screen.getByRole("button", { name: "Change to Sealed" }));
    expect(
      screen.getByText("Change 2 products to Sealed?"),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Change to Sealed" }));

    await waitFor(() =>
      expect(
        cards.every(
          (product) =>
            db.products.find((item) => item.id === product.id)?.kind ===
            "sealed",
        ),
      ).toBe(true),
    );
    for (const product of before) {
      const updated = db.products.find((item) => item.id === product.id)!;
      expect(updated.name).toBe(product.name);
      expect(updated.cardNumber).toBe(product.cardNumber);
      expect(updated.pokewalletCardId).toBe(product.pokewalletCardId);
    }
    expect(
      screen.queryByRole("toolbar", { name: "Selected catalog products" }),
    ).not.toBeInTheDocument();
  });

  it("does not restore failed selections after navigating away and back during a bulk update", async () => {
    const user = userEvent.setup();
    const product = db.products[0]!;
    let release!: () => void;
    let started!: () => void;
    const pending = new Promise<void>((resolve) => {
      release = resolve;
    });
    const requested = new Promise<void>((resolve) => {
      started = resolve;
    });
    server.use(
      http.patch("*/api/products/:id", async () => {
        started();
        await pending;
        return fail(409, "CONFLICT", "Delayed failure");
      }),
    );
    renderApp(<CatalogPage />, { route: "/catalog" });
    await user.click(
      await screen.findByRole("checkbox", {
        name: `Select ${product.displayName}`,
      }),
    );
    await user.click(screen.getByRole("button", { name: "Change to Sealed" }));
    await user.click(screen.getByRole("button", { name: "Change to Sealed" }));
    await requested;
    await user.click(screen.getByRole("radio", { name: "Linked" }));
    await user.click(screen.getByRole("radio", { name: "All links" }));
    release();
    await screen.findByText("Changed 0 products; 1 failed.");
    expect(
      screen.queryByRole("toolbar", { name: "Selected catalog products" }),
    ).not.toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("identifies failed products and leaves them selected for retry", async () => {
    const user = userEvent.setup();
    const cards = db.products
      .filter((product) => product.kind === "card")
      .slice(0, 2);
    server.use(
      http.patch("*/api/products/:id", ({ params }) =>
        params.id === cards[1]!.id
          ? fail(409, "CONFLICT", "Temporary failure")
          : undefined,
      ),
    );
    renderApp(<CatalogPage />, { route: "/catalog" });

    for (const product of cards)
      await user.click(
        await screen.findByRole("checkbox", {
          name: `Select ${product.displayName}`,
        }),
      );
    await user.click(screen.getByRole("button", { name: "Change to Sealed" }));
    await user.click(screen.getByRole("button", { name: "Change to Sealed" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      cards[1]!.displayName,
    );
    expect(screen.getByRole("alert")).toHaveTextContent("Temporary failure");
    expect(db.products.find((item) => item.id === cards[0]!.id)?.kind).toBe(
      "sealed",
    );
    expect(db.products.find((item) => item.id === cards[1]!.id)?.kind).toBe(
      "card",
    );
    expect(
      screen.getByRole("toolbar", { name: "Selected catalog products" }),
    ).toHaveTextContent("1 selected");
  });
  it("changes only a selected sealed product back to Card", async () => {
    const user = userEvent.setup();
    const sealed = db.products.find((product) => product.kind === "sealed")!;
    const unchanged = db.products
      .filter((product) => product.id !== sealed.id)
      .map((product) => ({ ...product }));
    renderApp(<CatalogPage />, { route: "/catalog" });
    await user.click(
      await screen.findByRole("checkbox", {
        name: `Select ${sealed.displayName}`,
      }),
    );
    await user.click(screen.getByRole("button", { name: "Change to Card" }));
    await user.click(screen.getByRole("button", { name: "Change to Card" }));
    await waitFor(() =>
      expect(
        db.products.find((product) => product.id === sealed.id)?.kind,
      ).toBe("card"),
    );
    for (const product of unchanged)
      expect(db.products.find((item) => item.id === product.id)).toEqual(
        product,
      );
  });

  it("clears a subset selected through the page checkbox without writing", async () => {
    const user = userEvent.setup();
    const before = structuredClone(db.products);
    renderApp(<CatalogPage />, { route: "/catalog" });
    await user.click(
      await screen.findByRole("checkbox", {
        name: "Select all products on this page",
      }),
    );
    const product = db.products[0]!;
    await user.click(
      screen.getByRole("checkbox", { name: `Select ${product.displayName}` }),
    );
    expect(
      screen.getByRole("checkbox", {
        name: "Select all products on this page",
      }),
    ).toHaveAttribute("data-state", "indeterminate");
    expect(
      screen.getByRole("toolbar", { name: "Selected catalog products" }),
    ).toHaveTextContent(`${before.length - 1} selected`);
    await user.click(screen.getByRole("button", { name: "Clear" }));
    expect(
      screen.queryByRole("toolbar", { name: "Selected catalog products" }),
    ).not.toBeInTheDocument();
    expect(db.products).toEqual(before);
  });

  it("opens the row context menu and changes the exact selected subset", async () => {
    const user = userEvent.setup();
    const cards = db.products
      .filter((product) => product.kind === "card")
      .slice(0, 2);
    const untouched = structuredClone(
      db.products.filter(
        (product) => !cards.some((card) => card.id === product.id),
      ),
    );
    renderApp(<CatalogPage />, { route: "/catalog" });
    for (const card of cards)
      await user.click(
        await screen.findByRole("checkbox", {
          name: `Select ${card.displayName}`,
        }),
      );
    fireEvent.contextMenu(
      screen
        .getByRole("checkbox", { name: `Select ${cards[0]!.displayName}` })
        .closest("tr")!,
    );
    await user.click(
      await screen.findByRole("menuitem", {
        name: "Change 2 selected to Sealed",
      }),
    );
    await user.click(screen.getByRole("button", { name: "Change to Sealed" }));
    await waitFor(() =>
      expect(
        screen.queryByRole("toolbar", { name: "Selected catalog products" }),
      ).not.toBeInTheDocument(),
    );
    for (const card of cards)
      expect(db.products.find((product) => product.id === card.id)?.kind).toBe(
        "sealed",
      );
    for (const product of untouched)
      expect(db.products.find((item) => item.id === product.id)).toEqual(
        product,
      );
  });

  it("keeps other selections when a single unselected row changes", async () => {
    const user = userEvent.setup();
    const [selected, target] = db.products.filter(
      (product) => product.kind === "card",
    );
    renderApp(<CatalogPage />, { route: "/catalog" });
    await user.click(
      await screen.findByRole("checkbox", {
        name: `Select ${selected!.displayName}`,
      }),
    );
    await user.click(
      screen.getByRole("button", {
        name: `Actions for ${target!.displayName}`,
      }),
    );
    await user.click(
      screen.getByRole("menuitem", { name: "Change to Sealed" }),
    );
    await user.click(screen.getByRole("button", { name: "Change to Sealed" }));
    await waitFor(() =>
      expect(
        db.products.find((product) => product.id === target!.id)?.kind,
      ).toBe("sealed"),
    );
    expect(
      screen.getByRole("checkbox", { name: `Select ${selected!.displayName}` }),
    ).toBeChecked();
    expect(
      db.products.find((product) => product.id === selected!.id)?.kind,
    ).toBe("card");
  });

  it("reports duplicate variant conflicts and sends variant-only updates for the subset", async () => {
    const user = userEvent.setup();
    const cards = db.products
      .filter((product) => product.kind === "card")
      .slice(0, 2);
    const writes: { id: string; body: unknown }[] = [];
    server.use(
      http.patch("*/api/products/:id", async ({ params, request }) => {
        writes.push({
          id: String(params.id),
          body: await request.clone().json(),
        });
        return params.id === cards[1]!.id
          ? fail(
              409,
              "CONFLICT",
              "A product with that name and variant already exists.",
            )
          : undefined;
      }),
    );
    renderApp(<CatalogPage />, { route: "/catalog" });
    for (const card of cards)
      await user.click(
        await screen.findByRole("checkbox", {
          name: `Select ${card.displayName}`,
        }),
      );
    await user.click(screen.getByRole("button", { name: "Change Variant" }));
    await user.click(screen.getByRole("menuitem", { name: "Master Ball" }));
    await user.click(
      screen.getByRole("button", { name: "Change to Master Ball" }),
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      `${cards[1]!.displayName}: A product with that name and variant already exists.`,
    );
    expect(writes).toEqual(
      cards.map((card) => ({ id: card.id, body: { variant: "Master Ball" } })),
    );
    expect(
      screen.getByRole("checkbox", { name: `Select ${cards[1]!.displayName}` }),
    ).toBeChecked();
    expect(
      screen.getByRole("checkbox", {
        name: `Select ${db.products.find((product) => product.id === cards[0]!.id)!.displayName}`,
      }),
    ).not.toBeChecked();
  });

  it("sends the linked filter to the server and resets pagination", async () => {
    const user = userEvent.setup();
    const requests: URLSearchParams[] = [];
    server.use(
      http.get("*/api/products", ({ request }) => {
        const params = new URL(request.url).searchParams;
        requests.push(params);
        const rows = db.products.filter((product) =>
          params.get("pokewalletLink") === "linked"
            ? !!product.pokewalletCardId
            : params.get("pokewalletLink") === "unlinked"
              ? !product.pokewalletCardId
              : true,
        );
        return HttpResponse.json({
          data: rows,
          meta: { total: rows.length, page: 1, pageSize: 50 },
        });
      }),
    );
    renderApp(<CatalogPage />, { route: "/catalog?page=2" });
    await user.click(await screen.findByRole("radio", { name: "Linked" }));
    await waitFor(() =>
      expect(requests.at(-1)?.get("pokewalletLink")).toBe("linked"),
    );
    expect(requests.at(-1)?.get("page")).toBe("1");
    await waitFor(() =>
      expect(
        screen.getAllByRole("checkbox", { name: /^Select / }),
      ).toHaveLength(
        db.products.filter((product) => product.pokewalletCardId).length + 1,
      ),
    );
    expect(screen.getByTestId("location")).toHaveTextContent(
      "/catalog?pokewalletLink=linked",
    );
    await user.click(screen.getByRole("radio", { name: "Unlinked" }));
    await waitFor(() =>
      expect(requests.at(-1)?.get("pokewalletLink")).toBe("unlinked"),
    );
    await user.click(screen.getByRole("radio", { name: "All links" }));
    await waitFor(() =>
      expect(requests.at(-1)?.has("pokewalletLink")).toBe(false),
    );
  });
});
