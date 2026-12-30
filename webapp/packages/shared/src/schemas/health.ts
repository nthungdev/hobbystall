import { z } from "zod";

// GET /healthz
export const healthResponseSchema = z.object({ ok: z.boolean() });
export type Health = z.infer<typeof healthResponseSchema>;

// GET /readyz (503 until migrations ran)
export const readyResponseSchema = z.object({
  ok: z.boolean(),
  db: z.boolean(),
  migrations: z.boolean(),
});
export type Ready = z.infer<typeof readyResponseSchema>;
