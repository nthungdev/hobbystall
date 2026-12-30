import {
  AUTH_MESSAGES,
  attentionRequestSchema,
  createProductRequestSchema,
  idParamSchema,
  productExclusionRequestSchema,
  productLinkConfirmRequestSchema,
  productLinkRequestSchema,
  productListQuerySchema,
  productMergeConfirmRequestSchema,
  productMergeGroupConfirmRequestSchema,
  productMergeGroupPreviewRequestSchema,
  productMergePreviewRequestSchema,
  productReviewQuerySchema,
  updateProductRequestSchema,
  type Variant,
} from "@hobbystall/shared";
import { type Context, Hono } from "hono";
import { type AppEnv, currentUser, serviceCtx } from "../context";
import { AppError } from "../lib/errors";
import { created, ok, parseJson, parseParams, parseQuery } from "../lib/http";
import { requireRole } from "../middleware/require-role";
import {
  confirmProductLink,
  previewProductLink,
} from "../services/product-linking";
import {
  confirmProductMergeGroup,
  type MergeGroupFinal,
  previewProductMergeGroup,
} from "../services/product-merge-groups";
import {
  listProductMerges,
  mergeProducts,
  previewProductMerge,
  undoProductMerge,
} from "../services/product-merges";
import {
  listProductReview,
  setProductExcluded,
} from "../services/product-review";
import {
  countUnresolvedProducts,
  createProduct,
  getProduct,
  listCategories,
  listProducts,
  serializeProduct,
  setProductAttention,
  updateProduct,
} from "../services/products";

type MergeGroupFinalRequest =
  | { source: "pokewallet"; cardId: string; variant?: Variant }
  | {
      source: "manual";
      name: string;
      setName: string | null;
      variant?: Variant;
    };

/** Fetches the Final Product's PokeWallet card so the service reads its name, set and price. */
async function resolveMergeFinal(
  c: Context<AppEnv>,
  final: MergeGroupFinalRequest,
): Promise<MergeGroupFinal> {
  if (final.source === "manual") return final;
  return {
    source: "pokewallet",
    card: (await c.get("app").pokewallet.card(final.cardId, "en")).data,
    variant: final.variant,
  };
}

export const productsRoutes = new Hono<AppEnv>()
  .post("/:id/pokewallet-link/preview", requireRole("editor"), async (c) => {
    const { id } = parseParams(c, idParamSchema);
    const body = await parseJson(c, productLinkRequestSchema);
    const card = (await c.get("app").pokewallet.card(body.cardId, "en")).data;
    return ok(c, await previewProductLink(c.get("db"), id, card));
  })
  .post("/:id/pokewallet-link/confirm", requireRole("editor"), async (c) => {
    const { id } = parseParams(c, idParamSchema);
    const body = await parseJson(c, productLinkConfirmRequestSchema);
    const card = (await c.get("app").pokewallet.card(body.cardId, "en")).data;
    return ok(
      c,
      await c
        .get("db")
        .transaction((tx) =>
          confirmProductLink(tx, id, card, body.impactHash, serviceCtx(c)),
        ),
    );
  })
  .get("/review", requireRole("admin"), async (c) => {
    const query = parseQuery(c, productReviewQuerySchema);
    return ok(
      c,
      await listProductReview(c.get("db"), query.q, query.page, query.pageSize),
    );
  })
  .patch("/:id/exclusion", requireRole("admin"), async (c) => {
    const { id } = parseParams(c, idParamSchema);
    const body = await parseJson(c, productExclusionRequestSchema);
    const product = await c
      .get("db")
      .transaction((tx) =>
        setProductExcluded(tx, id, body.excluded, serviceCtx(c)),
      );
    if (!product) throw new AppError("NOT_FOUND", "Product not found.");
    return ok(c, product);
  })
  .get("/merges", requireRole("admin"), async (c) =>
    ok(c, await listProductMerges(c.get("db"))),
  )
  .post("/merge/preview", requireRole("admin"), async (c) => {
    const body = await parseJson(c, productMergePreviewRequestSchema);
    return ok(
      c,
      await previewProductMerge(
        c.get("db"),
        body.sourceProductId,
        body.targetProductId,
      ),
    );
  })
  .post("/merge", requireRole("admin"), async (c) => {
    const body = await parseJson(c, productMergeConfirmRequestSchema);
    return ok(
      c,
      await c
        .get("db")
        .transaction((tx) =>
          mergeProducts(
            tx,
            body.sourceProductId,
            body.targetProductId,
            body.impactHash,
            serviceCtx(c),
          ),
        ),
    );
  })
  .post("/merge-group/preview", requireRole("admin"), async (c) => {
    const body = await parseJson(c, productMergeGroupPreviewRequestSchema);
    return ok(
      c,
      await previewProductMergeGroup(
        c.get("db"),
        body.productIds,
        await resolveMergeFinal(c, body.final),
      ),
    );
  })
  .post("/merge-group", requireRole("admin"), async (c) => {
    const body = await parseJson(c, productMergeGroupConfirmRequestSchema);
    const final = await resolveMergeFinal(c, body.final);
    return ok(
      c,
      await c
        .get("db")
        .transaction((tx) =>
          confirmProductMergeGroup(
            tx,
            body.productIds,
            final,
            body.impactHash,
            serviceCtx(c),
          ),
        ),
    );
  })
  .post("/merges/:id/undo", requireRole("admin"), async (c) => {
    const { id } = parseParams(c, idParamSchema);
    return ok(
      c,
      await c
        .get("db")
        .transaction((tx) => undoProductMerge(tx, id, serviceCtx(c))),
    );
  })
  .get("/", requireRole("viewer"), async (c) => {
    const query = parseQuery(c, productListQuerySchema);
    const [page, unresolvedCount] = await Promise.all([
      listProducts(c.get("db"), query),
      currentUser(c).role === "admin"
        ? countUnresolvedProducts(c.get("db"))
        : undefined,
    ]);
    return ok(c, page.rows, {
      page: query.page,
      pageSize: query.pageSize,
      total: page.total,
      unresolvedCount,
    });
  })
  .get("/categories", requireRole("viewer"), async (c) =>
    ok(c, await listCategories(c.get("db"))),
  )
  .get("/:id", requireRole("viewer"), async (c) => {
    const { id } = parseParams(c, idParamSchema);
    return ok(c, serializeProduct(await getProduct(c.get("db"), id)));
  })
  .post("/", requireRole("editor"), async (c) => {
    const body = await parseJson(c, createProductRequestSchema);
    return created(
      c,
      await c
        .get("db")
        .transaction((tx) => createProduct(tx, body, serviceCtx(c))),
    );
  })
  .patch("/:id/attention", requireRole("editor"), async (c) => {
    const { id } = parseParams(c, idParamSchema);
    const body = await parseJson(c, attentionRequestSchema);
    if (!body.needsAttention && currentUser(c).role !== "admin")
      throw new AppError("FORBIDDEN", AUTH_MESSAGES.forbidden);
    return ok(
      c,
      await c
        .get("db")
        .transaction((tx) =>
          setProductAttention(tx, id, body.needsAttention, serviceCtx(c)),
        ),
    );
  })
  .patch("/:id", requireRole("editor"), async (c) => {
    const { id } = parseParams(c, idParamSchema);
    const body = await parseJson(c, updateProductRequestSchema);
    return ok(
      c,
      await c
        .get("db")
        .transaction((tx) => updateProduct(tx, id, body, serviceCtx(c))),
    );
  });
