import {
  API_BASE_PATH,
  type ApiRoutes,
  apiErrorSchema,
  apiRoutes,
  CSRF_HEADER,
  type ErrorCode,
  type ExportKind,
  envelopeSchema,
  INTERNAL_ERROR_MESSAGE,
  type JsonRouteKey,
  type Meta,
  type RouteKey,
  type RouteResponse,
} from "@hobbystall/shared";
import type { z } from "zod";
import { quotaStore } from "./quota-store";

export type ClientErrorCode = ErrorCode | "NETWORK" | "PARSE";

export class ApiRequestError extends Error {
  readonly status: number;
  readonly code: ClientErrorCode;
  readonly fields: Record<string, string> | undefined;
  readonly requestId: string | undefined;

  constructor(
    status: number,
    code: ClientErrorCode,
    message: string,
    fields?: Record<string, string>,
    requestId?: string,
  ) {
    super(message);
    this.name = "ApiRequestError";
    this.status = status;
    this.code = code;
    this.fields = fields;
    this.requestId = requestId;
  }
}

export function isApiError(error: unknown): error is ApiRequestError {
  return error instanceof ApiRequestError;
}

type QueryValue = string | number | boolean | null | undefined;
export type QueryInput = Record<string, QueryValue>;

export type RouteBody<K extends RouteKey> = ApiRoutes[K] extends {
  multipart: true;
}
  ? FormData
  : ApiRoutes[K] extends { body: infer B extends z.ZodType }
    ? z.input<B>
    : never;

export interface RequestOptions<K extends RouteKey> {
  params?: Record<string, string>;
  query?: QueryInput;
  body?: RouteBody<K>;
  signal?: AbortSignal;
  /** Leave a 401 to the caller instead of redirecting to /login (session probes, the login form). */
  skipAuthRedirect?: boolean;
}

export const NETWORK_ERROR_MESSAGE =
  "Could not reach the server. Check your connection and try again.";

/** `/login?expired=1&next=/path` (next is omitted for the login page itself). */
export function loginRedirectUrl(next: string, expired = true): string {
  const params = new URLSearchParams();
  if (expired) params.set("expired", "1");
  if (next && !next.startsWith("/login")) params.set("next", next);
  const qs = params.toString();
  return "/login" + (qs ? "?" + qs : "");
}

type UnauthenticatedHandler = () => void;

const defaultUnauthenticated: UnauthenticatedHandler = () => {
  const { pathname, search } = window.location;
  if (pathname.startsWith("/login")) return;
  window.location.assign(loginRedirectUrl(pathname + search));
};

let onUnauthenticated: UnauthenticatedHandler = defaultUnauthenticated;

/** Replaces the 401 handler (the app routes it through the SPA router); returns a restore function. */
export function setUnauthenticatedHandler(
  handler: UnauthenticatedHandler | null,
): () => void {
  const previous = onUnauthenticated;
  onUnauthenticated = handler ?? defaultUnauthenticated;
  return () => {
    onUnauthenticated = previous;
  };
}

export function buildQuery(query: QueryInput | undefined): string {
  if (!query) return "";
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined || value === null || value === "") continue;
    params.set(key, String(value));
  }
  const qs = params.toString();
  return qs ? "?" + qs : "";
}

function fillPath(
  path: string,
  params: Record<string, string> | undefined,
): string {
  // Hono paths may carry a regex constraint (":kind{[a-z]+\\.csv}"); the constraint is dropped here.
  return path.replace(/:([A-Za-z]+)(\{[^}]*\})?/g, (_match, name: string) => {
    const value = params?.[name];
    if (value === undefined) throw new Error("Missing path param " + name);
    return encodeURIComponent(value);
  });
}

export function apiUrl(
  key: RouteKey,
  params?: Record<string, string>,
  query?: QueryInput,
): string {
  return (
    API_BASE_PATH + fillPath(apiRoutes[key].path, params) + buildQuery(query)
  );
}

export function exportCsvUrl(kind: ExportKind, query?: QueryInput): string {
  return apiUrl("exports.csv", { kind: kind + ".csv" }, query);
}

export function pokewalletImageUrl(cardId: string): string {
  return apiUrl("pokewallet.image", { id: cardId });
}

async function readError(response: Response): Promise<ApiRequestError> {
  let body: unknown = null;
  try {
    body = await response.json();
  } catch {
    body = null;
  }
  const parsed = apiErrorSchema.safeParse(body);
  if (parsed.success) {
    const { code, message, fields } = parsed.data.error;
    return new ApiRequestError(
      response.status,
      code,
      message,
      fields,
      parsed.data.requestId,
    );
  }
  return new ApiRequestError(
    response.status,
    response.status === 401 ? "UNAUTHENTICATED" : "INTERNAL",
    INTERNAL_ERROR_MESSAGE,
  );
}

async function send<K extends RouteKey>(
  key: K,
  options: RequestOptions<K>,
): Promise<Response> {
  const route = apiRoutes[key];
  const headers: Record<string, string> = { Accept: "application/json" };
  if (route.method !== "GET") headers[CSRF_HEADER] = "1";
  let body: BodyInit | undefined;
  if (options.body instanceof FormData) {
    body = options.body;
  } else if (options.body !== undefined) {
    headers["Content-Type"] = "application/json";
    body = JSON.stringify(options.body);
  }
  let response: Response;
  try {
    response = await fetch(apiUrl(key, options.params, options.query), {
      method: route.method,
      headers,
      body,
      credentials: "include",
      signal: options.signal,
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError")
      throw error;
    throw new ApiRequestError(0, "NETWORK", NETWORK_ERROR_MESSAGE);
  }
  if (!response.ok) {
    const error = await readError(response);
    if (response.status === 401 && !options.skipAuthRedirect)
      onUnauthenticated();
    throw error;
  }
  return response;
}

export interface ApiEnvelope<T> {
  data: T;
  meta: Meta | undefined;
}

/** Calls a JSON route and returns `{data, meta}` parsed with the shared response schema. */
export async function apiEnvelope<K extends JsonRouteKey>(
  key: K,
  options: RequestOptions<K> = {},
): Promise<ApiEnvelope<RouteResponse<K>>> {
  const route = apiRoutes[key];
  const response = await send(key, options);
  let json: unknown;
  try {
    json = response.status === 204 ? { data: null } : await response.json();
  } catch {
    throw new ApiRequestError(response.status, "PARSE", INTERNAL_ERROR_MESSAGE);
  }
  if (route.responseKind === "bare-json") {
    const parsed = route.response.safeParse(json);
    if (!parsed.success) throw parseFailure(key, parsed.error);
    return { data: parsed.data as RouteResponse<K>, meta: undefined };
  }
  const parsed = envelopeSchema(route.response).safeParse(json);
  if (!parsed.success) throw parseFailure(key, parsed.error);
  const meta = parsed.data.meta;
  if (meta?.quota) quotaStore.set(meta.quota);
  return { data: parsed.data.data as RouteResponse<K>, meta };
}

function parseFailure(key: string, error: z.ZodError): ApiRequestError {
  if (import.meta.env.DEV)
    console.error(
      "Response for " + key + " did not match the shared schema",
      error.issues,
    );
  return new ApiRequestError(200, "PARSE", INTERNAL_ERROR_MESSAGE);
}

/** Calls a JSON route and returns its parsed `data`. */
export async function api<K extends JsonRouteKey>(
  key: K,
  options: RequestOptions<K> = {},
): Promise<RouteResponse<K>> {
  return (await apiEnvelope(key, options)).data;
}
