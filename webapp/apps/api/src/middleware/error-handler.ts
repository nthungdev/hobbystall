import { type ApiError, INTERNAL_ERROR_MESSAGE } from "@hobbystall/shared";
import type { Context, ErrorHandler, NotFoundHandler } from "hono";
import { HTTPException } from "hono/http-exception";
import type { AppEnv } from "../context";
import { DEADLOCK_DETECTED, pgErrorCode } from "../db/client";
import { AppError, concurrentChange, isAppError } from "../lib/errors";

function envelope(c: Context<AppEnv>, error: AppError): Response {
  const body: ApiError = {
    error: error.fields
      ? { code: error.code, message: error.message, fields: error.fields }
      : { code: error.code, message: error.message },
    requestId: c.get("requestId") ?? "",
  };
  return c.json(body, error.status);
}

function fromHttpException(error: HTTPException): AppError {
  if (error.status === 413)
    return new AppError("VALIDATION_ERROR", "The request is too large.");
  if (error.status === 400)
    return new AppError("VALIDATION_ERROR", "Invalid request.");
  return new AppError("INTERNAL", INTERNAL_ERROR_MESSAGE);
}

function withoutParams(text: string): string {
  const cut = text.indexOf("\nparams:");
  return cut === -1 ? text : text.slice(0, cut);
}

/** Loggable view of an unknown error. Drizzle may put bound query parameters in the message, so they are cut. */
export function errorForLog(error: unknown): {
  name: string;
  message: string;
  causeCode?: string;
  stack?: string;
} {
  if (!(error instanceof Error))
    return { name: "NonError", message: typeof error };
  const cause: unknown = error.cause;
  const code =
    cause !== null &&
    typeof cause === "object" &&
    "code" in cause &&
    typeof cause.code === "string"
      ? cause.code
      : undefined;
  const frames = error.stack
    ?.split("\n")
    .filter((line) => line.trimStart().startsWith("at "))
    .join("\n");
  return {
    name: error.name,
    message: withoutParams(error.message),
    ...(code === undefined ? {} : { causeCode: code }),
    ...(frames ? { stack: frames } : {}),
  };
}

/** Maps every thrown error to the `{error, requestId}` envelope; unknown errors are logged and hidden. */
export const errorHandler: ErrorHandler<AppEnv> = (error, c) => {
  if (isAppError(error)) return envelope(c, error);
  if (error instanceof HTTPException && error.status < 500)
    return envelope(c, fromHttpException(error));
  if (pgErrorCode(error) === DEADLOCK_DETECTED) {
    c.get("app")?.logger.warn(
      { requestId: c.get("requestId"), err: errorForLog(error) },
      "deadlock, request rolled back",
    );
    return envelope(c, concurrentChange());
  }
  c.get("app")?.logger.error(
    { requestId: c.get("requestId"), err: errorForLog(error) },
    "unhandled error",
  );
  return envelope(c, new AppError("INTERNAL", INTERNAL_ERROR_MESSAGE));
};

export const notFoundHandler: NotFoundHandler<AppEnv> = (c) =>
  envelope(c, new AppError("NOT_FOUND", "Not found."));
