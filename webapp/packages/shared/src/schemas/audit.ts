import { z } from "zod";
import { pageQuery } from "./common";
import { idSchema, queryDay, timestamp } from "./fields";

export const auditEntrySchema = z.object({
  /** bigserial, sent as a string to stay exact. */
  id: z.string().regex(/^\d+$/),
  at: timestamp,
  user: z
    .object({ id: idSchema, displayName: z.string(), email: z.string() })
    .nullable(),
  action: z.string(),
  entityType: z.string().nullable(),
  entityId: z.string().nullable(),
  before: z.unknown(),
  after: z.unknown(),
  ip: z.string().nullable(),
  requestId: z.string().nullable(),
});
export type AuditEntry = z.infer<typeof auditEntrySchema>;

// GET /audit
export const auditListQuerySchema = z.object({
  ...pageQuery,
  action: z.string().max(100).optional(),
  entityType: z.string().max(100).optional(),
  entityId: z.string().max(100).optional(),
  userId: z.uuid({ error: "Invalid user." }).optional(),
  from: queryDay("From"),
  to: queryDay("To"),
});
export type AuditListQuery = z.input<typeof auditListQuerySchema>;
export const auditListResponseSchema = z.array(auditEntrySchema);
