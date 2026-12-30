import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import type { EditSpec } from "./types";

interface EditableCellInputProps<T> {
  spec: EditSpec<T>;
  row: T;
  seed?: string;
  label: string;
  onCommit: (text: string, next: "down" | "right" | "stay") => void;
  onCancel: () => void;
}

const inputClass =
  "absolute inset-0.5 w-[calc(100%-4px)] rounded-sm border border-ring bg-background px-2 text-sm text-foreground outline-none ring-2 ring-ring aria-[invalid=true]:border-destructive aria-[invalid=true]:ring-destructive";

/** In-cell editor: Enter commits and moves down, Tab commits and moves right, Esc cancels. */
export function EditableCellInput<T>({
  spec,
  row,
  seed,
  label,
  onCommit,
  onCancel,
}: EditableCellInputProps<T>) {
  const [text, setText] = useState(seed ?? spec.getValue(row));
  const [error, setError] = useState<string | null>(null);
  const ref = useRef<HTMLInputElement & HTMLSelectElement>(null);
  const errorId = useRef(
    "cell-err-" + Math.random().toString(36).slice(2),
  ).current;

  useEffect(() => {
    ref.current?.focus();
    if (seed === undefined && ref.current instanceof HTMLInputElement)
      ref.current.select();
  }, [seed]);

  const tryCommit = (next: "down" | "right" | "stay") => {
    const message = spec.validate?.(text, row) ?? null;
    if (message) {
      setError(message);
      return false;
    }
    onCommit(text, next);
    return true;
  };

  const onKeyDown = (event: React.KeyboardEvent) => {
    event.stopPropagation();
    if (event.key === "Enter") {
      event.preventDefault();
      tryCommit("down");
    } else if (event.key === "Tab") {
      event.preventDefault();
      tryCommit("right");
    } else if (event.key === "Escape") {
      event.preventDefault();
      onCancel();
    }
  };

  const common = {
    "aria-label": label,
    "aria-invalid": error ? true : undefined,
    "aria-describedby": error ? errorId : undefined,
    onKeyDown,
    onBlur: () => {
      if (!tryCommit("stay")) onCancel();
    },
  };

  return (
    <>
      {spec.kind === "select" ? (
        <select
          ref={ref}
          value={text}
          onChange={(e) => setText(e.target.value)}
          className={inputClass}
          {...common}
        >
          {(spec.options?.(row) ?? []).map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      ) : (
        <input
          ref={ref}
          type={spec.kind === "date" ? "date" : "text"}
          inputMode={
            spec.kind === "money"
              ? "decimal"
              : spec.kind === "number"
                ? "numeric"
                : undefined
          }
          maxLength={spec.maxLength}
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            setError(null);
          }}
          className={cn(
            inputClass,
            (spec.kind === "money" || spec.kind === "number") &&
              "tabular text-right",
          )}
          {...common}
        />
      )}
      {error ? (
        <span
          id={errorId}
          role="alert"
          className="absolute left-0 top-full z-10 mt-1 whitespace-nowrap rounded-md bg-destructive px-2 py-1 text-xs text-destructive-foreground shadow-e2"
        >
          {error}
        </span>
      ) : null}
    </>
  );
}
