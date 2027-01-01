import { EditConflictError, updateUserAccess } from "@/lib/private-data";
import type { users } from "@/src/schema";

/** Ends an expired ban or suspension and returns the current user. Server-only. */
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
    // Already updated by another request.
    if (!(error instanceof EditConflictError)) throw error;
  }
  return { ...user, ...lifted };
}
