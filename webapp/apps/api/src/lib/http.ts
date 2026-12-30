import type { Meta } from "@hobbystall/shared";
import type { Context } from "hono";
import type { z } from "zod";
import { fromZodError, validationError } from "./errors";

/** Path of the first text with a NUL character, which Postgres cannot store or compare; undefined when there is none. */
function nulPath(input: unknown): string | undefined {
  const pending: { value: unknown; path: string }[] = [
    { value: input, path: "" },
  ];
  for (let item = pending.pop(); item; item = pending.pop()) {
    const { value, path } = item;
    if (typeof value === "string" && value.includes("\0")) return path;
    if (value === null || typeof value !== "object") continue;
    for (const [key, child] of Object.entries(value))
      pending.push({ value: child, path: path ? `${path}.${key}` : key });
  }
  return undefined;
}

function parseWith<S extends z.ZodType>(
  schema: S,
  input: unknown,
): z.output<S> {
  const nul = nulPath(input);
  if (nul !== undefined)
    throw validationError(
      "Text contains a character that cannot be saved. Type it again.",
      nul,
    );
  const result = schema.safeParse(input);
  if (!result.success) throw fromZodError(result.error);
  return result.data;
}

/** Validated JSON body; an empty body validates as `{}`. */
export async function parseJson<S extends z.ZodType>(
  c: Context,
  schema: S,
): Promise<z.output<S>> {
  const text = await c.req.text();
  let body: unknown = {};
  if (text.trim()) {
    try {
      body = JSON.parse(text);
    } catch {
      throw validationError("Invalid request body.");
    }
  }
  return parseWith(schema, body);
}

export function parseQuery<S extends z.ZodType>(
  c: Context,
  schema: S,
): z.output<S> {
  return parseWith(schema, c.req.query());
}

export function parseParams<S extends z.ZodType>(
  c: Context,
  schema: S,
): z.output<S> {
  return parseWith(schema, c.req.param());
}

/** `{data, meta?}` success envelope. */
export function ok<T>(
  c: Context,
  data: T,
  meta?: Meta,
  status: 200 | 201 = 200,
): Response {
  return c.json(meta ? { data, meta } : { data }, status);
}

export function created<T>(c: Context, data: T, meta?: Meta): Response {
  return ok(c, data, meta, 201);
}

/** Escapes LIKE/ILIKE wildcards so user text matches literally. */
export function likePattern(text: string): string {
  return "%" + text.replace(/[\\%_]/g, (ch) => "\\" + ch) + "%";
}

export interface Paging {
  page: number;
  pageSize: number;
}

export function offsetOf(paging: Paging): number {
  return (paging.page - 1) * paging.pageSize;
}
