import {
  AUTH_MESSAGES,
  DEFAULT_ENTRY_PAY_CURRENCY,
  type EntryPayCurrency,
  type SessionUser,
} from "@hobbystall/shared";
import { eq, lt, or, sql } from "drizzle-orm";
import {
  type Db,
  type Executor,
  pgErrorCode,
  UNIQUE_VIOLATION,
} from "../db/client";
import { sessions, users } from "../db/schema";
import { randomToken, sha256Hex } from "../lib/crypto";
import { AppError } from "../lib/errors";
import { recordAudit } from "./audit";
import type { ServiceCtx } from "./context";
import { countUsers, serializeAdminUser, toSessionUser } from "./users";

const FIRST_SIGN_IN_ADMIN_LOCK_ID = 727902;

/** last_seen_at is written at most this often per session. */
const TOUCH_INTERVAL_MS = 60 * 1000;
const DAY_MS = 86_400_000;

export interface SessionPolicy {
  ttlDays: number;
  idleDays: number;
}

export interface NewSession {
  token: string;
  expiresAt: Date;
}

export async function createSession(
  tx: Executor,
  userId: string,
  meta: { ip: string | null; userAgent: string | null },
  policy: SessionPolicy,
  now: Date,
): Promise<NewSession> {
  const token = randomToken();
  const expiresAt = new Date(now.getTime() + policy.ttlDays * DAY_MS);
  await tx.insert(sessions).values({
    id: sha256Hex(token),
    userId,
    expiresAt,
    lastSeenAt: now,
    ip: meta.ip,
    userAgent: meta.userAgent ? meta.userAgent.slice(0, 500) : null,
  });
  return { token, expiresAt };
}

export interface ResolvedSession {
  sessionId: string;
  user: SessionUser;
}

/** The session for a raw cookie token, or null (expired, idle, disabled user). Invalid rows are deleted. */
export async function resolveSession(
  db: Db,
  token: string,
  policy: SessionPolicy,
  now: Date,
): Promise<ResolvedSession | null> {
  const id = sha256Hex(token);
  const [row] = await db
    .select({ session: sessions, user: users })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .where(eq(sessions.id, id));
  if (!row) return null;
  const idleCutoff = now.getTime() - policy.idleDays * DAY_MS;
  if (
    row.session.expiresAt.getTime() <= now.getTime() ||
    row.session.lastSeenAt.getTime() <= idleCutoff ||
    row.user.disabledAt
  ) {
    await db.delete(sessions).where(eq(sessions.id, id));
    return null;
  }
  if (now.getTime() - row.session.lastSeenAt.getTime() > TOUCH_INTERVAL_MS) {
    await db
      .update(sessions)
      .set({ lastSeenAt: now })
      .where(eq(sessions.id, id));
  }
  return { sessionId: id, user: toSessionUser(row.user) };
}

export async function deleteSession(
  db: Executor,
  sessionId: string,
): Promise<void> {
  await db.delete(sessions).where(eq(sessions.id, sessionId));
}

/** Expired or idle sessions (maintenance). */
export async function purgeSessions(
  db: Executor,
  policy: SessionPolicy,
  now: Date,
): Promise<number> {
  const idleCutoff = new Date(now.getTime() - policy.idleDays * DAY_MS);
  const deleted = await db
    .delete(sessions)
    .where(or(lt(sessions.expiresAt, now), lt(sessions.lastSeenAt, idleCutoff)))
    .returning({ id: sessions.id });
  return deleted.length;
}

export interface LoginResult {
  user: SessionUser;
  session: NewSession;
}

export interface GoogleIdentity {
  subject: string;
  email: string;
  displayName?: string;
}

type UserRow = typeof users.$inferSelect;

async function linkInvitedUser(
  tx: Executor,
  invited: UserRow,
  identity: GoogleIdentity,
  now: Date,
): Promise<UserRow> {
  if (invited.disabledAt)
    throw new AppError("UNAUTHENTICATED", AUTH_MESSAGES.disabledAccount);
  if (invited.googleSubject && invited.googleSubject !== identity.subject)
    throw new AppError("UNAUTHENTICATED", AUTH_MESSAGES.unknownInvite);
  if (invited.googleSubject === identity.subject) return invited;
  const [updated] = await tx
    .update(users)
    .set({ googleSubject: identity.subject, updatedAt: now })
    .where(eq(users.id, invited.id))
    .returning();
  if (!updated)
    throw new AppError("UNAUTHENTICATED", AUTH_MESSAGES.disabledAccount);
  return updated;
}

interface FirstAdminPolicy {
  /** The only address that may claim an empty database. Without it, the first account to sign in does. */
  email?: string;
  entryPayCurrency: EntryPayCurrency;
}

