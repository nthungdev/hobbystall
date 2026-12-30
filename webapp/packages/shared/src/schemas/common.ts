import { z } from "zod";
import type { Quota } from "../pokewallet/types";
import { idSchema, timestamp } from "./fields";

export { idSchema };

export const ERROR_CODES = [
  "VALIDATION_ERROR",
  "UNAUTHENTICATED",
  "FORBIDDEN",
  "CSRF",
  "NOT_FOUND",
  "CONFLICT",
  "RATE_LIMITED",
  "POKEWALLET_QUOTA",
  "POKEWALLET_KEY_MISSING",
  "POKEWALLET_UPSTREAM",
  "INTERNAL",
] as const;
export const errorCodeSchema = z.enum(ERROR_CODES);
export type ErrorCode = z.infer<typeof errorCodeSchema>;

export const ERROR_STATUS: Readonly<Record<ErrorCode, number>> = {
  VALIDATION_ERROR: 400,
  UNAUTHENTICATED: 401,
  FORBIDDEN: 403,
  CSRF: 403,
  NOT_FOUND: 404,
  CONFLICT: 409,
  RATE_LIMITED: 429,
  POKEWALLET_QUOTA: 429,
  POKEWALLET_KEY_MISSING: 503,
  POKEWALLET_UPSTREAM: 502,
  INTERNAL: 500,
};

export const INTERNAL_ERROR_MESSAGE = "Something went wrong. Please try again.";
export const CSRF_HEADER = "X-HobbyStall-CSRF";
export const SESSION_COOKIE = "hobbystall_sid";

export const ROLES = ["admin", "editor", "viewer"] as const;
export const roleSchema = z.enum(ROLES, {
  error: "Role must be admin, editor or viewer.",
});
export type Role = z.infer<typeof roleSchema>;

const ROLE_RANK: Readonly<Record<Role, number>> = {
  viewer: 0,
  editor: 1,
  admin: 2,
};

/** True when `role` is at least `required` (viewer < editor < admin). */
export function hasRole(role: Role, required: Role): boolean {
  return ROLE_RANK[role] >= ROLE_RANK[required];
}

export const quotaSchema = z.object({
  hour: z.number().int().nullable(),
  day: z.number().int().nullable(),
}) satisfies z.ZodType<Quota>;

export const metaSchema = z.object({
  page: z.number().int().min(1).optional(),
  pageSize: z.number().int().min(1).optional(),
  total: z.number().int().min(0).optional(),
  unresolvedCount: z.number().int().min(0).optional(),
  quota: quotaSchema.nullable().optional(),
  stale: z.boolean().optional(),
  totals: z.record(z.string(), z.number().nullable()).optional(),
});
export type Meta = z.infer<typeof metaSchema>;

/** Success envelope `{data, meta?}` for a data schema. */
export function envelopeSchema<T extends z.ZodType>(data: T) {
  return z.object({ data, meta: metaSchema.optional() });
}
export interface Envelope<T> {
  data: T;
  meta?: Meta;
}

export const apiErrorSchema = z.object({
  error: z.object({
    code: errorCodeSchema,
    message: z.string(),
    fields: z.record(z.string(), z.string()).optional(),
  }),
  requestId: z.string(),
});
export type ApiError = z.infer<typeof apiErrorSchema>;

/** First message per field path (dot-joined; '' for the root) plus the first message overall. */
export function validationErrorFrom(error: z.ZodError): ApiError["error"] {
  const fields: Record<string, string> = {};
  for (const issue of error.issues) {
    const key = issue.path.map(String).join(".");
    if (!(key in fields)) fields[key] = issue.message;
  }
  return {
    code: "VALIDATION_ERROR",
    message: error.issues[0]?.message ?? "Invalid request.",
    fields,
  };
}

export const PAGE_SIZE_DEFAULT = 50;
export const PAGE_SIZE_MAX = 200;

export const pageQuery = {
  page: z.coerce
    .number({ error: "Invalid page number." })
    .int("Invalid page number.")
    .min(1, "Invalid page number.")
    .default(1),
  pageSize: z.coerce
    .number({ error: "Page size must be 1 to " + PAGE_SIZE_MAX + "." })
    .int("Page size must be 1 to " + PAGE_SIZE_MAX + ".")
    .min(1, "Page size must be 1 to " + PAGE_SIZE_MAX + ".")
    .max(PAGE_SIZE_MAX, "Page size must be 1 to " + PAGE_SIZE_MAX + ".")
    .default(PAGE_SIZE_DEFAULT),
};
export const pageQuerySchema = z.object(pageQuery);

export interface SortSpec<F extends string> {
  field: F;
  dir: "asc" | "desc";
}

/** `sort=field:asc|desc` limited to the given fields; parsed to {field, dir} (dir defaults to asc). */
export function sortParam<const F extends string>(
  fields: readonly [F, ...F[]],
) {
  return z
    .string()
    .optional()
    .transform((value, ctx): SortSpec<F> | undefined => {
      if (!value) return undefined;
      const [field = "", dir = "asc"] = value.split(":");
      const known = fields.find((f) => f === field);
      if (!known || (dir !== "asc" && dir !== "desc")) {
        ctx.addIssue({
          code: "custom",
          message:
            "Sort must be one of " + fields.join(", ") + " with :asc or :desc.",
          input: value,
        });
        return z.NEVER;
      }
      return { field: known, dir };
    });
}

export const idParamSchema = z.object({ id: idSchema });

/** Who did something, embedded in rows. */
export const userRefSchema = z.object({
  id: idSchema,
  displayName: z.string(),
});
export type UserRef = z.infer<typeof userRefSchema>;

export const voidStateShape = {
  voidedAt: timestamp.nullable(),
  voidedBy: userRefSchema.nullable(),
  voidReason: z.string().nullable(),
  replacesId: idSchema.nullable(),
  importBatchId: idSchema.nullable(),
};

export const okSchema = z.null();

export const attentionRequestSchema = z.object({ needsAttention: z.boolean() });
