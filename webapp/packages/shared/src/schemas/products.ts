import { z } from "zod";
import { isObject } from "../core/text";
import { MAX_TEXT_LENGTH } from "../core/validation";
import { CARD_ID_RE } from "../pokewallet/urls";
import { VARIANTS } from "../trade/variants";
import { pageQuery, sortParam } from "./common";
import {
  amountValue,
  idSchema,
  nullableText,
  optionalMoney,
  queryFlag,
  querySearch,
  requiredText,
  timestamp,
  variantField,
} from "./fields";

export const PRODUCT_KINDS = ["card", "sealed"] as const;
export const productKindSchema = z.enum(PRODUCT_KINDS, {
  error: "Product type must be card or sealed.",
});
export type ProductKind = z.infer<typeof productKindSchema>;

export const PRODUCT_SOURCES = [
  "manual",
  "catalog",
  "pokewallet",
  "import",
] as const;
export const productSourceSchema = z.enum(PRODUCT_SOURCES);

export const variantSchema = z.enum(VARIANTS);

const pokewalletCardIdField = z
  .string({ error: "Invalid card id." })
  .trim()
  .regex(CARD_ID_RE, "Invalid card id.")
  .nullish()
  .transform((v) => v ?? null);

/** Fields that identify and describe a product; find-or-create matches on the normalized display name. */
export const productDraftSchema = z.object({
  name: requiredText("Product name", MAX_TEXT_LENGTH),
  variant: variantField,
  category: nullableText("Category", MAX_TEXT_LENGTH),
  kind: productKindSchema.default("card"),
  setName: nullableText("Set", MAX_TEXT_LENGTH),
  cardNumber: nullableText("Card number", 50),
  rarity: nullableText("Rarity", 100),
  pokewalletCardId: pokewalletCardIdField,
  marketPrice: optionalMoney("Market price"),
});
export type ProductDraftInput = z.input<typeof productDraftSchema>;
export type ProductDraft = z.output<typeof productDraftSchema>;

export const productIdRefSchema = z.object({
  id: z.uuid({ error: "Invalid product." }),
});

export type ProductRefInput =
  | z.input<typeof productIdRefSchema>
  | ProductDraftInput;
export type ProductRef = z.output<typeof productIdRefSchema> | ProductDraft;

/**
 * `{id}` of an existing product, or a draft to find or create. Dispatches on `id` (rather than z.union)
 * so draft errors keep their own messages instead of a generic union error.
 */
export const productRefSchema = z
  .custom<ProductRefInput>(isObject, {
    error: "Choose a product or enter a product name.",
  })
  .transform((value, ctx): ProductRef => {
    const result =
      "id" in value
        ? productIdRefSchema.safeParse(value)
        : productDraftSchema.safeParse(value);
    if (result.success) return result.data;
    for (const issue of result.error.issues) {
      ctx.addIssue({
        code: "custom",
        message: issue.message,
        path: issue.path,
        input: value,
      });
    }
    return z.NEVER;
  });

export const productSchema = z.object({
  id: idSchema,
  name: z.string(),
  variant: variantSchema,
  displayName: z.string(),
  category: z.string().nullable(),
  kind: productKindSchema,
  source: productSourceSchema,
  setName: z.string().nullable(),
  cardNumber: z.string().nullable(),
  rarity: z.string().nullable(),
  pokewalletCardId: z.string().nullable(),
  mergedIntoId: z.uuid().nullable(),
  pokewalletExcludedAt: timestamp.nullable(),
  marketPrice: amountValue.nullable(),
  marketPriceAt: timestamp.nullable(),
  lowStockThreshold: z.number().int().min(0),
  archivedAt: timestamp.nullable(),
  needsAttention: z.boolean(),
  createdAt: timestamp,
  updatedAt: timestamp,
});
export type Product = z.infer<typeof productSchema>;

