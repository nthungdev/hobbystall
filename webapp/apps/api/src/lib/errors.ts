import {
  ERROR_STATUS,
  type ErrorCode,
  INTERNAL_ERROR_MESSAGE,
  validationErrorFrom,
} from "@hobbystall/shared";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import type { z } from "zod";

/** ERROR_STATUS narrowed to Hono's status type without a cast. */
function httpStatus(code: ErrorCode): ContentfulStatusCode {
  switch (ERROR_STATUS[code]) {
    case 400:
      return 400;
    case 401:
      return 401;
    case 403:
      return 403;
    case 404:
      return 404;
    case 409:
      return 409;
    case 429:
      return 429;
    case 502:
      return 502;
    case 503:
      return 503;
    default:
      return 500;
  }
}

/** An error that maps to the `{error: {code, message, fields?}}` envelope. Messages are user-safe. */
export class AppError extends Error {
  readonly code: ErrorCode;
  readonly status: ContentfulStatusCode;
  readonly fields: Record<string, string> | undefined;

  constructor(
    code: ErrorCode,
    message: string,
    fields?: Record<string, string>,
  ) {
    super(message);
    this.name = "AppError";
    this.code = code;
    this.status = httpStatus(code);
    this.fields = fields;
  }
}

export function isAppError(error: unknown): error is AppError {
  return error instanceof AppError;
}

export function validationError(message: string, field?: string): AppError {
  return new AppError(
    "VALIDATION_ERROR",
    message,
    field === undefined ? undefined : { [field]: message },
  );
}

export function fromZodError(error: z.ZodError): AppError {
  const body = validationErrorFrom(error);
  return new AppError(body.code, body.message, body.fields);
}

export function notFound(message = "Not found."): AppError {
  return new AppError("NOT_FOUND", message);
}

export function conflict(
  message: string,
  fields?: Record<string, string>,
): AppError {
  return new AppError("CONFLICT", message, fields);
}

/** Two requests changed the same records at once and this one was rolled back; the same request works when repeated. */
export function concurrentChange(): AppError {
  return conflict(
    "Someone else was changing the same records. Nothing was saved. Try again.",
  );
}

export function internalError(): AppError {
  return new AppError("INTERNAL", INTERNAL_ERROR_MESSAGE);
}
