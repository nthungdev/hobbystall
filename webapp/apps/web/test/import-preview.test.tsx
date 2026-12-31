import {
  type ImportPreview,
  type ImportRowIssue,
  MAX_IMPORT_ISSUES,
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
import { afterEach, describe, expect, it, vi } from "vitest";
import { AuthProvider } from "@/components/auth/auth-provider";
import ImportPage from "@/features/settings/import-page";
import { server } from "./setup";

const warning = (row: number): ImportRowIssue => ({
  row,
  message: "Total in the file is 1.00; using qty × price = 57.00.",
});

async function openPreview(
  patch: Partial<ImportPreview>,
  // The page uses useBlocker, which needs a data router (renderApp has a plain MemoryRouter).
  router = createMemoryRouter([{ path: "*", element: <ImportPage /> }]),
) {
  const preview: ImportPreview = {
    id: crypto.randomUUID(),
    kind: "buy",
    filename: "buy.csv",
    rowCount: 2,
    errorCount: 0,
    warningCount: 0,
    duplicateCount: 0,
    errors: [],
    warnings: [],
    sample: [4, 5].map((row) => ({
      row,
      values: { product: "Testmon " + row, total: 57 },
      errors: [],
      duplicate: false,
    })),
    newProducts: 2,
    newCounterparties: 0,
    duplicateFile: false,
    ...patch,
  };
  server.use(http.get("*/api/imports", () => HttpResponse.json({ data: [] })));
  // jsdom's FormData never reaches Node's fetch intact, so the multipart upload is answered here.
  const patchedFetch = globalThis.fetch;
  vi.spyOn(globalThis, "fetch").mockImplementation((input, init) =>
    init?.method === "POST"
      ? Promise.resolve(HttpResponse.json({ data: preview }, { status: 201 }))
      : patchedFetch(input, init),
  );
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <AuthProvider>
        <RouterProvider router={router} />
      </AuthProvider>
    </QueryClientProvider>,
  );
  const user = userEvent.setup();
  await user.upload(
    document.querySelector<HTMLInputElement>("#import-file")!,
    new File(["x"], "buy.csv", { type: "text/csv" }),
  );
  await user.click(screen.getByRole("button", { name: "Next" }));
  await user.click(screen.getByRole("button", { name: "Next" }));
  await screen.findByRole("heading", { name: "Preview" });
  return user;
}

describe("Import preview issues", () => {
  afterEach(() => vi.restoreAllMocks());

  it('lists each warning with its row and keeps warned rows under "Only problems"', async () => {
    await openPreview({ warningCount: 1, warnings: [warning(4)] });
    const list = screen.getByRole("list", { name: "Row warnings" });
    expect(within(list).getByText("Row 4")).toBeInTheDocument();
    expect(within(list).getByText(warning(4).message)).toBeInTheDocument();
    expect(
      screen.queryByRole("list", { name: "Row errors" }),
    ).not.toBeInTheDocument();
    const table = screen.getAllByRole("table")[0]!;
    expect(within(table).getByText("Testmon 4")).toBeInTheDocument();
    expect(within(table).getByText(warning(4).message)).toBeInTheDocument();
    expect(within(table).queryByText("Testmon 5")).not.toBeInTheDocument();
  });

  it("says when the list is capped", async () => {
    await openPreview({
      rowCount: 900,
      warningCount: 900,
      warnings: Array.from({ length: MAX_IMPORT_ISSUES }, (_, i) =>
        warning(i + 4),
      ),
    });
    expect(screen.getByText("Row warnings (first 500)")).toBeInTheDocument();
    expect(screen.getByText(/900 warnings/)).toBeInTheDocument();
  });

  it("lists row errors", async () => {
    await openPreview({
      errorCount: 1,
      errors: [
        {
          row: 5,
          message: "Price is blank but Total is set. Enter the unit price.",
        },
      ],
    });
    expect(
      within(screen.getByRole("list", { name: "Row errors" })).getByText(
        "Row 5",
      ),
    ).toBeInTheDocument();
  });
});

describe("Leaving a started import with the Back button", () => {
  let router: ReturnType<typeof createBrowserRouter>;

  // A memory router goes back at once. Only a browser router goes back later, as the Back button does.
  async function goBackFromPreview() {
    window.history.replaceState(null, "", "/catalog");
    router = createBrowserRouter([
      { path: "/settings/import", element: <ImportPage /> },
      { path: "*", element: <h1>Other page</h1> },
    ]);
    await router.navigate("/settings/import");
    const user = await openPreview({}, router);
    window.history.back();
    await screen.findByRole("alertdialog", { name: "Discard this import?" });
    return user;
  }

  afterEach(() => {
    router.dispose();
    window.history.replaceState(null, "", "/");
    vi.restoreAllMocks();
  });

  it("leaves after Discard", async () => {
    const user = await goBackFromPreview();
    await user.click(screen.getByRole("button", { name: "Discard" }));
    expect(
      await screen.findByRole("heading", { name: "Other page" }),
    ).toBeVisible();
    expect(window.location.pathname).toBe("/catalog");
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  it("stays after Keep going, and asks again the next time", async () => {
    const user = await goBackFromPreview();
    await user.click(screen.getByRole("button", { name: "Keep going" }));
    await waitFor(() =>
      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument(),
    );
    expect(window.location.pathname).toBe("/settings/import");
    expect(screen.getByRole("heading", { name: "Preview" })).toBeVisible();
    window.history.back();
    await user.click(await screen.findByRole("button", { name: "Discard" }));
    expect(
      await screen.findByRole("heading", { name: "Other page" }),
    ).toBeVisible();
  });

  it("still asks after a double click on Discard when the page stays open, as under a drawer", async () => {
    window.history.replaceState(null, "", "/catalog");
    router = createBrowserRouter([{ path: "*", element: <ImportPage /> }]);
    await router.navigate("/settings/import");
    const user = await openPreview({}, router);
    window.history.back();
    const discard = await screen.findByRole("button", { name: "Discard" });
    act(() => {
      discard.click();
      discard.click();
    });
    await waitFor(() => expect(window.location.pathname).toBe("/catalog"));
    await waitFor(() =>
      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument(),
    );
    act(() => void router.navigate("/inventory"));
    await user.click(await screen.findByRole("button", { name: "Keep going" }));
    await waitFor(() =>
      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument(),
    );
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
          <ImportPage />
          <Suspense fallback={null}>
            {pathname === "/transactions/new" ? <Drawer /> : null}
          </Suspense>
        </>
      );
    }
    window.history.replaceState(null, "", "/settings/import");
    router = createBrowserRouter([{ path: "*", element: <PageWithDrawer /> }]);
    const user = await openPreview({}, router);
    act(() => void router.navigate("/transactions/new"));
    await user.click(await screen.findByRole("button", { name: "Discard" }));
    expect(window.location.pathname).toBe("/transactions/new");

    // React keeps the old page and its dialog on screen until the drawer is there.
    window.history.back();
    await waitFor(() =>
      expect(router.state.location.pathname).toBe("/settings/import"),
    );
    await waitFor(() =>
      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument(),
    );
    await act(async () => drawerLoaded());
    expect(screen.queryByText("Drawer")).not.toBeInTheDocument();
    act(() => void router.navigate("/inventory"));
    await user.click(await screen.findByRole("button", { name: "Keep going" }));
    await waitFor(() =>
      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument(),
    );
    expect(window.location.pathname).toBe("/settings/import");
  });
});
