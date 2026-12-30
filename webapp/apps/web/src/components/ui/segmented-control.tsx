import { type KeyboardEvent, useId, useRef } from "react";
import { cn } from "@/lib/utils";

export interface SegmentOption<V extends string> {
  value: V;
  label: string;
  /** Tone for the selected state (Buy/Sell). */
  tone?: "buy" | "sell" | "convert";
}

interface SegmentedControlProps<V extends string> {
  value: V;
  onValueChange: (value: V) => void;
  options: readonly SegmentOption<V>[];
  label: string;
  className?: string;
  size?: "sm" | "default";
}

const toneClass = {
  buy: "bg-buy text-white dark:text-background",
  sell: "bg-sell text-white dark:text-background",
  convert: "bg-convert text-white dark:text-background",
} as const;

function nextSegmentIndex(key: string, index: number, length: number): number {
  const last = length - 1;
  if (key === "ArrowRight" || key === "ArrowDown") {
    return index === last ? 0 : index + 1;
  }
  if (key === "ArrowLeft" || key === "ArrowUp") {
    return index === 0 ? last : index - 1;
  }
  if (key === "Home") return 0;
  if (key === "End") return last;
  return -1;
}

/** Single-select segmented control with radiogroup semantics: arrow keys move and select, Tab leaves. */
export function SegmentedControl<V extends string>({
  value,
  onValueChange,
  options,
  label,
  className,
  size = "default",
}: SegmentedControlProps<V>) {
  const groupName = useId();
  const refs = useRef<(HTMLInputElement | null)[]>([]);
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>, index: number) => {
    const next = nextSegmentIndex(event.key, index, options.length);
    if (next === -1) return;
    event.preventDefault();
    const option = options[next];
    if (!option) return;
    onValueChange(option.value);
    refs.current[next]?.focus();
  };
  return (
    <div
      role="radiogroup"
      aria-label={label}
      className={cn(
        "inline-flex max-w-full flex-wrap items-center gap-0.5 rounded-lg border bg-muted p-0.5",
        className,
      )}
    >
      {options.map((option, index) => {
        const checked = option.value === value;
        return (
          <label
            key={option.value}
            className={cn(
              "relative inline-flex cursor-pointer items-center justify-center rounded-md px-3 font-medium text-muted-foreground transition-colors duration-fast has-[:focus-visible]:outline-none has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring coarse:min-h-11",
              checked
                ? "bg-background text-foreground shadow-e1"
                : "hover:text-foreground",
              size === "sm" ? "h-7 text-sm" : "h-9 text-base",
              checked && option.tone ? toneClass[option.tone] : null,
            )}
          >
            <input
              ref={(node) => {
                refs.current[index] = node;
              }}
              type="radio"
              name={groupName}
              value={option.value}
              checked={checked}
              aria-checked={checked}
              tabIndex={checked ? 0 : -1}
              onChange={() => onValueChange(option.value)}
              onKeyDown={(event) => onKeyDown(event, index)}
              className="absolute inset-0 m-0 h-full w-full cursor-pointer opacity-0"
            />
            {option.label}
          </label>
        );
      })}
    </div>
  );
}
