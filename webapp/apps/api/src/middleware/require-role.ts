import { AUTH_MESSAGES, hasRole, type Role } from "@hobbystall/shared";
import type { MiddlewareHandler } from "hono";
import type { AppEnv } from "../context";
import { AppError } from "../lib/errors";

/** 401 without a session, 403 below `role` (viewer < editor < admin). */
export function requireRole(role: Role): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const user = c.get("user");
    if (!user)
      throw new AppError("UNAUTHENTICATED", AUTH_MESSAGES.sessionExpired);
    if (!hasRole(user.role, role))
      throw new AppError("FORBIDDEN", AUTH_MESSAGES.forbidden);
    await next();
  };
}
