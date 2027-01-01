/** Loads and decrypts doctors. Server-only. */
import { inArray } from "drizzle-orm";
import { getUsers, openRows } from "@/lib/private-data";
import { db } from "@/src/db";
import { doctorProfiles } from "@/src/schema";

/** The doctor's name, or one derived from the email. */
export function buildDisplayName(user: { name: string | null; email: string | null } | undefined) {
  if (user?.name?.trim()) return user.name.trim();
  const formatted = (user?.email?.split("@")[0] ?? "")
    .split(/[._-]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
  return formatted || "Doctor";
}

/** Doctors by user id. Modified accounts are left out, and a modified profile is null. */
export async function getDoctors(userIds: readonly (string | null | undefined)[]) {
  const doctors = await getUsers(userIds);
  const ids = [...doctors.keys()];
  const profiles = ids.length
    ? await openRows(
        "doctorProfiles",
        await db.select().from(doctorProfiles).where(inArray(doctorProfiles.userId, ids)),
      )
    : [];
  const profileOf = new Map(profiles.flatMap((row) => (row ? [[row.userId, row] as const] : [])));
  return new Map(
    [...doctors].map(([id, user]) => [
      id,
      { ...user, displayName: buildDisplayName(user), profile: profileOf.get(id) ?? null },
    ]),
  );
}
