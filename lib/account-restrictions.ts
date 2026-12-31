import { EditConflictError, updateUserAccess } from "@/lib/private-data";
import type { users } from "@/src/schema";

/**
 * Server-only: ends a ban or suspension whose time is over, and returns the user as they are now.
 * Do not import this module from Client Components.
 */
export async function liftExpiredRestriction<
  U extends Pick<typeof users.$inferSelect, "id" | "accountStatus" | "restrictionEndsAt">,
>(user: U): Promise<U> {
  const isOver =
    (user.accountStatus === "banned" || user.accountStatus === "suspended") &&
    user.restrictionEndsAt !== null &&
    user.restrictionEndsAt <= new Date();
  if (!isOver) return user;

  const lifted = { accountStatus: "active" as const, restrictionEndsAt: null };
  try {
    await updateUserAccess(user.id, lifted);
  } catch (error) {
    // Another request of the same user did it at the same moment.
    if (!(error instanceof EditConflictError)) throw error;
  }
  return { ...user, ...lifted };
}
