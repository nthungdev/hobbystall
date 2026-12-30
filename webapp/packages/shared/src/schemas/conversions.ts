import { z } from "zod";
import { MAX_NOTE_LENGTH } from "../core/validation";
import { MAX_CONVERSION_TARGETS } from "../inventory/validate-conversion";
import {
  idParamSchema,
  pageQuery,
  sortParam,
  userRefSchema,
  voidStateShape,
} from "./common";
import {
  amountValue,
  dayValue,
  optionalIsoDay,
  optionalMoney,
  optionalText,
  quantity,
  queryDay,
  queryFlag,
  querySearch,
  timestamp,
} from "./fields";
import { productRefSchema, productSummarySchema } from "./products";
import { warningSchema } from "./warnings";

const amountInput = z.union([z.number(), z.string(), z.null()]).optional();

/** Amounts are checked per line afterwards so messages can name the line ("Target 2 quantity …"). */
const targetInputSchema = z.object(
  {
    product: productRefSchema,
    toQty: amountInput,
    costTransferred: amountInput,
  },
  { error: "Target is invalid." },
);

const targetSchemaFor = (index: number) => {
  const label = "Target " + (index + 1) + " ";
  return z.object({
    toQty: quantity(label + "quantity"),
    costTransferred: optionalMoney(label + "cost transferred").transform(
      (v) => v ?? 0,
    ),
  });
};
type ConversionTarget = z.output<ReturnType<typeof targetSchemaFor>> & {
  product: z.output<typeof productRefSchema>;
};

const targetsSchema = z
  .array(targetInputSchema, { error: "Add at least 1 target product." })
  .min(1, "Add at least 1 target product.")
  .max(
    MAX_CONVERSION_TARGETS,
    "At most " + MAX_CONVERSION_TARGETS + " target products are allowed.",
  )
  .transform((targets, ctx): ConversionTarget[] => {
    const out: ConversionTarget[] = [];
    targets.forEach((target, i) => {
      const result = targetSchemaFor(i).safeParse(target);
      if (result.success) {
        out.push({ product: target.product, ...result.data });
        return;
      }
      for (const issue of result.error.issues) {
        ctx.addIssue({
          code: "custom",
          message: issue.message,
          path: [i, ...issue.path],
          input: target,
        });
      }
    });
    return out.length === targets.length ? out : z.NEVER;
  });

// POST /conversions
export const createConversionRequestSchema = z
  .object({
    date: optionalIsoDay("Date"),
    fromProduct: productRefSchema,
    fromQty: quantity("From quantity"),
    note: optionalText("Note", MAX_NOTE_LENGTH),
    targets: targetsSchema,
  })
  .superRefine((value, ctx) => {
    const fromId = "id" in value.fromProduct ? value.fromProduct.id : null;
    value.targets.forEach((target, i) => {
      if (fromId && "id" in target.product && target.product.id === fromId) {
        ctx.addIssue({
          code: "custom",
          message: "Target " + (i + 1) + " must be a different product.",
          path: ["targets", i, "product"],
        });
      }
    });
  });
export type CreateConversionRequestInput = z.input<
  typeof createConversionRequestSchema
>;
export type CreateConversionRequest = z.output<
  typeof createConversionRequestSchema
>;

export const conversionLineSchema = z.object({
  id: z.uuid(),
  lineNo: z.number().int().min(1).max(MAX_CONVERSION_TARGETS),
  product: productSummarySchema,
  originalProductName: z.string().nullable(),
  originalProductSetName: z.string().nullable(),
  toQty: z.number().int().min(1),
  costTransferred: amountValue,
  unitCostAfter: z.number().min(0),
});
export type ConversionLine = z.infer<typeof conversionLineSchema>;

export const conversionSchema = z.object({
  id: z.uuid(),
  occurredOn: dayValue,
  fromProduct: productSummarySchema,
  originalFromProductName: z.string().nullable(),
  originalFromProductSetName: z.string().nullable(),
  fromQty: z.number().int().min(1),
  note: z.string(),
  lines: z.array(conversionLineSchema).min(1),
  createdBy: userRefSchema.nullable(),
  createdAt: timestamp,
  ...voidStateShape,
  sourceRow: z.number().int().nullable(),
});
export type Conversion = z.infer<typeof conversionSchema>;

export const createConversionResponseSchema = z.object({
  conversion: conversionSchema,
  warnings: z.array(warningSchema).optional(),
});
export type CreateConversionResponse = z.infer<
  typeof createConversionResponseSchema
>;

// GET /conversions
export const CONVERSION_SORT_FIELDS = [
  "occurredOn",
  "createdAt",
  "fromProduct",
  "fromQty",
] as const;
export const conversionListQuerySchema = z.object({
  ...pageQuery,
  sort: sortParam(CONVERSION_SORT_FIELDS),
  from: queryDay("From"),
  to: queryDay("To"),
  productId: z.uuid({ error: "Invalid product." }).optional(),
  q: querySearch,
  includeVoided: queryFlag,
});
export type ConversionListQuery = z.input<typeof conversionListQuerySchema>;
export const conversionListResponseSchema = z.array(conversionSchema);

// GET /conversions/:id
export const conversionParamsSchema = idParamSchema;
export const conversionResponseSchema = conversionSchema;

// POST /conversions/:id/void · /unvoid (body: voidRequestSchema)
export const voidConversionResponseSchema = conversionSchema;
export const unvoidConversionResponseSchema = conversionSchema;
