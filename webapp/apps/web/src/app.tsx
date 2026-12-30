import { type QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { type ReactNode, Suspense, useEffect, useState } from "react";
import {
  createBrowserRouter,
  Navigate,
  Outlet,
  Route,
  RouterProvider,
  Routes,
  useLocation,
} from "react-router-dom";
import { AppShell } from "@/components/app-shell/app-shell";
import {
  AuthProvider,
  expireSession,
  useAuth,
} from "@/components/auth/auth-provider";
import { RequireRole } from "@/components/auth/role-gate";
import { RouteError } from "@/components/page-error";
import { EmptyState, ErrorState } from "@/components/states";
import { Button } from "@/components/ui/button";
import { Toaster } from "@/components/ui/toast";
import { TooltipProvider } from "@/components/ui/tooltip";
import { loginRedirectUrl, setUnauthenticatedHandler } from "@/lib/api-client";
import { APP_NAME } from "@/lib/app-name";
import { errorMessage } from "@/lib/errors";
import { lazyPage } from "@/lib/lazy-page";
import type { BackgroundState } from "@/lib/navigation";
import { createQueryClient } from "@/lib/query-client";

const loadDashboardPage = () => import("@/features/dashboard/dashboard-page");
const loadPricesPage = () => import("@/features/prices/prices-page");
const loadTransactionsPage = () =>
  import("@/features/transactions/transactions-page");
const loadConversionsPage = () =>
  import("@/features/conversions/conversions-page");
const loadInventoryPage = () => import("@/features/inventory/inventory-page");
const loadCatalogPage = () => import("@/features/catalog/catalog-page");
const loadProductDetailPage = () =>
  import("@/features/catalog/product-detail-page");
const loadLinkProductsPage = () =>
  import("@/features/catalog/link-products-page");

const LoginPage = lazyPage(() => import("@/features/auth/login-page"));
const DashboardPage = lazyPage(loadDashboardPage);
const PricesPage = lazyPage(loadPricesPage);
const TransactionsPage = lazyPage(loadTransactionsPage);
const EntryPayPage = lazyPage(
  () => import("@/features/entry-pay/entry-pay-page"),
);
const TransactionDrawer = lazyPage(
  () => import("@/features/transactions/transaction-drawer"),
);
const ConversionsPage = lazyPage(loadConversionsPage);
const ConversionDrawer = lazyPage(
  () => import("@/features/conversions/conversion-drawer"),
);
const InventoryPage = lazyPage(loadInventoryPage);
const CatalogPage = lazyPage(loadCatalogPage);
const ProductDetailPage = lazyPage(loadProductDetailPage);
const LinkProductsPage = lazyPage(loadLinkProductsPage);
const SettingsLayout = lazyPage(
  () => import("@/features/settings/settings-layout"),
);
const LocationsPage = lazyPage(
  () => import("@/features/settings/locations-page"),
);
const UsersPage = lazyPage(() => import("@/features/settings/users-page"));
const IntegrationsPage = lazyPage(
  () => import("@/features/settings/integrations-page"),
);
const MarketColorsPage = lazyPage(
  () => import("@/features/settings/market-colors-page"),
);
const ImportPage = lazyPage(() => import("@/features/settings/import-page"));
const AuditPage = lazyPage(() => import("@/features/settings/audit-page"));

const PAGE_LOADERS: readonly [path: RegExp, load: () => Promise<unknown>][] = [
  [/^\/(dashboard)?$/, loadDashboardPage],
  [/^\/prices$/, loadPricesPage],
  [/^\/transactions(\/new)?$/, loadTransactionsPage],
  [/^\/conversions(\/new)?$/, loadConversionsPage],
  [/^\/inventory$/, loadInventoryPage],
  [/^\/catalog$/, loadCatalogPage],
  [/^\/catalog\/link$/, loadLinkProductsPage],
  [/^\/catalog\/(?!link$|review$)[^/]+$/, loadProductDetailPage],
];

/** Starts downloading the page for `pathname`, so a first visit fetches it during the session check instead of after it. */
export function preloadPage(pathname: string): void {
  // A failed download is reported when the route renders.
  PAGE_LOADERS.find(([path]) => path.test(pathname))?.[1]().catch(
    () => undefined,
  );
}

function FullScreenLoading() {
  return (
    <output
      className="flex min-h-dvh items-center justify-center"
      aria-busy="true"
      aria-label="Loading"
    >
      <span
        className="size-8 rounded-lg bg-primary motion-safe:animate-pulse"
        aria-hidden
      />
    </output>
  );
}

function RequireAuth({ children }: { children: ReactNode }) {
  const { user, sessionExpired, loading, error, refetch } = useAuth();
  const location = useLocation();
  if (loading) return <FullScreenLoading />;
  if (error && !user) {
    return (
      <div className="flex min-h-dvh items-center justify-center">
        <ErrorState
          title={`Couldn't reach ${APP_NAME}.`}
          body={errorMessage(error)}
          onRetry={refetch}
        />
      </div>
    );
  }
  if (!user)
    return (
      <Navigate
        to={loginRedirectUrl(
          location.pathname + location.search,
          sessionExpired,
        )}
        replace
      />
    );
  return <>{children}</>;
}

function NotFound() {
  return (
    <div className="mx-auto max-w-screen-2xl px-4 py-10">
      <EmptyState
        title="Page not found."
        body="The link may be old or mistyped."
        action={
          <Button asChild variant="outline">
            <a href="/">Go to Dashboard</a>
          </Button>
        }
      />
    </div>
  );
}

/** The first settings page that the user may open. */
function SettingsIndex() {
  const { can } = useAuth();
  return <Navigate to={can("admin") ? "locations" : "market-colors"} replace />;
}

function Root() {
  const location = useLocation();
  const background = (location.state as BackgroundState | null)
    ?.backgroundLocation;
  return (
    <>
      <Routes location={background ?? location}>
        <Route
          path="/login"
          element={
            <Suspense fallback={<FullScreenLoading />}>
              <LoginPage />
            </Suspense>
          }
        />
        <Route
          element={
            <RequireAuth>
              <AppShell />
            </RequireAuth>
          }
        >
          <Route index element={<DashboardPage />} />
          <Route path="dashboard" element={<DashboardPage />} />
          <Route path="prices" element={<PricesPage />} />
          <Route path="transactions" element={<TransactionsPage />} />
          <Route
            path="users"
            element={
              <RequireRole minRole="admin">
                <EntryPayPage />
              </RequireRole>
            }
          />
          <Route path="transactions/new" element={<TransactionsPage />} />
          <Route path="conversions" element={<ConversionsPage />} />
          <Route path="conversions/new" element={<ConversionsPage />} />
          <Route path="inventory" element={<InventoryPage />} />
          <Route path="catalog" element={<CatalogPage />} />
          <Route
            path="catalog/link"
            element={
              <RequireRole minRole="admin">
                <LinkProductsPage />
              </RequireRole>
            }
          />
          <Route
            path="catalog/review"
            element={<Navigate to="/catalog?pokewalletLink=unlinked" replace />}
          />
          <Route path="catalog/:id" element={<ProductDetailPage />} />
          <Route path="settings" element={<SettingsLayout />}>
            <Route index element={<SettingsIndex />} />
            <Route path="market-colors" element={<MarketColorsPage />} />
            <Route
              element={
                <RequireRole minRole="admin">
                  <Outlet />
                </RequireRole>
              }
            >
              <Route path="locations" element={<LocationsPage />} />
              <Route path="users" element={<UsersPage />} />
              <Route path="integrations" element={<IntegrationsPage />} />
              <Route path="import" element={<ImportPage />} />
              <Route path="audit" element={<AuditPage />} />
            </Route>
          </Route>
          <Route path="*" element={<NotFound />} />
        </Route>
      </Routes>
      <DrawerRoutes />
    </>
  );
}

function DrawerRoutes() {
  const { user, can } = useAuth();
  if (!user) return null;
  return (
    <Suspense fallback={null}>
      <Routes>
        <Route
          path="/transactions/new"
          element={can("editor") ? <TransactionDrawer /> : null}
        />
        <Route
          path="/conversions/new"
          element={can("editor") ? <ConversionDrawer /> : null}
        />
        <Route path="*" element={null} />
      </Routes>
    </Suspense>
  );
}

function createRouter(queryClient: QueryClient) {
  const router = createBrowserRouter(
    [{ path: "*", element: <Root />, errorElement: <RouteError /> }],
    {
      future: {
        v7_relativeSplatPath: true,
        v7_fetcherPersist: true,
        v7_normalizeFormMethod: true,
        v7_partialHydration: true,
        v7_skipActionErrorRevalidation: true,
      },
    },
  );
  setUnauthenticatedHandler(() => {
    if (router.state.location.pathname.startsWith("/login")) return;
    expireSession(queryClient);
  });
  return router;
}

export function App() {
  const [queryClient] = useState(createQueryClient);
  const [router] = useState(() => createRouter(queryClient));
  useEffect(() => () => router.dispose(), [router]);
  return (
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <TooltipProvider>
          <RouterProvider
            router={router}
            future={{ v7_startTransition: true }}
          />
          <Toaster />
        </TooltipProvider>
      </AuthProvider>
    </QueryClientProvider>
  );
}
