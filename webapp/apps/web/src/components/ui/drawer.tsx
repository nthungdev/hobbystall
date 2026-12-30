import * as DialogPrimitive from "@radix-ui/react-dialog";
import { X } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

interface DrawerProps {
  open: boolean;
  /** Called when the user asks to close (Esc, overlay, ×); the caller may dirty-check first. */
  onRequestClose: () => void;
  title: ReactNode;
  description?: ReactNode;
  headerExtra?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  className?: string;
  /** Element to focus on open instead of the first focusable. */
  initialFocus?: () => HTMLElement | null;
}

/** Right drawer on ≥ md, full-screen sheet below. Radix Dialog handles the focus trap and return focus. */
export function Drawer({
  open,
  onRequestClose,
  title,
  description,
  headerExtra,
  children,
  footer,
  className,
  initialFocus,
}: DrawerProps) {
  return (
    <DialogPrimitive.Root
      open={open}
      onOpenChange={(next) => (next ? undefined : onRequestClose())}
    >
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-40 bg-foreground/30 data-[state=open]:duration-slow data-[state=open]:animate-in data-[state=open]:fade-in-0" />
        <DialogPrimitive.Content
          onOpenAutoFocus={(event) => {
            const target = initialFocus?.();
            if (target) {
              event.preventDefault();
              target.focus();
              if (target instanceof HTMLInputElement) target.select();
            }
          }}
          className={cn(
            "fixed inset-0 z-40 flex flex-col bg-background shadow-e3 outline-none data-[state=open]:duration-slow data-[state=open]:ease-out data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:slide-in-from-right-4 motion-reduce:data-[state=open]:slide-in-from-right-0 md:inset-y-0 md:left-auto md:right-0 md:w-[480px] md:border-l",
            className,
          )}
        >
          <div className="flex shrink-0 flex-col gap-3 border-b px-4 py-3">
            <div className="flex items-center justify-between gap-2">
              <DialogPrimitive.Title className="text-lg font-semibold">
                {title}
              </DialogPrimitive.Title>
              <button
                type="button"
                aria-label="Close"
                onClick={onRequestClose}
                className="inline-flex size-10 items-center justify-center rounded-md text-muted-foreground hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring coarse:size-11"
              >
                <X className="size-5" aria-hidden />
              </button>
            </div>
            {description ? (
              <DialogPrimitive.Description className="text-sm text-muted-foreground">
                {description}
              </DialogPrimitive.Description>
            ) : (
              <DialogPrimitive.Description className="sr-only">
                Form
              </DialogPrimitive.Description>
            )}
            {headerExtra}
          </div>
          <div className="flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain">
            {children}
          </div>
          {footer ? (
            <div className="shrink-0 border-t bg-background px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
              {footer}
            </div>
          ) : null}
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