/** Compact product embedded in transactions, conversions and inventory rows. */
export const productSummarySchema = productSchema.pick({
  id: true,
  name: true,
  variant: true,
  displayName: true,
  category: true,
  kind: true,
  setName: true,
  cardNumber: true,
  pokewalletCardId: true,
});
export type ProductSummary = z.infer<typeof productSummarySchema>;

// GET /products
export const PRODUCT_SORT_FIELDS = [
  "displayName",
  "category",
  "createdAt",
  "updatedAt",
  "marketPrice",
] as const;
export const productListQuerySchema = z.object({
  ...pageQuery,
  sort: sortParam(PRODUCT_SORT_FIELDS),
  q: querySearch,
  kind: productKindSchema.optional(),
  pokewalletLink: z.enum(["all", "linked", "unlinked"]).optional(),
  category: querySearch,
  needsAttention: queryFlag,
  includeArchived: queryFlag,
});
export type ProductListQuery = z.input<typeof productListQuerySchema>;
export const productListResponseSchema = z.array(productSchema);

// GET /products/categories
export const productCategoriesResponseSchema = z.array(z.string());

// POST /products → 201 Product
export const createProductRequestSchema = productDraftSchema;
export const createProductResponseSchema = productSchema;

// PATCH /products/:id → Product
export const updateProductRequestSchema = z.object({
  name: requiredText("Product name", MAX_TEXT_LENGTH).optional(),
  variant: variantField.optional(),
  category: nullableText("Category", MAX_TEXT_LENGTH).optional(),
  kind: productKindSchema.optional(),
  setName: nullableText("Set", MAX_TEXT_LENGTH).optional(),
  cardNumber: nullableText("Card number", 50).optional(),
  rarity: nullableText("Rarity", 100).optional(),
  pokewalletCardId: pokewalletCardIdField.optional(),
  marketPrice: optionalMoney("Market price").optional(),
  lowStockThreshold: z
    .number({
      error: "Low stock threshold must be a whole number of 0 or more.",
    })
    .int("Low stock threshold must be a whole number of 0 or more.")
    .min(0, "Low stock threshold must be a whole number of 0 or more.")
    .max(1e9, "Low stock threshold must be 1000000000 or less.")
    .optional(),
  archived: z.boolean({ error: "Archived must be true or false." }).optional(),
});
export type UpdateProductRequest = z.input<typeof updateProductRequestSchema>;
export const updateProductResponseSchema = productSchema;

export const productLinkRequestSchema = z.object({
  cardId: z.string().trim().regex(CARD_ID_RE, "Invalid card id."),
});
export const productLinkConfirmRequestSchema = productLinkRequestSchema.extend({
  impactHash: z.string().regex(/^[a-f0-9]{64}$/),
});
export const productLinkPreviewSchema = z.object({
  productId: idSchema,
  cardId: z.string(),
  name: z.string(),
  variant: variantSchema,
  transactionCount: z.number().int().nonnegative(),
  conversionInputCount: z.number().int().nonnegative(),
  conversionOutputCount: z.number().int().nonnegative(),
  collisionProductIds: z.array(idSchema),
  mergeProducts: z.array(
    z.object({
      productId: idSchema,
      displayName: z.string(),
      transactionCount: z.number().int().nonnegative(),
      conversionInputCount: z.number().int().nonnegative(),
      conversionOutputCount: z.number().int().nonnegative(),
    }),
  ),
  impactHash: z.string().regex(/^[a-f0-9]{64}$/),
});
export type ProductLinkPreview = z.infer<typeof productLinkPreviewSchema>;
export const productMergePreviewRequestSchema = z.object({
  sourceProductId: idSchema,
  targetProductId: idSchema,
});
export const productMergeConfirmRequestSchema =
  productMergePreviewRequestSchema.extend({
    impactHash: z.string().regex(/^[a-f0-9]{64}$/),
  });
