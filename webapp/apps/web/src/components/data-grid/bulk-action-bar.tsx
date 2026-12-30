import type { ReactNode } from "react";

/** Fixed bottom-center toolbar; fixed height so it never pushes the grid. */
export function BulkActionBar({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <div
      role="toolbar"
      aria-label="Bulk actions"
      className="fixed bottom-[calc(56px+env(safe-area-inset-bottom)+0.5rem)] left-1/2 z-30 flex h-14 max-w-[calc(100vw-1rem)] -translate-x-1/2 items-center gap-1 overflow-x-auto rounded-xl border bg-popover px-3 text-popover-foreground shadow-e2 md:bottom-6"
    >
      <span
        className="tabular shrink-0 whitespace-nowrap pr-2 text-sm font-medium"
        aria-live="polite"
      >
        {label}
      </span>
      {children}
    </div>
  );
}
