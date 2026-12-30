import { z } from "zod";
import { roleSchema } from "./common";
import { idSchema, timestamp } from "./fields";

export const AUTH_MESSAGES = {
  googleCanceled: "Google sign-in was canceled. Try again when you are ready.",
  googleUnavailable: "Google sign-in could not be completed. Try again.",
  unknownInvite:
    "This Google email is not invited. Ask an admin for an invite.",
  disabledAccount: "This account is disabled. Ask an admin for help.",
  unverifiedEmail: "Google did not verify this email address.",
  sessionExpired: "Your session expired. Sign in again to continue.",
  forbidden:
    "You don't have permission to do that. Ask an admin for editor access.",
  lastAdmin: "At least one admin is required.",
} as const;

export const emailSchema = z
  .string({ error: "Email is required." })
  .trim()
  .toLowerCase()
  .min(1, "Email is required.")
  .max(254, "Email must be 254 characters or fewer.")
  .pipe(z.email({ error: "Enter a valid email address." }));

export const displayNameSchema = z
  .string({ error: "Display name is required." })
  .trim()
  .min(1, "Display name is required.")
  .max(100, "Display name must be 100 characters or fewer.");

/** The signed-in user as the browser sees it. */
export const sessionUserSchema = z.object({
  id: idSchema,
  email: z.string(),
  displayName: z.string(),
  role: roleSchema,
});
export type SessionUser = z.infer<typeof sessionUserSchema>;

// GET /auth/me
export const meResponseSchema = z.object({ user: sessionUserSchema });
export type MeResponse = z.infer<typeof meResponseSchema>;

// Admin user management: GET, POST /users; PATCH /users/:id
export const userStatusSchema = z.enum(["active", "disabled"]);
export const adminUserSchema = sessionUserSchema.extend({
  status: userStatusSchema,
  disabledAt: timestamp.nullable(),
  lastLoginAt: timestamp.nullable(),
  createdAt: timestamp,
});
export type AdminUser = z.infer<typeof adminUserSchema>;
export const userListResponseSchema = z.array(adminUserSchema);

export const createUserRequestSchema = z.object({
  email: emailSchema,
  displayName: displayNameSchema,
  role: roleSchema.default("viewer"),
});
export type CreateUserRequest = z.input<typeof createUserRequestSchema>;

export const updateUserRequestSchema = z.object({
  displayName: displayNameSchema.optional(),
  role: roleSchema.optional(),
  disabled: z.boolean({ error: "Disabled must be true or false." }).optional(),
});
export type UpdateUserRequest = z.input<typeof updateUserRequestSchema>;
