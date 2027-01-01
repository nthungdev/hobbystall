import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import PricesPage from "@/features/prices/prices-page";
import { renderApp } from "./render";
import { db, server } from "./setup";

const observers: { target: Element; show: () => void }[] = [];

/** jsdom has no layout, so the test says which rows came near the screen. */
class ObserverStub {
  constructor(private callback: IntersectionObserverCallback) {}
  observe(target: Element) {
    observers.push({
      target,
      show: () =>
        this.callback(
          [{ isIntersecting: true, target } as IntersectionObserverEntry],
          this as unknown as IntersectionObserver,
        ),
    });
  }
  unobserve() {}
  disconnect() {}
}

let requested: string[] = [];
const record = ({ request }: { request: Request }) =>
  requested.push(new URL(request.url).pathname);

beforeEach(() => {
  observers.length = 0;
  requested = [];
  vi.stubGlobal("IntersectionObserver", ObserverStub);
  server.events.on("request:start", record);
});
afterEach(() => {
  server.events.removeListener("request:start", record);
  vi.unstubAllGlobals();
});

const rows = () => [
  ...document.querySelectorAll<HTMLButtonElement>("[data-card-row]"),
];
const pictures = () => [
  ...document.querySelectorAll<HTMLImageElement>("[data-card-row] img"),
];
const showRows = (list: Element[] = rows()) =>
  act(() => {
    for (const observer of observers)
      if (list.some((row) => row.contains(observer.target))) observer.show();
  });

/** The results, once the page also knows the thumbnails setting. */
async function search() {
  renderApp(<PricesPage />, { route: "/prices?q=everything" });
  await screen.findByText(/Showing \d+ of \d+ loaded/);
  await waitFor(() => expect(requested).toContain("/api/thumbnails"));
  await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
}

describe("price checker thumbnails, setting off", () => {
  it("shows no picture until a card is opened", async () => {
    const user = userEvent.setup();
    await search();
    await showRows();
    expect(rows().length).toBeGreaterThan(1);
    expect(pictures()).toHaveLength(0);
    expect(document.body.innerHTML).not.toContain("tcgplayer-cdn");

    await user.click(rows()[0]!);
    await waitFor(() => expect(pictures()).toHaveLength(1));
    expect(pictures()[0]!.getAttribute("src")).toMatch(
      /\/api\/pokewallet\/images\//,
    );
    expect(document.body.innerHTML).not.toContain("tcgplayer-cdn");
  });
});

describe("price checker thumbnails, setting on", () => {
  beforeEach(() => {
    db.tcgplayerThumbnails = true;
    // Some mock results have no TCGplayer link; these tests give every card one.
    db.cards.forEach((card, i) => {
      card.tcgplayer = {
        url: "https://www.tcgplayer.com/product/" + (500 + i),
        prices: card.tcgplayer?.prices ?? [],
      };
    });
  });

  it("asks TCGplayer only for rows near the screen, once each", async () => {
    await search();
    const all = rows();
    expect(all.length).toBeGreaterThan(2);
    expect(pictures()).toHaveLength(0);

    await showRows(all.slice(0, 2));
    expect(pictures()).toHaveLength(2);
    for (const picture of pictures()) {
      expect(picture.getAttribute("src")).toMatch(
        /^https:\/\/tcgplayer-cdn\.tcgplayer\.com\/product\/\d+_in_200x200\.jpg$/,
      );
      expect(picture.getAttribute("referrerpolicy")).toBe("no-referrer");
      expect(picture.getAttribute("width")).toBe("40");
      expect(picture.getAttribute("height")).toBe("56");
    }

    const first = pictures()[0]!;
    await showRows();
    await showRows();
    expect(pictures()).toHaveLength(all.length);
    // The same element stays, so the browser is not asked again.
    expect(pictures()[0]).toBe(first);
    expect(requested.filter((path) => path.includes("/images/"))).toEqual([]);
  });

  it("keeps the TCGplayer picture in the row of an opened card", async () => {
    const user = userEvent.setup();
    await search();
    await showRows();
    const before = pictures().map((p) => p.src);
    await user.click(rows()[0]!);
    expect(await screen.findByRole("link", { name: /TCGplayer/ })).toBeTruthy();
    expect(pictures().map((p) => p.src)).toEqual(before);
    expect(
      [...document.querySelectorAll("[data-card-row] img")].filter((p) =>
        p.getAttribute("src")?.includes("/api/"),
      ),
    ).toHaveLength(0);
  });

  it("falls back to click-to-load when the picture fails", async () => {
    const user = userEvent.setup();
    await search();
    await showRows();
    const total = rows().length;
    const row = rows()[0]!;

    fireEvent.error(row.querySelector("img")!);
    expect(row.querySelector("img")).toBeNull();
    // No PokeWallet image on its own.
    expect(pictures()).toHaveLength(total - 1);
    expect(pictures().every((p) => p.src.includes("tcgplayer-cdn"))).toBe(true);

    await user.click(row);
    await waitFor(() =>
      expect(row.querySelector("img")?.getAttribute("src")).toMatch(
        /\/api\/pokewallet\/images\//,
      ),
    );
  });

  it("leaves a card without a TCGplayer link as click-to-load", async () => {
    for (const card of db.cards) card.tcgplayer = null;
    await search();
    await showRows();
    expect(rows().length).toBeGreaterThan(1);
    expect(pictures()).toHaveLength(0);
  });
});
