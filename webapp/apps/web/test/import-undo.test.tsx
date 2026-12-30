import {
  type ImportBatch,
  importBatchFixture,
  type RevertImportPreviewResponse,
} from "@hobbystall/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse, http } from "msw";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { describe, expect, it } from "vitest";
import { AuthProvider } from "@/components/auth/auth-provider";
import { Toaster } from "@/components/ui/toast";
import ImportPage from "@/features/settings/import-page";
import { formatDateTime } from "@/lib/format";
import { server } from "./setup";

const batch = (patch: Partial<ImportBatch>): ImportBatch => ({
  ...importBatchFixture,
  id: crypto.randomUUID(),
  status: "committed",
  committedAt: "2026-11-07T10:15:00.000Z",
  ...patch,
});
const big = batch({ filename: "buy-history.csv", rowCount: 2950 });
const small = batch({
  filename: "sealed.csv",
  kind: "sealed_list",
  createdBy: null,
});

function renderPage(
  impact: (id: string) => RevertImportPreviewResponse | null,
) {
  const reverted: string[] = [];
  server.use(
    http.get("*/api/imports", () => HttpResponse.json({ data: [big, small] })),
    http.get("*/api/imports/:id/revert-preview", ({ params }) => {
      const data = impact(String(params.id));
      return data
        ? HttpResponse.json({ data })
        : HttpResponse.json(
            { error: { code: "INTERNAL", message: "x" }, requestId: "t" },
            { status: 500 },
          );
    }),
    http.post("*/api/imports/:id/revert", ({ params }) => {
      reverted.push(String(params.id));
      return HttpResponse.json({
        data: { batch: big, deleted: 2902, productsArchived: 410 },
      });
    }),
  );
  const router = createMemoryRouter([{ path: "*", element: <ImportPage /> }]);
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <AuthProvider>
        <RouterProvider router={router} />
        <Toaster />
      </AuthProvider>
    </QueryClientProvider>,
  );
  return { reverted, user: userEvent.setup() };
}

describe("Undo import confirmation", () => {
  it("names the import, its rows and what happens to its products before undoing", async () => {
    const { reverted, user } = renderPage(() => ({
      rows: 2902,
      productsArchived: 410,
      productsKept: 35,
    }));
    await user.click(
      await screen.findByRole("button", {
        name: "Undo import of buy-history.csv",
      }),
    );
    const dialog = await screen.findByRole("alertdialog", {
      name: "Undo the import of “buy-history.csv”?",
    });
    expect(dialog).toHaveTextContent(
      `Buy History, imported ${formatDateTime(big.committedAt)} by ${big.createdBy!.displayName}.`,
    );
    await within(dialog).findByText("2,902 rows");
    expect(dialog).toHaveTextContent(
      "410 catalog products that only this import added and nothing else uses will be archived.",
    );
    expect(dialog).toHaveTextContent(
      "35 products it added stay in the catalog",
    );
    expect(reverted).toEqual([]);
    await user.click(
      within(dialog).getByRole("button", { name: "Undo import" }),
    );
    await waitFor(() => expect(reverted).toEqual([big.id]));
    expect(
      await screen.findByText(
        "Import undone. Removed 2,902 rows and archived 410 products.",
      ),
    ).toBeInTheDocument();
  });

  it("describes a catalog list on its own terms", async () => {
    const { user } = renderPage((id) =>
      id === small.id
        ? { rows: 0, productsArchived: 1, productsKept: 1 }
        : null,
    );
    await user.click(
      await screen.findByRole("button", { name: "Undo import of sealed.csv" }),
    );
    const dialog = await screen.findByRole("alertdialog");
    await within(dialog).findByText("0 rows");
    expect(dialog).toHaveTextContent("Sealed List, imported");
    expect(dialog).toHaveTextContent(
      "1 catalog product that only this import added and nothing else uses will be archived.",
    );
    expect(dialog).toHaveTextContent("1 product it added stays in the catalog");
  });

  it("can't be confirmed while the count is unknown", async () => {
    let fail = true;
    const { reverted, user } = renderPage(() =>
      fail ? null : { rows: 5, productsArchived: 0, productsKept: 0 },
    );
    await user.click(
      await screen.findByRole("button", {
        name: "Undo import of buy-history.csv",
      }),
    );
    const dialog = await screen.findByRole("alertdialog");
    expect(
      await within(dialog).findByText(/Couldn’t check what this undo changes/),
    ).toBeInTheDocument();
    const confirm = within(dialog).getByRole("button", { name: "Undo import" });
    expect(confirm).toBeDisabled();
    fail = false;
    await user.click(within(dialog).getByRole("button", { name: "Try again" }));
    await within(dialog).findByText("5 rows");
    expect(dialog).toHaveTextContent("No catalog products will be archived.");
    expect(confirm).toBeEnabled();
    expect(reverted).toEqual([]);
  });
});
