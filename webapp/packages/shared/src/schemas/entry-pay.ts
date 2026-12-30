import { z } from "zod";
import { dayValue, isoDay, timestamp } from "./fields";

const payAmount = z
  .number()
  .min(0)
  .max(999_999_999_999.99)
  .refine(
    (amount) => Math.round(amount * 100) / 100 === amount,
    "Use at most two decimal places.",
  );
export const entryPayCurrencySchema = z.enum(["VND", "USD"]);
export type EntryPayCurrency = z.infer<typeof entryPayCurrencySchema>;
/** For new users, unless ENTRY_PAY_DEFAULT_CURRENCY names another. */
export const DEFAULT_ENTRY_PAY_CURRENCY: EntryPayCurrency = "USD";

function currencyAmount(value: number, currency: EntryPayCurrency): boolean {
  return currency === "USD" || Number.isInteger(value);
}

export const entryPaySummarySchema = z.object({
  userId: z.uuid(),
  displayName: z.string(),
  email: z.string(),
  entryCount: z.number().int().min(0),
  rate: payAmount,
  currency: entryPayCurrencySchema,
  owed: z.number().min(0),
  paid: z.number().min(0),
  remaining: z.number(),
});
export type EntryPaySummary = z.infer<typeof entryPaySummarySchema>;
export const entryPaySummaryListSchema = z.array(entryPaySummarySchema);

export const entryPaymentSchema = z.object({
  id: z.uuid(),
  userId: z.uuid(),
  paidOn: dayValue,
  amount: payAmount.refine(
    (amount) => amount > 0,
    "Amount must be more than 0.",
  ),
  currency: entryPayCurrencySchema,
  createdAt: timestamp,
});
export type EntryPayment = z.infer<typeof entryPaymentSchema>;
export const entryPaymentListSchema = z.array(entryPaymentSchema);

export const setEntryPayRateSchema = z
  .object({ rate: payAmount, currency: entryPayCurrencySchema })
  .refine(({ rate, currency }) => currencyAmount(rate, currency), {
    path: ["rate"],
    message: "VND rates must be whole numbers.",
  });
export const saveEntryPaymentSchema = z.object({
  paidOn: isoDay("Payment date"),
  amount: payAmount.refine(
    (amount) => amount > 0,
    "Amount must be more than 0.",
  ),
});
