import type { z } from "zod";
import { auditListQuerySchema, auditListResponseSchema } from "./audit";
import {
  adminUserSchema,
  createUserRequestSchema,
  meResponseSchema,
  updateUserRequestSchema,
  userListResponseSchema,
} from "./auth";
import {
  attentionRequestSchema,
  idParamSchema,
  okSchema,
  pageQuerySchema,
  type Role,
} from "./common";
import {
  conversionListQuerySchema,
  conversionListResponseSchema,
  conversionResponseSchema,
  createConversionRequestSchema,
  createConversionResponseSchema,
  unvoidConversionResponseSchema,
  voidConversionResponseSchema,
} from "./conversions";
import {
  counterpartyListQuerySchema,
  counterpartyListResponseSchema,
  createCounterpartyRequestSchema,
  createCounterpartyResponseSchema,
  updateCounterpartyRequestSchema,
  updateCounterpartyResponseSchema,
} from "./counterparties";
import {
  dashboardSummaryQuerySchema,
  dashboardSummaryResponseSchema,
  dashboardTimeseriesQuerySchema,
  dashboardTimeseriesResponseSchema,
  dashboardTopProductsQuerySchema,
  dashboardTopProductsResponseSchema,
} from "./dashboard";
import {
  entryPaymentListSchema,
  entryPaymentSchema,
  entryPaySummaryListSchema,
  entryPaySummarySchema,
  saveEntryPaymentSchema,
  setEntryPayRateSchema,
} from "./entry-pay";
import { exportParamsSchema } from "./exports";
import { healthResponseSchema, readyResponseSchema } from "./health";
import {
  commitImportRequestSchema,
  commitImportResponseSchema,
  createImportFieldsSchema,
  createImportResponseSchema,
  importDetailResponseSchema,
  importListQuerySchema,
  importListResponseSchema,
  revertImportPreviewResponseSchema,
  revertImportResponseSchema,
} from "./imports";
import {
  inventoryDetailParamsSchema,
  inventoryDetailResponseSchema,
  inventoryListQuerySchema,
  inventoryListResponseSchema,
} from "./inventory";
import {
  marketLimitsParamsSchema,
  marketLimitsResponseSchema,
  saveMarketLimitsRequestSchema,
} from "./market-limits";
import {
  pokewalletCardParamsSchema,
  pokewalletCardQuerySchema,
  pokewalletCardResponseSchema,
  pokewalletQuotaResponseSchema,
  pokewalletSearchQuerySchema,
  pokewalletSearchResponseSchema,
  pokewalletSetCardsParamsSchema,
  pokewalletSetCardsQuerySchema,
  pokewalletSetCardsResponseSchema,
  pokewalletSetNamesResponseSchema,
  pokewalletSetsResponseSchema,
} from "./pokewallet";
import {
  createProductRequestSchema,
  createProductResponseSchema,
  productCategoriesResponseSchema,
  productExclusionRequestSchema,
  productLinkConfirmRequestSchema,
  productLinkPreviewSchema,
  productLinkRequestSchema,
  productListQuerySchema,
  productListResponseSchema,
  productMergeConfirmRequestSchema,
  productMergeGroupConfirmRequestSchema,
  productMergeGroupPreviewRequestSchema,
  productMergeGroupPreviewSchema,
  productMergeGroupResponseSchema,
  productMergeListResponseSchema,
  productMergePreviewRequestSchema,
  productMergePreviewSchema,
  productMergeResponseSchema,
  productReviewQuerySchema,
  productReviewResponseSchema,
  updateProductRequestSchema,
  updateProductResponseSchema,
} from "./products";
import {
  deletePokewalletKeyResponseSchema,
  putPokewalletKeyRequestSchema,
  putPokewalletKeyResponseSchema,
  settingsResponseSchema,
  thumbnailsSchema,
} from "./settings";
import {
  amendTransactionRequestSchema,
  amendTransactionResponseSchema,
  assignTransactionRequestSchema,
  createTransactionRequestSchema,
  createTransactionResponseSchema,
  transactionListQuerySchema,
  transactionListResponseSchema,
  transactionResponseSchema,
  unvoidTransactionResponseSchema,
  voidRequestSchema,
  voidTransactionResponseSchema,
} from "./transactions";

