import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http } from "msw";
import { describe, expect, it } from "vitest";
import TransactionsPage from "@/features/transactions/transactions-page";
import { renderApp } from "./render";
import { server } from "./setup";

function captureListQueries() {
  const seen: URLSearchParams[] = [];
  server.use(
    http.get("*/api/transactions", ({ request }) => {
      seen.push(new URL(request.url).searchParams);
      return undefined;
    }),
  );
  return seen;
}

const location = () =>
  new URL("http://x" + screen.getByTestId("location").textContent).searchParams;

describe("Transactions grid URL state", () => {
  it("sorts by added time and shows the Added on column by default", async () => {
    const seen = captureListQueries();
    renderApp(<TransactionsPage />, { route: "/transactions" });
    await waitFor(() => expect(seen.length).toBeGreaterThan(0));
    expect(seen.at(-1)?.get("sort")).toBe("createdAt:desc");
    expect(
      await screen.findByRole("columnheader", { name: /Added on/ }),
    ).toHaveAttribute("aria-sort", "descending");
    expect(
      screen.getByRole("columnheader", { name: /^Date/ }),
    ).toBeInTheDocument();
  });

  it("reads filters, sort and paging from the URL into the API query", async () => {
    const seen = captureListQueries();
    renderApp(<TransactionsPage />, {
      route:
        "/transactions?type=sell&q=Pikachu&sort=total:asc&page=2&pageSize=25&voided=1",
    });
    await waitFor(() => expect(seen.length).toBeGreaterThan(0));
    const q = seen.at(-1)!;
    expect(q.get("type")).toBe("sell");
    expect(q.get("q")).toBe("Pikachu");
    expect(q.get("sort")).toBe("total:asc");
    expect(q.get("page")).toBe("2");
    expect(q.get("pageSize")).toBe("25");
    expect(q.get("includeVoided")).toBe("true");
    expect(screen.getByRole("radio", { name: "Sells" })).toHaveAttribute(
      "aria-checked",
      "true",
    );
    expect(
      await screen.findByRole("columnheader", { name: /Total/ }),
    ).toHaveAttribute("aria-sort", "ascending");
  });

  it("sorts Added on in either direction and resets pagination", async () => {
    const seen = captureListQueries();
    const user = userEvent.setup();
    renderApp(<TransactionsPage />, { route: "/transactions?page=2" });
    const grid = await screen.findByRole("grid", { name: "Transactions" });
    expect(
      within(grid).getByRole("columnheader", { name: /Added on/ }),
    ).toHaveAttribute("aria-sort", "descending");
    await user.click(within(grid).getByRole("button", { name: /Added on/ }));
    expect(location().get("sort")).toBe("createdAt:asc");
    expect(location().get("page")).toBeNull();
    await waitFor(() => expect(seen.at(-1)?.get("sort")).toBe("createdAt:asc"));
    await user.click(within(grid).getByRole("button", { name: /Added on/ }));
    await waitFor(() =>
      expect(seen.at(-1)?.get("sort")).toBe("createdAt:desc"),
    );
    expect(
      within(grid).getByRole("columnheader", { name: /Added on/ }),
    ).toHaveAttribute("aria-sort", "descending");
  });

  it("writes the type filter and header sort to the URL and resets the page", async () => {
    const seen = captureListQueries();
    const user = userEvent.setup();
    renderApp(<TransactionsPage />, { route: "/transactions?page=3" });
    const grid = await screen.findByRole("grid", { name: "Transactions" });

    await user.click(screen.getByRole("radio", { name: "Buys" }));
    expect(location().get("type")).toBe("buy");
    expect(location().get("page")).toBeNull();

    await user.click(within(grid).getByRole("button", { name: /Qty/ }));
    expect(location().get("sort")).toBe("quantity:asc");
    await user.click(within(grid).getByRole("button", { name: /Qty/ }));
    expect(location().get("sort")).toBe("quantity:desc");
    expect(
      within(grid).getByRole("columnheader", { name: /Qty/ }),
    ).toHaveAttribute("aria-sort", "descending");
    await waitFor(() => expect(seen.at(-1)?.get("sort")).toBe("quantity:desc"));
    expect(seen.at(-1)?.get("type")).toBe("buy");
  });

  it("debounces the search box into ?q= and shows the filtered empty state", async () => {
    const user = userEvent.setup();
    renderApp(<TransactionsPage />, { route: "/transactions" });
    await screen.findByRole("grid", { name: "Transactions" });
    await user.type(screen.getByLabelText("Search"), "zzz-nothing");
    await waitFor(() => expect(location().get("q")).toBe("zzz-nothing"), {
      timeout: 3000,
    });
    expect(
      await screen.findByText("No transactions match these filters."),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Clear filters" }));
    expect(location().get("q")).toBeNull();
  });
});
