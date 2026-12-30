import {
  formatMoney,
  formatPercent,
  formatQty,
  formatSignedMoney,
} from "@/lib/format";
import { cn } from "@/lib/utils";

interface MoneyProps {
  value: number | null | undefined;
  /** Colors gains/losses; the sign always carries the meaning too. */
  signed?: boolean;
  className?: string;
}

export function Money({ value, signed, className }: MoneyProps) {
  const tone =
    signed && typeof value === "number"
      ? value < 0
        ? "text-loss"
        : value > 0
          ? "text-gain"
          : null
      : typeof value === "number" && value < 0
        ? "text-loss"
        : null;
  return (
    <span className={cn("tabular whitespace-nowrap", tone, className)}>
      {signed ? formatSignedMoney(value) : formatMoney(value)}
    </span>
  );
}

export function Qty({
  value,
  className,
}: {
  value: number | null | undefined;
  className?: string;
}) {
  return (
    <span
      className={cn(
        "tabular whitespace-nowrap",
        typeof value === "number" && value < 0 && "text-loss",
        className,
      )}
    >
      {formatQty(value)}
    </span>
  );
}

export function PercentText({
  value,
  digits = 1,
  signed,
  className,
}: {
  value: number | null | undefined;
  digits?: number;
  signed?: boolean;
  className?: string;
}) {
  const tone =
    signed && typeof value === "number"
      ? value < 0
        ? "text-loss"
        : value > 0
          ? "text-gain"
          : null
      : null;
  return (
    <span className={cn("tabular whitespace-nowrap", tone, className)}>
      {formatPercent(value, digits)}
    </span>
  );
}
