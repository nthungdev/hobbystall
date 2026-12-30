import {
  type ImportPreview,
  type ImportRowIssue,
  MAX_IMPORT_ISSUES,
} from "@hobbystall/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse, http } from "msw";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AuthProvider } from "@/components/auth/auth-provider";
import ImportPage from "@/features/settings/import-page";
import { server } from "./setup";

const warning = (row: number): ImportRowIssue => ({
  row,
  message: "Total in the file is 1.00; using qty × price = 57.00.",
});

async function openPreview(patch: Partial<ImportPreview>) {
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
  // The page uses useBlocker, which needs a data router (renderApp has a plain MemoryRouter).
  const router = createMemoryRouter([{ path: "*", element: <ImportPage /> }]);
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
