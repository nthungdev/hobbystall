import { Combine, Link2, X } from "lucide-react";
import { type ReactNode, useEffect, useId, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { type LinkSelectionSummary, MAX_LINK_SELECTION } from "./link-session";

const HINT_KEY = "catalog.link-hint-dismissed";

function hintDismissed(): boolean {
  try {
    return localStorage.getItem(HINT_KEY) === "1";
  } catch {
    return false;
  }
}

type Props = {
  count: number;
  /** Null hides the Link action (non-admins: Not on PokeWallet is an admin API). */
  link: LinkSelectionSummary | null;
  busy: boolean;
  /** Reports the bar's rendered height (0 when hidden) so the page can keep content clear of it on mobile. */
  onHeightChange?: (height: number) => void;
  onLink: () => void;
  /** Null hides Merge (non-admins, or fewer than 2 selected). A string disables it and says why. */
  merge?: { disabledReason: string | null } | null;
  onMerge?: () => void;
  onClear: () => void;
  /** Linkable rows on this page; null hides the shortcut. */
  unlinkedOnPage: number | null;
  onSelectUnlinked: () => void;
  /** Bulk edit actions shown next to Link. */
  children?: ReactNode;
};

function SelectionLinkControls({
  link,
  busy,
  onLink,
}: {
  link: LinkSelectionSummary;
  busy: boolean;
  onLink: () => void;
}) {
  const reasonId = useId();
  const hasNote = Boolean(link.disabledReason || link.capped);
  return (
    <>
      <Button
        size="sm"
        className="order-3 w-full whitespace-nowrap coarse:h-11 md:order-none md:w-auto"
        disabled={busy || !link.toLink.length}
        aria-describedby={hasNote ? reasonId : undefined}
        onClick={onLink}
      >
        <Link2 aria-hidden />
        {link.label}
      </Button>
      {hasNote ? (
        <span
          id={reasonId}
          className="order-4 w-full text-xs text-muted-foreground md:order-none md:w-auto md:whitespace-nowrap"
        >
          {link.disabledReason ??
            `Only the first ${MAX_LINK_SELECTION} linkable products on this page will be linked.`}
        </span>
      ) : null}
    </>
  );
}

function SelectionMergeControls({
  merge,
  busy,
  onMerge,
}: {
  merge: { disabledReason: string | null };
  busy: boolean;
  onMerge?: () => void;
}) {
  const mergeReasonId = useId();
  return (
    <>
      <Button
        size="sm"
        variant="outline"
        className="order-3 w-full whitespace-nowrap coarse:h-11 md:order-none md:w-auto"
        disabled={busy || !!merge.disabledReason}
        aria-describedby={merge.disabledReason ? mergeReasonId : undefined}
        onClick={onMerge}
      >
        <Combine aria-hidden />
        Merge into one
      </Button>
      {merge.disabledReason ? (
        <span
          id={mergeReasonId}
          className="order-4 w-full text-xs text-muted-foreground md:order-none md:w-auto md:whitespace-nowrap"
        >
          {merge.disabledReason}
        </span>
      ) : null}
    </>
  );
}

function UnlinkedShortcutBar({
  unlinkedOnPage,
  busy,
  hidden,
  onSelectUnlinked,
  onDismiss,
}: {
  unlinkedOnPage: number;
  busy: boolean;
  hidden: boolean;
  onSelectUnlinked: () => void;
  onDismiss: () => void;
}) {
  return (
    <div className="flex h-12 items-center gap-2 overflow-hidden">
      <Button
        size="sm"
        variant="outline"
        className="shrink-0 coarse:h-11"
        disabled={busy || !unlinkedOnPage}
        onClick={onSelectUnlinked}
      >
        Select unlinked on this page
      </Button>
      {!hidden ? (
        <p className="flex min-w-0 items-center gap-1 text-sm text-muted-foreground">
          <span className="truncate">
            Select products to link them to PokeWallet.
          </span>
          <Button
            variant="ghost"
            size="icon-sm"
            className="shrink-0 coarse:size-11"
            aria-label="Dismiss hint"
            onClick={onDismiss}
          >
            <X aria-hidden />
          </Button>
        </p>
      ) : null}
    </div>
  );
}

/**
 * Fixed-height slot above the catalog table. With nothing selected it shows the "Select unlinked" shortcut and a
 * dismissible hint; with a selection it shows the selection bar (inline from md up, pinned above the bottom tab bar on
 * mobile). The slot keeps its height either way, so the table never shifts.
 */
export function CatalogSelectionBar({
  count,
  link,
  busy,
  onHeightChange,
  onLink,
  merge,
  onMerge,
  onClear,
  unlinkedOnPage,
  onSelectUnlinked,
  children,
}: Props) {
  const [hidden, setHidden] = useState(hintDismissed);
  const barRef = useRef<HTMLDivElement | null>(null);
  const visible = count > 0;
  useEffect(() => {
    const bar = barRef.current;
    if (!(visible && bar)) {
      onHeightChange?.(0);
      return;
    }
    const report = () => onHeightChange?.(bar.offsetHeight);
    report();
    const observer = new ResizeObserver(report);
    observer.observe(bar);
    return () => observer.disconnect();
  }, [visible, onHeightChange]);
  const dismiss = () => {
    setHidden(true);
    try {
      localStorage.setItem(HINT_KEY, "1");
    } catch {
      // Dismissal only lasts for this page view.
    }
  };

  return (
    <div className="h-12 px-4 md:px-6 xl:px-8">
      <p className="sr-only" aria-live="polite" aria-atomic="true">
        {count ? `${count} selected` : ""}
      </p>
      {count ? (
        <div
          ref={barRef}
          role="toolbar"
          aria-label="Selected catalog products"
          className="fixed inset-x-0 bottom-[calc(56px+env(safe-area-inset-bottom))] z-20 flex flex-wrap items-center gap-2 border-t bg-background/95 px-4 py-2 shadow-lg backdrop-blur motion-safe:duration-150 motion-safe:animate-in motion-safe:fade-in-0 motion-safe:slide-in-from-bottom-2 md:static md:h-12 md:flex-nowrap md:overflow-x-auto md:rounded-lg md:border md:px-3 md:py-0 md:shadow-none md:motion-safe:slide-in-from-bottom-0"
        >
          <span className="tabular order-1 whitespace-nowrap text-sm font-medium md:order-none">
            {count} selected
          </span>
          {link ? (
            <SelectionLinkControls link={link} busy={busy} onLink={onLink} />
          ) : null}
          {merge ? (
            <SelectionMergeControls
              merge={merge}
              busy={busy}
              onMerge={onMerge}
            />
          ) : null}
          <Button
            size="sm"
            variant="ghost"
            className="order-2 ml-auto whitespace-nowrap coarse:h-11 md:order-none md:ml-0"
            disabled={busy}
            onClick={onClear}
          >
            Clear
          </Button>
          {children ? (
            <div className="order-5 -mx-4 flex w-[calc(100%+2rem)] gap-2 overflow-x-auto px-4 md:order-none md:mx-0 md:w-auto md:border-l md:pl-2">
              {children}
            </div>
          ) : null}
        </div>
      ) : unlinkedOnPage !== null ? (
        <UnlinkedShortcutBar
          unlinkedOnPage={unlinkedOnPage}
          busy={busy}
          hidden={hidden}
          onSelectUnlinked={onSelectUnlinked}
          onDismiss={dismiss}
        />
      ) : null}
    </div>
  );
}
