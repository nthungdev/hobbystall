import { isObject } from "../core/text";
import {
  MAX_NOTE_LENGTH,
  MAX_TEXT_LENGTH,
  readAmount,
  readIsoDay,
  readText,
  userError,
} from "../core/validation";

/** D3: the sheet allowed 3 targets; the web app allows 20. */
export const MAX_CONVERSION_TARGETS = 20;

export interface ValidConversionTarget {
  toProduct: string;
  toQty: number;
  costTransferred: number;
}

export interface ValidConversion {
  date: string;
  fromProduct: string;
  fromQty: number;
  note: string;
  targets: ValidConversionTarget[];
}

/** Required amount that must be more than 0. */
export function positiveQuantity(value: unknown, label: string): number {
  const qty = readAmount(value, label, true);
  if (qty <= 0) throw userError(label + " must be more than 0.");
  return qty;
}

/** Validates a raw name-based conversion (legacy form shape); throws user errors with the legacy messages. */
export function validateConversion(data: unknown): ValidConversion {
  if (!isObject(data)) throw userError("Invalid conversion.");
  const targets = data.targets;
  if (!Array.isArray(targets) || targets.length === 0)
    throw userError("Add at least 1 target product.");
  if (targets.length > MAX_CONVERSION_TARGETS) {
    throw userError(
      "At most " + MAX_CONVERSION_TARGETS + " target products are allowed.",
    );
  }
  const date = readIsoDay(data.date, "Date");
  const fromProduct = readText(
    data.fromProduct,
    "From product",
    MAX_TEXT_LENGTH,
    true,
  );
  const fromQty = positiveQuantity(data.fromQty, "From quantity");
  return {
    date,
    fromProduct,
    fromQty,
    note: readText(data.note, "Note", MAX_NOTE_LENGTH, false),
    targets: targets.map((target: unknown, i): ValidConversionTarget => {
      const label = "Target " + (i + 1) + " ";
      if (!isObject(target)) throw userError(label + "is invalid.");
      const cost = readAmount(
        target.costTransferred,
        label + "cost transferred",
        false,
      );
      return {
        toProduct: readText(
          target.toProduct,
          label + "product name",
          MAX_TEXT_LENGTH,
          true,
        ),
        toQty: positiveQuantity(target.toQty, label + "quantity"),
        costTransferred: cost === null ? 0 : cost,
      };
    }),
  };
}