export const API_BASE_PATH = "/api";

export type HttpMethod = "GET" | "POST" | "PATCH" | "PUT" | "DELETE";
export type RouteAccess = "public" | Role;
/**
 * json: `{data, meta?}` envelope around `response`. bare-json: `response` itself (health probes).
 * csv / image: a file body, no schema.
 */
export type ResponseKind = "json" | "bare-json" | "csv" | "image";

export interface RouteDef {
  method: HttpMethod;
  /** Hono path relative to API_BASE_PATH. */
  path: string;
  access: RouteAccess;
  status: 200 | 201;
  params?: z.ZodType;
  query?: z.ZodType;
  /** JSON body, or the text fields of a multipart body when `multipart` is set. */
  body?: z.ZodType;
  multipart?: true;
  responseKind: ResponseKind;
  /** Schema of `data` (json) or of the whole body (bare-json). */
  response?: z.ZodType;
  /** Route-specific `meta` keys beyond paging. */
  meta?: readonly ("quota" | "stale" | "totals" | "unresolvedCount")[];
}

const json = <R extends z.ZodType>(response: R) => ({
  responseKind: "json" as const,
  response,
  status: 200 as const,
});
const created = <R extends z.ZodType>(response: R) => ({
  responseKind: "json" as const,
  response,
  status: 201 as const,
});
const paged = ["totals"] as const;
const pokewalletMeta = ["quota", "stale"] as const;

