import { Minus, Plus } from "lucide-react";
import { forwardRef, type InputHTMLAttributes } from "react";
import { cn } from "@/lib/utils";
import { Input } from "./input";

type InputProps = Omit<
  InputHTMLAttributes<HTMLInputElement>,
  "onChange" | "value"
> & { value: string; onValueChange: (text: string) => void };

/** Decimal money field with a $ prefix; bounds are validated on submit. */
export const MoneyInput = forwardRef<HTMLInputElement, InputProps>(
  ({ value, onValueChange, className, ...props }, ref) => (
    <div className="relative min-w-0">
      <span
        aria-hidden
        className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground"
      >
        $
      </span>
      <Input
        ref={ref}
        inputMode="decimal"
        autoComplete="off"
        value={value}
        onChange={(e) => onValueChange(e.target.value)}
        className={cn("tabular pl-6 text-right", className)}
        {...props}
      />
    </div>
  ),
);
MoneyInput.displayName = "MoneyInput";

/** Whole-number quantity with − / + steppers. */
export const QtyInput = forwardRef<HTMLInputElement, InputProps>(
  ({ value, onValueChange, className, ...props }, ref) => {
    const n = Number(value);
    const step = (delta: number) =>
      onValueChange(
        String(Math.max(1, (Number.isFinite(n) ? Math.floor(n) : 0) + delta)),
      );
    return (
      <div className="flex min-w-0 items-stretch">
        <button
          type="button"
          tabIndex={-1}
          aria-label="Decrease quantity"
          onClick={() => step(-1)}
          className="inline-flex w-10 shrink-0 items-center justify-center rounded-l-md border border-r-0 border-input hover:bg-muted coarse:w-11"
        >
          <Minus className="size-4" aria-hidden />
        </button>
        <Input
          ref={ref}
          inputMode="numeric"
          autoComplete="off"
          value={value}
          onChange={(e) => onValueChange(e.target.value)}
          className={cn("tabular rounded-none text-center", className)}
          {...props}
        />
        <button
          type="button"
          tabIndex={-1}
          aria-label="Increase quantity"
          onClick={() => step(1)}
          className="inline-flex w-10 shrink-0 items-center justify-center rounded-r-md border border-l-0 border-input hover:bg-muted coarse:w-11"
        >
          <Plus className="size-4" aria-hidden />
        </button>
      </div>
    );
  },
);
QtyInput.displayName = "QtyInput";
