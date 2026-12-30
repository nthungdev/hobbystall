import { AUTH_MESSAGES } from "@hobbystall/shared";
import { QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor } from "@testing-library/react";
import { HttpResponse, http } from "msw";
import { afterEach, beforeEach, expect, it } from "vitest";
import { App } from "@/app";
import {
  AuthProvider,
  expireSession,
  ME_QUERY_KEY,
  useAuth,
} from "@/components/auth/auth-provider";
import { api, setUnauthenticatedHandler } from "@/lib/api-client";
import { createQueryClient } from "@/lib/query-client";
import { server } from "./setup";

const ENDED = HttpResponse.json(
  { error: { code: "UNAUTHENTICATED", message: "Expired" }, requestId: "r1" },
  { status: 401 },
);
const endSession = () =>
  server.use(http.all("*/api/*", () => ENDED.clone() as typeof ENDED));

beforeEach(() => window.history.replaceState(null, "", "/catalog?kind=card"));
afterEach(() => {
  setUnauthenticatedHandler(null);
  window.history.replaceState(null, "", "/");
});

it("says that the session expired and keeps the page to return to", async () => {
  render(<App />);
  await screen.findByRole("heading", { name: "Catalog" }, { timeout: 5000 });
  endSession();
  await api("products.list").catch(() => undefined);
  expect(await screen.findByText(AUTH_MESSAGES.sessionExpired)).toBeVisible();
  const params = new URLSearchParams(window.location.search);
  expect(window.location.pathname).toBe("/login");
  expect(params.get("expired")).toBe("1");
  expect(params.get("next")).toBe("/catalog?kind=card");
});

it("does not say so to a visitor who was not signed in", async () => {
  endSession();
  render(<App />);
  await waitFor(() => expect(window.location.pathname).toBe("/login"), {
    timeout: 5000,
  });
  await screen.findByRole("link", { name: "Continue with Google" });
  expect(screen.queryByText(AUTH_MESSAGES.sessionExpired)).toBeNull();
  expect(window.location.search).toBe("?next=%2Fcatalog%3Fkind%3Dcard");
});

it("forgets the expired session after a new sign-in", async () => {
  function Probe() {
    const { user, sessionExpired } = useAuth();
    return (
      <p>
        {user ? "in" : "out"} {sessionExpired ? "expired" : "fine"}
      </p>
    );
  }
  const client = createQueryClient();
  render(
    <QueryClientProvider client={client}>
      <AuthProvider>
        <Probe />
      </AuthProvider>
    </QueryClientProvider>,
  );
  await screen.findByText("in fine");
  act(() => expireSession(client));
  await screen.findByText("out expired");
  // The person signs in again in another tab, then signs out here.
  await act(() => client.invalidateQueries({ queryKey: ME_QUERY_KEY }));
  await screen.findByText("in fine");
  act(() => {
    client.setQueryData(ME_QUERY_KEY, null);
  });
  await screen.findByText("out fine");
});
