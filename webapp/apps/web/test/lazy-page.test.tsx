import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse, http } from "msw";
import { type ReactNode, Suspense } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PageErrorBoundary } from "@/components/page-error";
import { lazyPage } from "@/lib/lazy-page";
import { server } from "./setup";

const CURRENT = "/assets/index-old.js";
const reload = vi.fn();
const original = window.location;

/** What the server answers for the app shell. */
const serve = (entry: string | null) =>
  server.use(
    http.get("*/", () =>
      entry
        ? HttpResponse.html(`<script type="module" src="${entry}"></script>`)
        : HttpResponse.error(),
    ),
  );

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  reload.mockClear();
  window.sessionStorage.clear();
  const script = document.createElement("script");
  script.type = "module";
  script.setAttribute("src", CURRENT);
  document.head.append(script);
  Object.defineProperty(window, "location", {
    configurable: true,
    value: { origin: original.origin, href: original.href, reload },
  });
});
afterEach(() => {
  document.head.innerHTML = "";
  Object.defineProperty(window, "location", {
    configurable: true,
    value: original,
  });
  vi.restoreAllMocks();
});

const missing = () =>
  Promise.reject(new TypeError("Failed to fetch dynamically imported module"));

function tree(page: string, children: ReactNode) {
  return (
    <PageErrorBoundary page={page}>
      <Suspense fallback={<p>Loading</p>}>{children}</Suspense>
    </PageErrorBoundary>
  );
}
function open(load: () => Promise<{ default: () => ReactNode }> = missing) {
  const Page = lazyPage(load);
  return render(tree("/a", <Page />));
}

describe("a page whose code is gone", () => {
  it("reloads once when a new version is up, and keeps the loading state", async () => {
    serve("/assets/index-new.js");
    open();
    await vi.waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
    expect(screen.getByText("Loading")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("recognises a new version whatever the quoting of its script tag", async () => {
    server.use(
      http.get("*/", () =>
        HttpResponse.html(
          "<script src=/assets/index-new.js type=module></script>",
        ),
      ),
    );
    open();
    await vi.waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
  });

  it("remembers a limited number of versions, with the current one", async () => {
    const seen = Array.from({ length: 50 }, (_, i) => `/assets/index-${i}.js`);
    window.sessionStorage.setItem("hobbystall.reloadedFrom", seen.join(" "));
    serve("/assets/index-new.js");
    open();
    await vi.waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
    const kept = window.sessionStorage
      .getItem("hobbystall.reloadedFrom")
      ?.split(" ");
    expect(kept).toHaveLength(20);
    expect(kept?.at(-1)).toBe(CURRENT);
  });

  it("never reloads twice from the same version", async () => {
    serve("/assets/index-new.js");
    open().unmount();
    await vi.waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
    open();
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Couldn't load this page.",
    );
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["the version did not change", CURRENT],
    ["the server cannot be reached", null],
  ])("explains it when %s", async (_case, entry) => {
    serve(entry);
    open();
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(
      /may have been updated since you opened this tab, or the connection dropped/,
    );
    expect(reload).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "Reload" }));
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("does not reload when it cannot remember that it did", async () => {
    serve("/assets/index-new.js");
    vi.spyOn(
      Object.getPrototypeOf(window.sessionStorage),
      "setItem",
    ).mockImplementation(() => {
      throw new Error("blocked");
    });
    open();
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(reload).not.toHaveBeenCalled();
  });

  it("clears the message on another page", async () => {
    serve(CURRENT);
    const { rerender } = open();
    await screen.findByRole("alert");
    rerender(tree("/b", <p>Another page</p>));
    expect(await screen.findByText("Another page")).toBeInTheDocument();
  });
});

it("shows a readable message when a page throws", async () => {
  open(() =>
    Promise.resolve({
      default: () => {
        throw new Error("secret detail");
      },
    }),
  );
  const alert = await screen.findByRole("alert");
  expect(alert).toHaveTextContent("This page stopped working.");
  expect(alert).not.toHaveTextContent("secret detail");
});
