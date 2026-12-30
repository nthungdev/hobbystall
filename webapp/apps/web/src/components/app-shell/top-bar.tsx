import { Search } from "lucide-react";
import { useLocation } from "react-router-dom";
import { Kbd } from "@/components/ui/kbd";
import { MOD_LABEL } from "@/lib/utils";
import { pageTitle } from "./nav-items";
import { NewSplitButton } from "./new-split-button";
import { QuotaBadge } from "./quota-badge";
import { UserMenu } from "./user-menu";

export function TopBar({ onOpenPalette }: { onOpenPalette: () => void }) {
  const { pathname } = useLocation();
  return (
    <header className="sticky top-0 z-20 flex h-topbar shrink-0 items-center gap-2 border-b bg-background/95 px-4 backdrop-blur md:px-6 xl:px-8">
      <p className="min-w-0 flex-1 truncate text-md font-semibold md:hidden">
        {pageTitle(pathname)}
      </p>
      <button
        type="button"
        onClick={onOpenPalette}
        aria-label="Open command palette"
        aria-haspopup="dialog"
        aria-keyshortcuts="Meta+K Control+K"
        className="inline-flex size-10 items-center justify-center rounded-md text-muted-foreground hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring coarse:size-11 md:hidden"
      >
        <Search className="size-5" aria-hidden />
      </button>
      <button
        type="button"
        onClick={onOpenPalette}
        aria-haspopup="dialog"
        aria-keyshortcuts="Meta+K Control+K"
        className="hidden h-10 w-full max-w-sm items-center gap-2 rounded-md border border-input bg-subtle px-3 text-base text-muted-foreground shadow-e1 hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring md:inline-flex"
      >
        <Search className="size-4 shrink-0" aria-hidden />
        <span className="truncate">Search or jump…</span>
        <span className="ml-auto flex items-center gap-0.5">
          <Kbd>{MOD_LABEL}</Kbd>
          <Kbd>K</Kbd>
        </span>
      </button>
      <div className="hidden flex-1 md:block" />
      <QuotaBadge className="hidden md:inline-flex" />
      <div className="md:hidden">
        <NewSplitButton compact />
      </div>
      <div className="hidden md:block">
        <NewSplitButton />
      </div>
      <div className="hidden md:block">
        <UserMenu />
      </div>
    </header>
  );
}
