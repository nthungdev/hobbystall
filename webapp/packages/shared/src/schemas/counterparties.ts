import { z } from "zod";
import { MAX_TEXT_LENGTH } from "../core/validation";
import { idSchema, queryFlag, requiredText, timestamp } from "./fields";

export const COUNTERPARTY_KINDS = ["supplier", "customer"] as const;
export const counterpartyKindSchema = z.enum(COUNTERPARTY_KINDS, {
  error: "Kind must be supplier or customer.",
});
export type CounterpartyKind = z.infer<typeof counterpartyKindSchema>;

export const counterpartySchema = z.object({
  id: idSchema,
  kind: counterpartyKindSchema,
  name: z.string(),
  archivedAt: timestamp.nullable(),
  createdAt: timestamp,
});
export type Counterparty = z.infer<typeof counterpartySchema>;
export const counterpartySummarySchema = counterpartySchema.pick({
  id: true,
  kind: true,
  name: true,
});
export type CounterpartySummary = z.infer<typeof counterpartySummarySchema>;

// GET /counterparties
export const counterpartyListQuerySchema = z.object({
  kind: counterpartyKindSchema.optional(),
  includeArchived: queryFlag,
});
export type CounterpartyListQuery = z.input<typeof counterpartyListQuerySchema>;
export const counterpartyListResponseSchema = z.array(counterpartySchema);

// POST /counterparties → 201 Counterparty (an existing name of the same kind is returned, not duplicated)
export const createCounterpartyRequestSchema = z.object({
  kind: counterpartyKindSchema,
  name: requiredText("Name", MAX_TEXT_LENGTH),
});
export type CreateCounterpartyRequest = z.input<
  typeof createCounterpartyRequestSchema
>;
export const createCounterpartyResponseSchema = counterpartySchema;

// PATCH /counterparties/:id
export const updateCounterpartyRequestSchema = z.object({
  name: requiredText("Name", MAX_TEXT_LENGTH).optional(),
  archived: z.boolean({ error: "Archived must be true or false." }).optional(),
});
export type UpdateCounterpartyRequest = z.input<
  typeof updateCounterpartyRequestSchema
>;
export const updateCounterpartyResponseSchema = counterpartySchema;