/** Every route in docs/architecture.md, keyed `<resource>.<action>`. */
export const apiRoutes = {
  "auth.logout": {
    method: "POST",
    path: "/auth/logout",
    access: "viewer",
    ...json(okSchema),
  },
  "auth.me": {
    method: "GET",
    path: "/auth/me",
    access: "viewer",
    ...json(meResponseSchema),
  },

  "users.list": {
    method: "GET",
    path: "/users",
    access: "admin",
    query: pageQuerySchema,
    ...json(userListResponseSchema),
  },
  "users.create": {
    method: "POST",
    path: "/users",
    access: "admin",
    body: createUserRequestSchema,
    ...created(adminUserSchema),
  },
  "users.update": {
    method: "PATCH",
    path: "/users/:id",
    access: "admin",
    params: idParamSchema,
    body: updateUserRequestSchema,
    ...json(adminUserSchema),
  },

  "entryPay.list": {
    method: "GET",
    path: "/entry-pay",
    access: "admin",
    ...json(entryPaySummaryListSchema),
  },
  "entryPay.rate": {
    method: "PATCH",
    path: "/entry-pay/users/:id/rate",
    access: "admin",
    params: idParamSchema,
    body: setEntryPayRateSchema,
    ...json(entryPaySummarySchema),
  },
  "entryPay.payments": {
    method: "GET",
    path: "/entry-pay/users/:id/payments",
    access: "admin",
    params: idParamSchema,
    ...json(entryPaymentListSchema),
  },
  "entryPay.createPayment": {
    method: "POST",
    path: "/entry-pay/users/:id/payments",
    access: "admin",
    params: idParamSchema,
    body: saveEntryPaymentSchema,
    ...created(entryPaymentSchema),
  },
  "entryPay.updatePayment": {
    method: "PATCH",
    path: "/entry-pay/payments/:id",
    access: "admin",
    params: idParamSchema,
    body: saveEntryPaymentSchema,
    ...json(entryPaymentSchema),
  },

  "pokewallet.search": {
    method: "GET",
    path: "/pokewallet/search",
    access: "viewer",
    query: pokewalletSearchQuerySchema,
    meta: pokewalletMeta,
    ...json(pokewalletSearchResponseSchema),
  },
  "pokewallet.sets": {
    method: "GET",
    path: "/pokewallet/sets",
    access: "viewer",
    meta: pokewalletMeta,
    ...json(pokewalletSetsResponseSchema),
  },
  "pokewallet.setNames": {
    method: "GET",
    path: "/pokewallet/set-names",
    access: "viewer",
    meta: pokewalletMeta,
    ...json(pokewalletSetNamesResponseSchema),
  },
  "pokewallet.setCards": {
    method: "GET",
    path: "/pokewallet/sets/:setId/cards",
    access: "viewer",
    params: pokewalletSetCardsParamsSchema,
    query: pokewalletSetCardsQuerySchema,
    meta: pokewalletMeta,
    ...json(pokewalletSetCardsResponseSchema),
  },
  "pokewallet.card": {
    method: "GET",
    path: "/pokewallet/cards/:id",
    access: "viewer",
    params: pokewalletCardParamsSchema,
    query: pokewalletCardQuerySchema,
    meta: pokewalletMeta,
    ...json(pokewalletCardResponseSchema),
  },
  "pokewallet.image": {
    method: "GET",
    path: "/pokewallet/images/:id",
    access: "viewer",
    params: pokewalletCardParamsSchema,
    status: 200,
    responseKind: "image",
  },
  "pokewallet.quota": {
    method: "GET",
    path: "/pokewallet/quota",
    access: "viewer",
    ...json(pokewalletQuotaResponseSchema),
  },

  "products.list": {
    method: "GET",
    path: "/products",
    access: "viewer",
    query: productListQuerySchema,
    meta: ["unresolvedCount"],
    ...json(productListResponseSchema),
  },
  "products.categories": {
    method: "GET",
    path: "/products/categories",
    access: "viewer",
    ...json(productCategoriesResponseSchema),
  },
  "products.create": {
    method: "POST",
    path: "/products",
    access: "editor",
    body: createProductRequestSchema,
    ...created(createProductResponseSchema),
  },
  "products.attention": {
    method: "PATCH",
    path: "/products/:id/attention",
    access: "editor",
    params: idParamSchema,
    body: attentionRequestSchema,
    ...json(updateProductResponseSchema),
  },
  "products.update": {
    method: "PATCH",
    path: "/products/:id",
    access: "editor",
    params: idParamSchema,
    body: updateProductRequestSchema,
    ...json(updateProductResponseSchema),
  },
  "products.review": {
    method: "GET",
    path: "/products/review",
    access: "admin",
    query: productReviewQuerySchema,
    ...json(productReviewResponseSchema),
  },
  "products.get": {
    method: "GET",
    path: "/products/:id",
    access: "viewer",
    params: idParamSchema,
    ...json(updateProductResponseSchema),
  },
  "products.exclude": {
    method: "PATCH",
    path: "/products/:id/exclusion",
    access: "admin",
    params: idParamSchema,
    body: productExclusionRequestSchema,
    ...json(updateProductResponseSchema),
  },
  "products.link.preview": {
    method: "POST",
    path: "/products/:id/pokewallet-link/preview",
    access: "editor",
    params: idParamSchema,
    body: productLinkRequestSchema,
    ...json(productLinkPreviewSchema),
  },
  "products.link.confirm": {
    method: "POST",
    path: "/products/:id/pokewallet-link/confirm",
    access: "editor",
    params: idParamSchema,
    body: productLinkConfirmRequestSchema,
    ...json(updateProductResponseSchema),
  },
  "products.merge.preview": {
    method: "POST",
    path: "/products/merge/preview",
    access: "admin",
    body: productMergePreviewRequestSchema,
    ...json(productMergePreviewSchema),
  },
  "products.merge": {
    method: "POST",
    path: "/products/merge",
    access: "admin",
    body: productMergeConfirmRequestSchema,
    ...json(productMergeResponseSchema),
  },
  "products.mergeGroup.preview": {
    method: "POST",
    path: "/products/merge-group/preview",
    access: "admin",
    body: productMergeGroupPreviewRequestSchema,
    ...json(productMergeGroupPreviewSchema),
  },
  "products.mergeGroup": {
    method: "POST",
    path: "/products/merge-group",
    access: "admin",
    body: productMergeGroupConfirmRequestSchema,
    ...json(productMergeGroupResponseSchema),
  },
  "products.merges": {
    method: "GET",
    path: "/products/merges",
    access: "admin",
    ...json(productMergeListResponseSchema),
  },
  "products.merge.undo": {
    method: "POST",
    path: "/products/merges/:id/undo",
    access: "admin",
    params: idParamSchema,
    ...json(productMergeResponseSchema),
  },

  "counterparties.list": {
    method: "GET",
    path: "/counterparties",
    access: "viewer",
    query: counterpartyListQuerySchema,
    ...json(counterpartyListResponseSchema),
  },
  "counterparties.create": {
    method: "POST",
    path: "/counterparties",
    access: "editor",
    body: createCounterpartyRequestSchema,
    ...created(createCounterpartyResponseSchema),
  },
  "counterparties.update": {
    method: "PATCH",
    path: "/counterparties/:id",
    access: "editor",
    params: idParamSchema,
    body: updateCounterpartyRequestSchema,
    ...json(updateCounterpartyResponseSchema),
  },

  "transactions.list": {
    method: "GET",
    path: "/transactions",
    access: "viewer",
    query: transactionListQuerySchema,
    meta: ["totals", "unresolvedCount"],
    ...json(transactionListResponseSchema),
  },
  "transactions.get": {
    method: "GET",
    path: "/transactions/:id",
    access: "viewer",
    params: idParamSchema,
    ...json(transactionResponseSchema),
  },
  "transactions.create": {
    method: "POST",
    path: "/transactions",
    access: "editor",
    body: createTransactionRequestSchema,
    ...created(createTransactionResponseSchema),
  },
  "transactions.void": {
    method: "POST",
    path: "/transactions/:id/void",
    access: "editor",
    params: idParamSchema,
    body: voidRequestSchema,
    ...json(voidTransactionResponseSchema),
  },
  "transactions.unvoid": {
    method: "POST",
    path: "/transactions/:id/unvoid",
    access: "admin",
    params: idParamSchema,
    ...json(unvoidTransactionResponseSchema),
  },
  "transactions.assignment": {
    method: "PATCH",
    path: "/transactions/:id/assignment",
    access: "admin",
    params: idParamSchema,
    body: assignTransactionRequestSchema,
    ...json(transactionResponseSchema),
  },
  "transactions.attention": {
    method: "PATCH",
    path: "/transactions/:id/attention",
    access: "editor",
    params: idParamSchema,
    body: attentionRequestSchema,
    ...json(transactionResponseSchema),
  },
  "transactions.amend": {
    method: "POST",
    path: "/transactions/:id/amend",
    access: "editor",
    params: idParamSchema,
    body: amendTransactionRequestSchema,
    ...created(amendTransactionResponseSchema),
  },

  "conversions.list": {
    method: "GET",
    path: "/conversions",
    access: "viewer",
    query: conversionListQuerySchema,
    ...json(conversionListResponseSchema),
  },
  "conversions.get": {
    method: "GET",
    path: "/conversions/:id",
    access: "viewer",
    params: idParamSchema,
    ...json(conversionResponseSchema),
  },
  "conversions.create": {
    method: "POST",
    path: "/conversions",
    access: "editor",
    body: createConversionRequestSchema,
    ...created(createConversionResponseSchema),
  },
  "conversions.void": {
    method: "POST",
    path: "/conversions/:id/void",
    access: "editor",
    params: idParamSchema,
    body: voidRequestSchema,
    ...json(voidConversionResponseSchema),
  },
  "conversions.unvoid": {
    method: "POST",
    path: "/conversions/:id/unvoid",
    access: "admin",
    params: idParamSchema,
    ...json(unvoidConversionResponseSchema),
  },

  "inventory.list": {
    method: "GET",
    path: "/inventory",
    access: "viewer",
    query: inventoryListQuerySchema,
    meta: paged,
    ...json(inventoryListResponseSchema),
  },
  "inventory.get": {
    method: "GET",
    path: "/inventory/:productId",
    access: "viewer",
    params: inventoryDetailParamsSchema,
    ...json(inventoryDetailResponseSchema),
  },

  "dashboard.summary": {
    method: "GET",
    path: "/dashboard/summary",
    access: "viewer",
    query: dashboardSummaryQuerySchema,
    ...json(dashboardSummaryResponseSchema),
  },
  "dashboard.timeseries": {
    method: "GET",
    path: "/dashboard/timeseries",
    access: "viewer",
    query: dashboardTimeseriesQuerySchema,
    ...json(dashboardTimeseriesResponseSchema),
  },
  "dashboard.topProducts": {
    method: "GET",
    path: "/dashboard/top-products",
    access: "viewer",
    query: dashboardTopProductsQuerySchema,
    ...json(dashboardTopProductsResponseSchema),
  },

  "imports.create": {
    method: "POST",
    path: "/imports",
    access: "editor",
    body: createImportFieldsSchema,
    multipart: true,
    ...created(createImportResponseSchema),
  },
  "imports.list": {
    method: "GET",
    path: "/imports",
    access: "editor",
    query: importListQuerySchema,
    ...json(importListResponseSchema),
  },
  "imports.get": {
    method: "GET",
    path: "/imports/:id",
    access: "editor",
    params: idParamSchema,
    ...json(importDetailResponseSchema),
  },
  "imports.commit": {
    method: "POST",
    path: "/imports/:id/commit",
    access: "editor",
    params: idParamSchema,
    body: commitImportRequestSchema,
    ...json(commitImportResponseSchema),
  },
  "imports.revertPreview": {
    method: "GET",
    path: "/imports/:id/revert-preview",
    access: "admin",
    params: idParamSchema,
    ...json(revertImportPreviewResponseSchema),
  },
  "imports.revert": {
    method: "POST",
    path: "/imports/:id/revert",
    access: "admin",
    params: idParamSchema,
    ...json(revertImportResponseSchema),
  },

  "exports.csv": {
    method: "GET",
    path: "/exports/:kind{[a-z]+\\.csv}",
    access: "viewer",
    params: exportParamsSchema,
    status: 200,
    responseKind: "csv",
  },

  "audit.list": {
    method: "GET",
    path: "/audit",
    access: "admin",
    query: auditListQuerySchema,
    ...json(auditListResponseSchema),
  },

  "settings.get": {
    method: "GET",
    path: "/settings",
    access: "admin",
    ...json(settingsResponseSchema),
  },
  "settings.putPokewalletKey": {
    method: "PUT",
    path: "/settings/pokewallet-key",
    access: "admin",
    body: putPokewalletKeyRequestSchema,
    ...json(putPokewalletKeyResponseSchema),
  },
  "settings.deletePokewalletKey": {
    method: "DELETE",
    path: "/settings/pokewallet-key",
    access: "admin",
    ...json(deletePokewalletKeyResponseSchema),
  },

  "settings.putThumbnails": {
    method: "PUT",
    path: "/settings/thumbnails",
    access: "admin",
    body: thumbnailsSchema,
    ...json(thumbnailsSchema),
  },

  /** Public, because the web server asks before it sends a page, to know which picture hosts the page may use. */
  "thumbnails.get": {
    method: "GET",
    path: "/thumbnails",
    access: "public",
    ...json(thumbnailsSchema),
  },

  "marketLimits.get": {
    method: "GET",
    path: "/market-limits",
    access: "viewer",
    ...json(marketLimitsResponseSchema),
  },
  "marketLimits.save": {
    method: "PUT",
    path: "/market-limits/:side",
    access: "viewer",
    params: marketLimitsParamsSchema,
    body: saveMarketLimitsRequestSchema,
    ...json(marketLimitsResponseSchema),
  },
  "marketLimits.reset": {
    method: "DELETE",
    path: "/market-limits/:side",
    access: "viewer",
    params: marketLimitsParamsSchema,
    ...json(marketLimitsResponseSchema),
  },

  "health.live": {
    method: "GET",
    path: "/healthz",
    access: "public",
    status: 200,
    responseKind: "bare-json",
    response: healthResponseSchema,
  },
  "health.ready": {
    method: "GET",
    path: "/readyz",
    access: "public",
    status: 200,
    responseKind: "bare-json",
    response: readyResponseSchema,
  },
} as const satisfies Record<string, RouteDef>;

export type ApiRoutes = typeof apiRoutes;
export type RouteKey = keyof ApiRoutes;
/** Routes whose body is JSON validated by `response`. */
export type JsonRouteKey = {
  [K in RouteKey]: ApiRoutes[K] extends { response: z.ZodType } ? K : never;
}[RouteKey];
/** The `data` (or bare body) type a route returns. */
export type RouteResponse<K extends JsonRouteKey> = ApiRoutes[K] extends {
  response: infer R extends z.ZodType;
}
  ? z.infer<R>
  : never;
