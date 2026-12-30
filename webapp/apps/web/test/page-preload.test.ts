import { beforeEach, describe, expect, it, vi } from "vitest";

const { loaded, page } = vi.hoisted(() => {
  const names: string[] = [];
  const mockPage = (name: string) => () => {
    names.push(name);
    return { default: () => null };
  };
  return { loaded: names, page: mockPage };
});
vi.mock("@/features/dashboard/dashboard-page", page("dashboard"));
vi.mock("@/features/catalog/catalog-page", page("catalog"));
vi.mock("@/features/catalog/link-products-page", page("link"));
vi.mock("@/features/catalog/product-detail-page", page("detail"));
vi.mock("@/features/transactions/transactions-page", page("transactions"));

describe("preloadPage", () => {
  beforeEach(() => {
    loaded.length = 0;
    vi.resetModules();
  });

  it.each([
    ["/", ["dashboard"]],
    ["/catalog", ["catalog"]],
    ["/catalog/link", ["link"]],
    ["/catalog/6f1d2c3b-4a5e-4f60-8a71-b2c3d4e5f601", ["detail"]],
    ["/transactions/new", ["transactions"]],
    ["/catalog/review", []],
    ["/login", []],
    ["/settings/import", []],
  ])("loads only the page for %s", async (path, expected) => {
    const { preloadPage } = await import("@/app");
    preloadPage(path);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(loaded).toEqual(expected);
  });
});
