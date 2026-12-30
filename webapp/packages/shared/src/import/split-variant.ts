import { VARIANTS, type Variant } from "../trade/variants";

export interface NameAndVariant {
  name: string;
  variant: Variant;
}

// "Normal" is never split off: `X (Normal)` would merge into `X`, while the sheet kept them apart.
const SPLITTABLE: readonly Variant[] = VARIANTS.filter((v) => v !== "Normal");

/**
 * Splits a trailing ` (Variant)` off a product cell, as the sheet's `Name (Holofoil)` cells store it
 * (same suffix rule as `cleanSeedText`). Only trade variants split, so the display name and its
 * `name_key` stay identical to the sheet's product name.
 */
export function splitVariant(value: string, enabled = true): NameAndVariant {
  const text = value.trim();
  if (enabled && text.endsWith(")")) {
    const open = text.lastIndexOf(" (");
    if (open > 0) {
      const suffix = text
        .slice(open + 2, -1)
        .trim()
        .toLowerCase();
      const variant = SPLITTABLE.find((v) => v.toLowerCase() === suffix);
      const name = text.slice(0, open).trim();
      if (variant && name) return { name, variant };
    }
  }
  return { name: text, variant: "Normal" };
}
