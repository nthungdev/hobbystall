import { screen, waitFor } from "@testing-library/react";
import { expect, it } from "vitest";
import LoginPage from "@/features/auth/login-page";
import { renderApp } from "./render";

it.each([
  ["/catalog?kind=sealed&q=a%20b", "/catalog?kind=sealed&q=a%20b"],
  ["/transactions/new?type=buy", "/transactions/new?type=buy"],
  ["//evil.example", "/"],
  ["/\\evil.example", "/"],
  ["/\t/evil.example", "/"],
  ["/.//evil.example", "/"],
  ["/x/..//evil.example", "/"],
  ["/%2e//evil.example", "/"],
  ["/x/%2E%2e//evil.example", "/"],
  ["https://evil.example/", "/"],
  ["/login?next=/catalog", "/"],
])(
  "a signed-in visitor of /login with next=%j goes to %s",
  async (next, to) => {
    renderApp(<LoginPage />, {
      route: `/login?next=${encodeURIComponent(next)}`,
      path: "/login",
    });
    await waitFor(() =>
      expect(screen.getByTestId("location").textContent).toBe(to),
    );
  },
);