async function resolveLockedGoogleUser(
  tx: Executor,
  identity: GoogleIdentity,
  now: Date,
  firstAdmin: FirstAdminPolicy,
): Promise<{ user: UserRow; createdFirstAdmin: boolean }> {
  await tx.execute(
    sql`select pg_advisory_xact_lock(${FIRST_SIGN_IN_ADMIN_LOCK_ID})`,
  );
  const candidates = await tx
    .select()
    .from(users)
    .where(
      or(
        eq(users.googleSubject, identity.subject),
        eq(users.email, identity.email),
      ),
    )
    .for("update");
  const linkedAfterLock = candidates.find(
    (candidate) => candidate.googleSubject === identity.subject,
  );
  const invitedAfterLock = candidates.find(
    (candidate) =>
      candidate.email.toLowerCase() === identity.email.toLowerCase(),
  );
  if (
    linkedAfterLock &&
    invitedAfterLock &&
    linkedAfterLock.id !== invitedAfterLock.id
  ) {
    throw new AppError("UNAUTHENTICATED", AUTH_MESSAGES.unknownInvite);
  }
  const existingAfterLock = linkedAfterLock ?? invitedAfterLock;
  if (existingAfterLock) {
    if (
      existingAfterLock.email.toLowerCase() !== identity.email.toLowerCase()
    ) {
      throw new AppError("UNAUTHENTICATED", AUTH_MESSAGES.unknownInvite);
    }
    return {
      user: await linkInvitedUser(tx, existingAfterLock, identity, now),
      createdFirstAdmin: false,
    };
  }
  const mayBeAdmin =
    !firstAdmin.email ||
    firstAdmin.email.toLowerCase() === identity.email.toLowerCase();
  if (!mayBeAdmin || (await countUsers(tx)) !== 0) {
    throw new AppError("UNAUTHENTICATED", AUTH_MESSAGES.unknownInvite);
  }
  const [created] = await tx
    .insert(users)
    .values({
      email: identity.email,
      displayName:
        identity.displayName?.trim().slice(0, 100) ||
        identity.email.slice(0, 100),
      googleSubject: identity.subject,
      role: "admin",
      entryPayCurrency: firstAdmin.entryPayCurrency,
    })
    .returning();
  if (!created)
    throw new AppError("UNAUTHENTICATED", AUTH_MESSAGES.disabledAccount);
  return { user: created, createdFirstAdmin: true };
}

async function resolveGoogleUser(
  tx: Executor,
  identity: GoogleIdentity,
  now: Date,
  firstAdmin: FirstAdminPolicy,
): Promise<{ user: UserRow; createdFirstAdmin: boolean }> {
  const [linked] = await tx
    .select()
    .from(users)
    .where(eq(users.googleSubject, identity.subject))
    .for("update");
  if (linked) {
    if (linked.email.toLowerCase() !== identity.email.toLowerCase())
      throw new AppError("UNAUTHENTICATED", AUTH_MESSAGES.unknownInvite);
    return { user: linked, createdFirstAdmin: false };
  }
  const [invited] = await tx
    .select()
    .from(users)
    .where(eq(users.email, identity.email))
    .for("update");
  if (invited) {
    if (invited.disabledAt)
      throw new AppError("UNAUTHENTICATED", AUTH_MESSAGES.disabledAccount);
    if (invited.googleSubject)
      throw new AppError("UNAUTHENTICATED", AUTH_MESSAGES.unknownInvite);
    return {
      user: await linkInvitedUser(tx, invited, identity, now),
      createdFirstAdmin: false,
    };
  }
  return resolveLockedGoogleUser(tx, identity, now, firstAdmin);
}

async function handleGoogleLoginError(
  db: Db,
  ctx: ServiceCtx,
  identity: GoogleIdentity,
  error: unknown,
): Promise<never> {
  if (error instanceof AppError && error.code === "UNAUTHENTICATED") {
    await recordAudit(db, {
      ctx,
      action: "auth.login_failed",
      entityType: "user",
      after: {
        email: identity.email,
        reason:
          error.message === AUTH_MESSAGES.disabledAccount
            ? "disabled"
            : "not_invited",
      },
    });
    throw error;
  }
  if (pgErrorCode(error) === UNIQUE_VIOLATION) {
    await recordAudit(db, {
      ctx,
      action: "auth.login_failed",
      entityType: "user",
      after: { email: identity.email, reason: "subject_conflict" },
    });
    throw new AppError("UNAUTHENTICATED", AUTH_MESSAGES.unknownInvite);
  }
  throw error;
}

export interface SignInOptions {
  /** The session that the new one replaces. */
  rotateSessionId?: string | null;
  /** FIRST_ADMIN_EMAIL. */
  firstAdminEmail?: string;
  /** For the first admin. */
  entryPayCurrency?: EntryPayCurrency;
}

/** Links a verified Google subject to an existing invited account and creates the usual server session. */
export async function loginWithGoogle(
  db: Db,
  identity: GoogleIdentity,
  ctx: ServiceCtx & { userAgent: string | null },
  policy: SessionPolicy,
  now: Date,
  {
    rotateSessionId,
    firstAdminEmail,
    entryPayCurrency = DEFAULT_ENTRY_PAY_CURRENCY,
  }: SignInOptions = {},
): Promise<LoginResult> {
  try {
    return await db.transaction(async (tx) => {
      const { user, createdFirstAdmin } = await resolveGoogleUser(
        tx,
        identity,
        now,
        { email: firstAdminEmail, entryPayCurrency },
      );
      if (user.disabledAt)
        throw new AppError("UNAUTHENTICATED", AUTH_MESSAGES.disabledAccount);
      if (createdFirstAdmin) {
        await recordAudit(tx, {
          ctx,
          action: "user.create",
          entityType: "user",
          entityId: user.id,
          after: {
            ...serializeAdminUser(user),
            bootstrap: "first_google_sign_in",
          },
        });
      }
      const session = await createSession(
        tx,
        user.id,
        { ip: ctx.ip, userAgent: ctx.userAgent },
        policy,
        now,
      );
      if (rotateSessionId)
        await tx.delete(sessions).where(eq(sessions.id, rotateSessionId));
      await tx
        .update(users)
        .set({ lastLoginAt: now })
        .where(eq(users.id, user.id));
      await recordAudit(tx, {
        ctx: { ...ctx, userId: user.id },
        action: "auth.login",
        entityType: "user",
        entityId: user.id,
      });
      return { user: toSessionUser(user), session };
    });
  } catch (error) {
    return handleGoogleLoginError(db, ctx, identity, error);
  }
}
