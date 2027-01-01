/** Login sessions with an HMAC-signed cookie. Server-only. */
import { createHmac, timingSafeEqual } from "node:crypto";
import { and, eq, gt, isNull } from "drizzle-orm";
import { liftExpiredRestriction } from "@/lib/account-restrictions";
import { openAccount } from "@/lib/users";
import { db } from "@/src/db";
import { sessions, users } from "@/src/schema";

const MINUTE = 60 * 1000;
const DAY = 24 * 60 * MINUTE;

/** Maximum age and idle time of a session. */
export const SESSION_MAX_AGE = 7 * DAY;
const IDLE_LIMIT = DAY;

type SessionIds = { sessionId: string; userId: string };

const sign = (ids: string, secret: string | Buffer) =>
  createHmac("sha256", secret).update(`session:${ids}`).digest();

/** Cookie format: sessionId.userId.signature */
export function signCookie({ sessionId, userId }: SessionIds, secret: string | Buffer): string {
  const ids = `${sessionId}.${userId}`;
  return `${ids}.${sign(ids, secret).toString("hex")}`;
}

/** The ids in the cookie, or null if the signature is invalid. */
export function readCookie(cookie: string, secret: string | Buffer): SessionIds | null {
  const [sessionId, userId, signature = ""] = cookie.split(".");
  const expected = sign(`${sessionId}.${userId}`, secret);
  const given = Buffer.from(signature, "hex");
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  return { sessionId, userId };
}

export async function startSession(userId: string): Promise<string> {
  const [session] = await db
    .insert(sessions)
    .values({ userId, expiresAt: new Date(Date.now() + SESSION_MAX_AGE) })
    .returning({ id: sessions.id });
  return session.id;
}

export async function endSession(sessionId: string): Promise<void> {
  await db.update(sessions).set({ revokedAt: new Date() }).where(eq(sessions.id, sessionId));
}

/** The logged-in user, or null if the session is no longer valid. */
export async function loadSessionUser({ sessionId, userId }: SessionIds) {
  const now = Date.now();
  const [row] = await db
    .select({ user: users, lastUsedAt: sessions.lastUsedAt })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .where(
      and(
        eq(sessions.id, sessionId),
        eq(sessions.userId, userId),
        isNull(sessions.revokedAt),
        gt(sessions.expiresAt, new Date(now)),
        gt(sessions.lastUsedAt, new Date(now - IDLE_LIMIT)),
      ),
    )
    .limit(1);
  if (!row) return null;

  const account = await openAccount(row.user);
  if (!account) return null;

  const user = await liftExpiredRestriction(account);
  if (user.accountStatus === "banned") {
    await endSession(sessionId);
    return null;
  }

  // Limits how often the session is updated.
  if (now - row.lastUsedAt.getTime() > 5 * MINUTE) {
    await db.update(sessions).set({ lastUsedAt: new Date(now) }).where(eq(sessions.id, sessionId));
  }
  return user;
}