export const productMergePreviewSchema = z.object({
  sourceProductId: idSchema,
  targetProductId: idSchema,
  transactionCount: z.number().int().nonnegative(),
  conversionInputCount: z.number().int().nonnegative(),
  conversionOutputCount: z.number().int().nonnegative(),
  impactHash: z.string().regex(/^[a-f0-9]{64}$/),
});
export const productMergeSchema = z.object({
  id: idSchema,
  sourceProductId: idSchema.nullable(),
  targetProductId: idSchema,
  createdAt: timestamp,
  undoneAt: timestamp.nullable(),
  groupId: idSchema.nullable(),
});
export type ProductMerge = z.infer<typeof productMergeSchema>;
export const productMergeListResponseSchema = z.array(productMergeSchema);
export const productMergeResponseSchema = productMergeSchema;

/** Most products one merge can combine. */
export const MAX_MERGE_GROUP_PRODUCTS = 10;
const impactHashField = z.string().regex(/^[a-f0-9]{64}$/);

/**
 * The Final Product of a multi-product merge: a PokeWallet card, or a name and set typed by hand. `variant` is required
 * when the merged products have different variants; products that share a variant keep it, and a different one is refused.
 */
export const productMergeGroupFinalSchema = z.discriminatedUnion(
  "source",
  [
    z.object({
      source: z.literal("pokewallet"),
      cardId: z.string().trim().regex(CARD_ID_RE, "Invalid card id."),
      variant: variantSchema.optional(),
    }),
    z.object({
      source: z.literal("manual"),
      name: requiredText("Product name", MAX_TEXT_LENGTH),
      setName: nullableText("Set", MAX_TEXT_LENGTH),
      variant: variantSchema.optional(),
    }),
  ],
  { error: "Choose a PokeWallet card or enter a product name." },
);
export type ProductMergeGroupFinal = z.input<
  typeof productMergeGroupFinalSchema
>;

export const productMergeGroupPreviewRequestSchema = z.object({
  productIds: z
    .array(idSchema)
    .min(2, "Choose at least 2 products to merge.")
    .max(
      MAX_MERGE_GROUP_PRODUCTS,
      `Merge at most ${MAX_MERGE_GROUP_PRODUCTS} products at a time.`,
    )
    .refine(
      (ids) => new Set(ids).size === ids.length,
      "Each product can appear only once.",
    ),
  final: productMergeGroupFinalSchema,
});
export type ProductMergeGroupPreviewRequest = z.input<
  typeof productMergeGroupPreviewRequestSchema
>;
export const productMergeGroupConfirmRequestSchema =
  productMergeGroupPreviewRequestSchema.extend({ impactHash: impactHashField });

export const productMergeGroupPreviewSchema = z.object({
  survivorProductId: idSchema,
  finalName: z.string(),
  finalDisplayName: z.string(),
  finalSetName: z.string().nullable(),
  variant: variantSchema,
  products: z.array(
    z.object({
      productId: idSchema,
      displayName: z.string(),
      setName: z.string().nullable(),
      pokewalletCardId: z.string().nullable(),
      transactionCount: z.number().int().nonnegative(),
      conversionInputCount: z.number().int().nonnegative(),
      conversionOutputCount: z.number().int().nonnegative(),
    }),
  ),
  warnings: z.array(z.string()),
  impactHash: impactHashField,
});
export type ProductMergeGroupPreview = z.infer<
  typeof productMergeGroupPreviewSchema
>;

export const productMergeGroupResponseSchema = z.object({
  groupId: idSchema,
  product: productSchema,
});

export const productReviewQuerySchema = z.object({
  q: querySearch.optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});
export const productReviewRowSchema = z.object({
  product: productSchema,
  inStock: z.number(),
  transactionCount: z.number().int().nonnegative(),
  conversionInputCount: z.number().int().nonnegative(),
  conversionOutputCount: z.number().int().nonnegative(),
  movementCount: z.number().int().nonnegative(),
});
export const productReviewResponseSchema = z.object({
  rows: z.array(productReviewRowSchema),
  page: z.number().int(),
  pageSize: z.number().int(),
  total: z.number().int(),
});
export type ProductReviewRow = z.infer<typeof productReviewRowSchema>;
export const productExclusionRequestSchema = z.object({
  excluded: z.boolean(),
});
