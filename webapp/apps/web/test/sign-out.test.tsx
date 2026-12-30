import { QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse, http } from "msw";
import {
  createMemoryRouter,
  Navigate,
  Route,
  RouterProvider,
  Routes,
  useLocation,
} from "react-router-dom";
import { describe, expect, it } from "vitest";
import { useSignOut } from "@/components/app-shell/user-menu";
import { AuthProvider, useAuth } from "@/components/auth/auth-provider";
import LoginPage from "@/features/auth/login-page";
import { createQueryClient } from "@/lib/query-client";
import { server } from "./setup";

function SignedInShell() {
  const { user, loading } = useAuth();
  const location = useLocation();
  const signOut = useSignOut();
  if (loading) return <p>Loading</p>;
  if (!user)
    return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  return (
    <div>
      <p>Dashboard</p>
      <button type="button" onClick={() => void signOut()}>
        Sign out
      </button>
    </div>
  );
}

describe("useSignOut", () => {
  it("awaits logout, clears user state, and stays on /login", async () => {
    let signedIn = true;
    server.use(
      http.get("*/api/auth/me", () =>
        signedIn
          ? HttpResponse.json({
              data: {
                user: {
                  id: "00000000-0000-4000-8000-000000000001",
                  email: "admin@example.com",
                  displayName: "Admin",
                  role: "admin",
                },
              },
            })
          : HttpResponse.json(
              {
                error: { code: "UNAUTHENTICATED", message: "Expired" },
                requestId: "r1",
              },
              { status: 401 },
            ),
      ),
      http.post("*/api/auth/logout", async () => {
        await new Promise((resolve) => setTimeout(resolve, 25));
        signedIn = false;
        return HttpResponse.json({ data: null });
      }),
    );

    const queryClient = createQueryClient();
    queryClient.setQueryData(["inventory", "list"], [{ id: "item-1" }]);
    const router = createMemoryRouter(
      [
        {
          path: "*",
          element: (
            <Routes>
              <Route path="/" element={<SignedInShell />} />
              <Route path="/login" element={<LoginPage />} />
            </Routes>
          ),
        },
      ],
      { initialEntries: ["/"] },
    );

    render(
      <QueryClientProvider client={queryClient}>
        <AuthProvider>
          <RouterProvider router={router} />
        </AuthProvider>
      </QueryClientProvider>,
    );

    await screen.findByText("Dashboard");
    await userEvent.click(screen.getByRole("button", { name: "Sign out" }));

    await waitFor(() => {
      expect(
        screen.getByRole("heading", { name: /Sign in to/i }),
      ).toBeInTheDocument();
    });
    expect(router.state.location.pathname).toBe("/login");
    expect(signedIn).toBe(false);
    expect(queryClient.getQueryData(["inventory", "list"])).toBeUndefined();
  });
});
