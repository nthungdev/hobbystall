import { Suspense, useCallback, useState } from "react";
import { Outlet, useLocation, useNavigate } from "react-router-dom";
import { useAuth } from "@/components/auth/auth-provider";
import { Credits } from "@/components/credits";
import { PageErrorBoundary } from "@/components/page-error";
import { Skeleton } from "@/components/ui/skeleton";
import { useHotkeys } from "@/lib/hotkeys";
import {
  newConversionHref,
  newTransactionHref,
  useOpenDrawer,
} from "@/lib/navigation";
import { readStorage, writeStorage } from "@/lib/storage";
import { BottomTabBar } from "./bottom-tab-bar";
import { CommandPalette } from "./command-palette";
import { ALL_NAV_ITEMS } from "./nav-items";
import { useQuotaSeed } from "./quota-badge";
import { ShortcutSheet } from "./shortcut-sheet";
import { SidebarNav } from "./sidebar-nav";
import { TopBar } from "./top-bar";

const COLLAPSE_KEY = "hobbystall.sidebarCollapsed";

export function PageFallback() {
  return (
    <output
      aria-busy="true"
      aria-label="Loading page"
      className="mx-auto flex max-w-screen-2xl flex-col gap-4 px-4 py-6 md:px-6 xl:px-8"
    >
      <Skeleton className="h-8 w-48" />
      <Skeleton className="h-4 w-72" />
      <Skeleton className="h-64 w-full" />
    </output>
  );
}

export function AppShell() {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const openDrawer = useOpenDrawer();
  const { can } = useAuth();
  const [collapsed, setCollapsed] = useState(
    () => readStorage<boolean>(COLLAPSE_KEY, false) === true,
  );
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [sheetOpen, setSheetOpen] = useState(false);
  useQuotaSeed();

  const toggleSidebar = useCallback(() => {
    setCollapsed((c) => {
      writeStorage(COLLAPSE_KEY, !c);
      return !c;
    });
  }, []);

  useHotkeys(
    { "mod+k": () => setPaletteOpen((o) => !o) },
    { allowInInput: true, allowInLayer: true },
  );

  const go: Record<string, () => void> = {};
  for (const item of ALL_NAV_ITEMS) {
    if (item.role && !can(item.role)) continue;
    go["g " + item.goKey] = () => navigate(item.to);
  }
  useHotkeys({
    ...go,
    "/": () => {
      const target = document.querySelector<HTMLElement>("[data-page-search]");
      target?.focus();
      if (target instanceof HTMLInputElement) target.select();
    },
    "?": () => setSheetOpen(true),
    "[": toggleSidebar,
    ...(can("editor")
      ? {
          "n b": () => openDrawer(newTransactionHref({ type: "buy" })),
          "n s": () => openDrawer(newTransactionHref({ type: "sell" })),
          "n c": () => openDrawer(newConversionHref()),
        }
      : {}),
  });

  return (
    <div className="flex min-h-dvh w-full">
      <a
        href="#main"
        className="sr-only z-[90] rounded-md bg-primary px-4 py-2 text-primary-foreground focus:not-sr-only focus:fixed focus:left-2 focus:top-2"
      >
        Skip to content
      </a>
      <SidebarNav collapsed={collapsed} onToggle={toggleSidebar} />
      <div className="flex min-w-0 flex-1 flex-col">
        <TopBar onOpenPalette={() => setPaletteOpen(true)} />
        {/* At least a full screen, so that the footer stays below the fold and does not move while a page loads. */}
        <main
          id="main"
          tabIndex={-1}
          className="min-h-[calc(100dvh-56px)] min-w-0 flex-1 outline-none"
        >
          <PageErrorBoundary page={pathname}>
            <Suspense fallback={<PageFallback />}>
              <Outlet />
            </Suspense>
          </PageErrorBoundary>
        </main>
        <Credits className="px-4 pb-[calc(56px+env(safe-area-inset-bottom)+0.75rem)] pt-3 md:px-6 md:pb-3 xl:px-8" />
      </div>
      <BottomTabBar />
      <CommandPalette open={paletteOpen} onOpenChange={setPaletteOpen} />
      <ShortcutSheet open={sheetOpen} onOpenChange={setSheetOpen} />
    </div>
  );
}
