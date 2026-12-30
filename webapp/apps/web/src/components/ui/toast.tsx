import * as ToastPrimitive from "@radix-ui/react-toast";
import {
  CircleCheck,
  CircleX,
  Info,
  TriangleExclamationPoint,
  X,
} from "lucide-react";
import { useSyncExternalStore } from "react";
import { cn } from "@/lib/utils";

export type ToastTone = "default" | "success" | "error" | "warning";

export interface ToastAction {
  label: string;
  /** Screen-reader alternative for the action, required by Radix Toast. */
  altText?: string;
  onClick: () => void;
}

export interface ToastInput {
  title: string;
  description?: string;
  tone?: ToastTone;
  actions?: ToastAction[];
  /** ms; defaults to 4s, or 10s when an Undo action is present. */
  duration?: number;
}

interface ToastItem extends ToastInput {
  id: number;
  open: boolean;
}

let items: ToastItem[] = [];
let nextId = 1;
const listeners = new Set<() => void>();
const emit = () => {
  for (const l of listeners) l();
};

export function toast(input: ToastInput): number {
  const id = nextId++;
  items = [...items.slice(-3), { ...input, id, open: true }];
  emit();
  return id;
}

export function dismissToast(id: number): void {
  items = items.map((t) => (t.id === id ? { ...t, open: false } : t));
  emit();
}

function removeToast(id: number): void {
  items = items.filter((t) => t.id !== id);
  emit();
}

function useToasts(): ToastItem[] {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => items,
    () => items,
  );
}

const icons = {
  default: Info,
  success: CircleCheck,
  error: CircleX,
  warning: TriangleExclamationPoint,
} as const;
const iconTone = {
  default: "text-primary",
  success: "text-gain",
  error: "text-destructive",
  warning: "text-warning",
} as const;

export function Toaster() {
  const list = useToasts();
  return (
    <ToastPrimitive.Provider swipeDirection="right" label="Notifications">
      {list.map((t) => {
        const tone = t.tone ?? "default";
        const Icon = icons[tone];
        const hasUndo = t.actions?.some((a) => a.label === "Undo");
        return (
          <ToastPrimitive.Root
            key={t.id}
            open={t.open}
            duration={t.duration ?? (hasUndo ? 10_000 : 4_000)}
            type={tone === "error" ? "foreground" : "background"}
            onOpenChange={(open) => {
              if (!open) {
                dismissToast(t.id);
                window.setTimeout(() => removeToast(t.id), 200);
              }
            }}
            className={cn(
              "pointer-events-auto relative flex w-full items-start gap-3 rounded-lg border bg-popover p-3 pr-10 text-popover-foreground shadow-e2 data-[swipe=move]:translate-x-[var(--radix-toast-swipe-move-x)] data-[state=open]:duration-base data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=open]:slide-in-from-bottom-2 motion-reduce:data-[state=open]:slide-in-from-bottom-0",
            )}
          >
            <Icon
              className={cn("mt-0.5 size-5 shrink-0", iconTone[tone])}
              aria-hidden
            />
            <div className="flex min-w-0 flex-1 flex-col gap-1">
              <ToastPrimitive.Title className="text-base font-medium">
                {t.title}
              </ToastPrimitive.Title>
              {t.description ? (
                <ToastPrimitive.Description className="text-sm text-muted-foreground">
                  {t.description}
                </ToastPrimitive.Description>
              ) : null}
              {t.actions?.length ? (
                <div className="mt-1 flex flex-wrap gap-2">
                  {t.actions.map((action) => (
                    <ToastPrimitive.Action
                      key={action.label}
                      altText={action.altText ?? action.label}
                      onClick={action.onClick}
                      className="inline-flex h-8 items-center rounded-md border border-input px-3 text-sm font-medium hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring coarse:min-h-11"
                    >
                      {action.label}
                    </ToastPrimitive.Action>
                  ))}
                </div>
              ) : null}
            </div>
            <ToastPrimitive.Close
              aria-label="Dismiss notification"
              className="absolute right-2 top-2 inline-flex size-8 items-center justify-center rounded-md text-muted-foreground hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <X className="size-4" aria-hidden />
            </ToastPrimitive.Close>
          </ToastPrimitive.Root>
        );
      })}
      <ToastPrimitive.Viewport className="fixed bottom-[calc(56px+env(safe-area-inset-bottom)+0.5rem)] left-1/2 z-[80] flex w-[calc(100vw-1rem)] max-w-sm -translate-x-1/2 flex-col gap-2 outline-none md:bottom-4 md:left-auto md:right-4 md:translate-x-0" />
    </ToastPrimitive.Provider>
  );
}
