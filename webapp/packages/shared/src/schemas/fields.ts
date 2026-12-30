import { z } from "zod";
import {
  isUserError,
  MAX_AMOUNT,
  readAmount,
  readIsoDay,
  readText,
  userError,
} from "../core/validation";
import { isVariant, type Variant } from "../trade/variants";

/** Runs a legacy validator inside zod so API errors carry the legacy user messages. */
function legacy<I extends z.ZodType, O>(
  input: I,
  parse: (value: z.output<I>) => O,
) {
  return input.transform((value, ctx): O => {
    try {
      return parse(value);
    } catch (error) {
      if (!isUserError(error)) throw error;
      ctx.addIssue({ code: "custom", message: error.message, input: value });
      return z.NEVER;
    }
  });
}

const numberOrString = (label: string) =>
  z.union([z.number(), z.string()], {
    error: (iss) =>
      iss.input === undefined || iss.input === null
        ? label + " is required."
        : label + " must be a number of 0 or more.",
  });

const optionalNumberOrString = (label: string) =>
  z
    .union([z.number(), z.string(), z.null()], {
      error: label + " must be a number of 0 or more.",
    })
    .optional();

/** Required trimmed text, 1..max characters. */
export const requiredText = (label: string, max: number) =>
  legacy(z.string({ error: label + " is invalid." }).nullish(), (v) =>
    readText(v, label, max, true),
  );

/** Optional trimmed text; '' when blank. */
export const optionalText = (label: string, max: number) =>
  legacy(z.string({ error: label + " is invalid." }).nullish(), (v) =>
    readText(v, label, max, false),
  );

/** Optional trimmed text; null when blank. */
export const nullableText = (label: string, max: number) =>
  legacy(
    z.string({ error: label + " is invalid." }).nullish(),
    (v) => readText(v, label, max, false) || null,
  );

/** Required amount 0..MAX_AMOUNT (number or decimal string). */
export const money = (label: string) =>
  legacy(numberOrString(label), (v) => readAmount(v, label, true));

/** Optional amount 0..MAX_AMOUNT; null when blank. */
export const optionalMoney = (label: string) =>
  legacy(optionalNumberOrString(label), (v) => readAmount(v, label, false));

/** Whole quantity 1..MAX_AMOUNT (D2). */
export const quantity = (label: string) =>
  legacy(numberOrString(label), (v) => {
    const n = readAmount(v, label, true);
    if (n <= 0) throw userError(label + " must be more than 0.");
    if (!Number.isInteger(n))
      throw userError(label + " must be a whole number.");
    return n;
  });

/** Optional "YYYY-MM-DD"; null when blank (the server uses today in APP_TIMEZONE). */
export const optionalIsoDay = (label: string) =>
  legacy(
    z.string({ error: label + " must be a date (YYYY-MM-DD)." }).nullish(),
    (v) => readIsoDay(v, label) || null,
  );

/** Required "YYYY-MM-DD". */
export const isoDay = (label: string) =>
  legacy(z.string({ error: label + " must be a date (YYYY-MM-DD)." }), (v) => {
    const day = readIsoDay(v, label);
    if (!day) throw userError(label + " is required.");
    return day;
  });

/** Variant name; blank means Normal. */
export const variantField = legacy(
  z.string({ error: "Unknown variant." }).nullish(),
  (v): Variant => {
    const text = readText(v, "Variant", 200, false) || "Normal";
    if (!isVariant(text)) throw userError("Unknown variant.");
    return text;
  },
);

export const idSchema = z.uuid({ error: "Invalid id." });

/** Query-string flag: "true"/"1" are on, anything else absent is off. */
export const queryFlag = z
  .enum(["true", "false", "1", "0"], { error: "Must be true or false." })
  .optional()
  .transform((v) => v === "true" || v === "1");

/** Optional query-string day filter. */
export const queryDay = (label: string) =>
  legacy(z.string().optional(), (v) => readIsoDay(v, label) || undefined);

/** Optional query-string search text (trimmed, max 200); undefined when blank. */
export const querySearch = legacy(
  z.string().optional(),
  (v) => readText(v, "Search text", 200, false) || undefined,
);

// Response-side primitives: the API serializes numeric columns as JS numbers and timestamps as ISO strings.
/** A unit amount (price, cost) 0..MAX_AMOUNT. */
export const amountValue = z.number().min(0).max(MAX_AMOUNT);
/** A non-negative total (qty × price can exceed MAX_AMOUNT). */
export const totalValue = z.number().min(0);
/** Stock, P&L, margins: may be negative. */
export const signedNumber = z.number();
export const quantityValue = z.number().int();
export const timestamp = z.iso.datetime({ offset: true });
export const dayValue = z.iso.date();
