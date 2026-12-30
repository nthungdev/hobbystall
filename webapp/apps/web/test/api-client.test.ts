import { CSRF_HEADER } from "@hobbystall/shared";
import { HttpResponse, http } from "msw";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ApiRequestError,
  api,
  apiUrl,
  exportCsvUrl,
  loginRedirectUrl,
  setUnauthenticatedHandler,
} from "@/lib/api-client";
import { quotaStore } from "@/lib/quota-store";
import { server } from "./setup";

describe("api client", () => {
  let restore: (() => void) | undefined;
  afterEach(() => restore?.());

  it("sends X-HobbyStall-CSRF: 1 and credentials on non-GET requests only", async () => {
    const seen: { method: string; csrf: string | null }[] = [];
    server.use(
      http.all("*/api/counterparties", ({ request }) => {
        seen.push({
          method: request.method,
          csrf: request.headers.get(CSRF_HEADER),
        });
        return undefined;
      }),
    );
    await api("counterparties.list", { query: { kind: "supplier" } });
    await api("counterparties.create", {
      body: { kind: "supplier", name: "New shop" },
    });
    expect(seen).toEqual([
      { method: "GET", csrf: null },
      { method: "POST", csrf: "1" },
    ]);
  });

  it("parses the envelope with the shared schema and records PokeWallet quota from meta", async () => {
    const result = await api("pokewallet.search", { query: { q: "Meowth" } });
    expect(result.cards.length).toBeGreaterThan(0);
    expect(quotaStore.get()).toEqual({
      hour: expect.any(Number),
      day: expect.any(Number),
    });
  });

  it("rejects a response that does not match the shared schema", async () => {
    server.use(
      http.get("*/api/auth/me", () =>
        HttpResponse.json({ data: { user: { id: "nope" } } }),
      ),
    );
    await expect(api("auth.me")).rejects.toMatchObject({ code: "PARSE" });
  });

  it("turns error envelopes into ApiRequestError with code, message and fields", async () => {
    server.use(
      http.post("*/api/transactions", () =>
        HttpResponse.json(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: "Quantity must be more than 0.",
              fields: { quantity: "Quantity must be more than 0." },
            },
            requestId: "r1",
          },
          { status: 400 },
        ),
      ),
    );
    const error = await api("transactions.create", {
      body: {
        type: "BUY",
        product: { name: "X", variant: "Normal" },
        quantity: 0,
        unitPrice: 1,
      },
    }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiRequestError);
    expect(error).toMatchObject({
      status: 400,
      code: "VALIDATION_ERROR",
      message: "Quantity must be more than 0.",
      fields: { quantity: "Quantity must be more than 0." },
    });
  });

  it("calls the unauthenticated handler (redirect to /login) on a 401", async () => {
    const onUnauthenticated = vi.fn();
    restore = setUnauthenticatedHandler(onUnauthenticated);
    server.use(
      http.get("*/api/inventory", () =>
        HttpResponse.json(
          {
            error: {
              code: "UNAUTHENTICATED",
              message: "Your session expired.",
            },
            requestId: "r",
          },
          { status: 401 },
        ),
      ),
    );
    await expect(api("inventory.list")).rejects.toMatchObject({
      status: 401,
      code: "UNAUTHENTICATED",
    });
    expect(onUnauthenticated).toHaveBeenCalledTimes(1);
  });

  it("does not redirect for a session probe", async () => {
    const onUnauthenticated = vi.fn();
    restore = setUnauthenticatedHandler(onUnauthenticated);
    const unauthorized = () =>
      HttpResponse.json(
        {
          error: { code: "UNAUTHENTICATED", message: "Your session expired." },
          requestId: "r",
        },
        { status: 401 },
      );
    server.use(http.get("*/api/auth/me", unauthorized));
    await expect(
      api("auth.me", { skipAuthRedirect: true }),
    ).rejects.toBeInstanceOf(ApiRequestError);
    expect(onUnauthenticated).not.toHaveBeenCalled();
  });

  it("defaults to a full-page redirect to /login with the current path", async () => {
    const assign = vi.fn();
    const original = window.location;
    Object.defineProperty(window, "location", {
      configurable: true,
      value: { ...original, pathname: "/inventory", search: "?q=box", assign },
    });
    try {
      server.use(
        http.get("*/api/inventory", () =>
          HttpResponse.json(
            {
              error: { code: "UNAUTHENTICATED", message: "x" },
              requestId: "r",
            },
            { status: 401 },
          ),
        ),
      );
      await api("inventory.list").catch(() => undefined);
      expect(assign).toHaveBeenCalledWith(
        "/login?expired=1&next=%2Finventory%3Fq%3Dbox",
      );
    } finally {
      Object.defineProperty(window, "location", {
        configurable: true,
        value: original,
      });
    }
  });

  it("maps network failures to a NETWORK error", async () => {
    server.use(http.get("*/api/products", () => HttpResponse.error()));
    await expect(api("products.list")).rejects.toMatchObject({
      status: 0,
      code: "NETWORK",
    });
  });

  it("builds paths, regex-constrained export paths and login redirects", () => {
    expect(
      apiUrl(
        "inventory.get",
        { productId: "abc" },
        { q: "x", empty: "", skip: undefined },
      ),
    ).toBe("/api/inventory/abc?q=x");
    expect(exportCsvUrl("transactions", { type: "buy" })).toBe(
      "/api/exports/transactions.csv?type=buy",
    );
    expect(loginRedirectUrl("/prices?q=pika")).toBe(
      "/login?expired=1&next=%2Fprices%3Fq%3Dpika",
    );
    expect(loginRedirectUrl("/login", false)).toBe("/login");
  });
});
