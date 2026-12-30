import {
  type ApiError,
  apiErrorSchema,
  type Meta,
  metaSchema,
} from "@hobbystall/shared";
import { z } from "zod";

const rawEnvelope = z.object({
  data: z.unknown(),
  meta: metaSchema.optional(),
});

/** Parses a `{data, meta?}` envelope, validating `data` against the route's response schema. */
export async function envelopeOf<S extends z.ZodType>(
  res: Response,
  schema: S,
): Promise<{ data: z.output<S>; meta?: Meta }> {
  const { data, meta } = rawEnvelope.parse(await res.json());
  const parsed: z.output<S> = schema.parse(data);
  return meta ? { data: parsed, meta } : { data: parsed };
}

export async function dataOf<S extends z.ZodType>(
  res: Response,
  schema: S,
): Promise<z.output<S>> {
  return (await envelopeOf(res, schema)).data;
}

/** Parses the `{error, requestId}` envelope. */
export async function errorOf(res: Response): Promise<ApiError> {
  return apiErrorSchema.parse(await res.json());
}
