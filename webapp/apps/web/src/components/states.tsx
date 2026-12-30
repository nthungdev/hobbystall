import { CircleExclamationPoint, type LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import { Button } from "./ui/button";

interface EmptyStateProps {
  icon?: LucideIcon;
  title: string;
  body?: ReactNode;
  action?: ReactNode;
  className?: string;
}

export function EmptyState({
  icon: Icon,
  title,
  body,
  action,
  className,
}: EmptyStateProps) {
  return (
    <div
      className={cn(
        "flex flex-col items-center justify-center gap-3 px-4 py-10 text-center",
        className,
      )}
    >
      {Icon ? (
        <div className="flex size-12 items-center justify-center rounded-full bg-muted">
          <Icon className="size-6 text-muted-foreground" aria-hidden />
        </div>
      ) : null}
      <p className="max-w-md text-md font-medium">{title}</p>
      {body ? (
        <div className="max-w-md text-base text-muted-foreground">{body}</div>
      ) : null}
      {action ? (
        <div className="flex flex-wrap items-center justify-center gap-2">
          {action}
        </div>
      ) : null}
    </div>
  );
}

export function ErrorState({
  title,
  body,
  onRetry,
  retryLabel = "Retry",
  className,
}: {
  title: string;
  body?: ReactNode;
  onRetry?: () => void;
  retryLabel?: string;
  className?: string;
}) {
  return (
    <div
      role="alert"
      className={cn(
        "flex flex-col items-center justify-center gap-3 px-4 py-8 text-center",
        className,
      )}
    >
      <CircleExclamationPoint className="size-6 text-destructive" aria-hidden />
      <p className="text-base font-medium">{title}</p>
      {body ? (
        <div className="max-w-md text-sm text-muted-foreground">{body}</div>
      ) : null}
      {onRetry ? (
        <Button variant="outline" size="sm" onClick={onRetry}>
          {retryLabel}
        </Button>
      ) : null}
    </div>
  );
}

/** Polite live region that keeps its line height when empty. */
export function StatusLine({
  children,
  tone,
  className,
  id,
}: {
  children?: ReactNode;
  tone?: "error" | "success" | "muted";
  className?: string;
  id?: string;
}) {
  return (
    <output
      id={id}
      aria-live="polite"
      className={cn(
        "block min-h-5 text-sm",
        tone === "error"
          ? "text-destructive"
          : tone === "success"
            ? "text-gain"
            : "text-muted-foreground",
        className,
      )}
    >
      {children}
    </output>
  );
}

/** 2px indeterminate bar whose slot is always reserved; the status line does the announcing. */
export function ProgressLine({
  active,
  className,
}: {
  active: boolean;
  className?: string;
}) {
  return (
    <div
      aria-hidden
      className={cn(
        "relative h-0.5 w-full overflow-hidden rounded-full",
        className,
      )}
    >
      <div
        className={cn(
          "absolute inset-y-0 left-0 w-2/5 rounded-full bg-primary transition-opacity duration-base",
          active ? "animate-progress-indeterminate opacity-100" : "opacity-0",
        )}
      />
    </div>
  );
}

/** `compactOnMobile`: below md the app top bar already names the page, so the title is screen-reader only and the description is hidden. */
export function PageHeader({
  title,
  description,
  actions,
  className,
  compactOnMobile,
}: {
  title: string;
  description?: ReactNode;
  actions?: ReactNode;
  className?: string;
  compactOnMobile?: boolean;
}) {
  return (
    <div
      className={cn(
        "flex flex-wrap items-end justify-between gap-3",
        className,
      )}
    >
      <div className="min-w-0">
        <h1
          className={cn(
            "text-2xl font-semibold tracking-tight",
            compactOnMobile && "max-md:sr-only",
          )}
        >
          {title}
        </h1>
        {description ? (
          <p
            className={cn(
              "mt-1 text-base text-muted-foreground",
              compactOnMobile && "max-md:hidden",
            )}
          >
            {description}
          </p>
        ) : null}
      </div>
      {actions ? (
        <div className="flex flex-wrap items-center gap-2">{actions}</div>
      ) : null}
    </div>
  );
}

export function Spinner({ className }: { className?: string }) {
  return (
    <span
      aria-hidden
      className={cn(
        "inline-block size-4 rounded-full border-2 border-current border-r-transparent motion-safe:animate-spin",
        className,
      )}
    />
  );
}
