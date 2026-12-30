export const VARIANTS = [
  "Normal",
  "Reverse Holo",
  "Holofoil",
  "Poké Ball",
  "Master Ball",
] as const;
export type Variant = (typeof VARIANTS)[number];

export function isVariant(value: unknown): value is Variant {
  return (
    typeof value === "string" && (VARIANTS as readonly string[]).includes(value)
  );
}

/** Display name: `Name (Variant)` unless the variant is Normal (matches products.display_name). */
export function displayName(name: string, variant: Variant | string): string {
  return variant && variant !== "Normal" ? name + " (" + variant + ")" : name;
}
