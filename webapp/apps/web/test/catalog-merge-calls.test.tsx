import { type Product, productFixture } from "@hobbystall/shared";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import CatalogPage from "@/features/catalog/catalog-page";
import { renderApp } from "./render";
import { db, server } from "./setup";

/** The dialog's requests that the API may answer by calling PokéWallet. The quota badge only reads the database. */
let requests: string[] = [];
const record = ({ request }: { request: Request }) => {
  const { pathname } = new URL(request.url);
  if (pathname.endsWith("/pokewallet/quota")) return;
  if (/\/pokewallet\/|\/merge-group/.test(pathname))
    requests.push(pathname.replace(/^\/api\//, ""));
};
afterEach(() => {
  server.events.removeListener("request:start", record);
  requests = [];
});

const NAME = "Meowth";
const product = (patch: Partial<Product>): Product => ({
  ...productFixture,
  id: crypto.randomUUID(),
  name: NAME,
  archivedAt: null,
  mergedIntoId: null,
  pokewalletCardId: null,
  ...patch,
});

describe("requests of the merge dialog", () => {
  it("asks for nothing on open, re-render or reopen, and repeats nothing after Back", async () => {
    db.products.length = 0;
    db.products.push(
      product({ variant: "Normal", displayName: NAME }),
      product({ variant: "Holofoil", displayName: `${NAME} (Holofoil)` }),
    );
    server.events.on("request:start", record);
    const user = userEvent.setup();
    renderApp(<CatalogPage />, { route: "/catalog" });
    await user.click(
      await screen.findByRole("checkbox", { name: `Select ${NAME}` }),
    );
    await user.click(
      screen.getByRole("checkbox", { name: `Select ${NAME} (Holofoil)` }),
    );
    const open = async () => {
      await user.click(
        within(
          screen.getByRole("toolbar", { name: "Selected catalog products" }),
        ).getByRole("button", { name: "Merge into one" }),
      );
      return screen.findByRole("dialog", { name: "Merge products into one" });
    };
    const search = async (dialog: HTMLElement) => {
      await user.type(
        within(dialog).getByRole("searchbox", { name: "Find product" }),
        `${db.cards[0]!.name}{Enter}`,
      );
      const results = await within(dialog).findByRole("list", {
        name: "Search results",
      });
      await user.click(within(results).getAllByRole("button")[0]!);
    };

    const first = await open();
    expect(requests).toEqual([]);
    await search(first);
    await user.selectOptions(
      within(first).getByRole("combobox", { name: /Final variant/ }),
      "Holofoil",
    );
    const review = async () => {
      await user.click(
        within(first).getByRole("button", { name: "Review merge" }),
      );
      return within(first).findByRole("region", { name: "Review merge" });
    };
    const shown = await review();
    await user.click(within(shown).getByRole("button", { name: "Back" }));
    await review();
    expect(requests).toEqual([
      "pokewallet/search",
      "products/merge-group/preview",
      "products/merge-group/preview",
    ]);

    requests = [];
    await user.keyboard("{Escape}");
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );
    const second = await open();
    expect(requests).toEqual([]);
    await search(second);
    // The browser still holds the same search.
    expect(requests).toEqual([]);
  });
});
