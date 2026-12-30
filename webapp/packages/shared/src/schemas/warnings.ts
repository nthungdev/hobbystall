import { z } from "zod";
import { idSchema } from "./fields";

/** D4: overselling or over-converting is allowed but reported. */
export const negativeStockWarningSchema = z.object({
  code: z.literal("NEGATIVE_STOCK"),
  message: z.string(),
  productId: idSchema,
  stockAfter: z.number().int(),
});
export const warningSchema = z.discriminatedUnion("code", [
  negativeStockWarningSchema,
]);
export type Warning = z.infer<typeof warningSchema>;

/** "Only N in stock. Inventory will go negative." */
export function negativeStockMessage(inStockBefore: number): string {
  return "Only " + inStockBefore + " in stock. Inventory will go negative.";
}
