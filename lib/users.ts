/**
 * Creating and finding users. Their private fields are encrypted, so an email is found by its
 * keyed hash instead of by the email itself.
 * Do not import this module from Client Components.
 */
import { randomUUID } from "node:crypto";
import { hash } from "bcryptjs";
import { eq } from "drizzle-orm";
import { blindIndex } from "@/lib/crypto/client";
import { deleteUserKeys } from "@/lib/keys/store";
import { openRow, sealRow } from "@/lib/private-data";
import { db } from "@/src/db";
import { users } from "@/src/schema";
import type { UserRole } from "@/src/schema/enums";

type UserRow = typeof users.$inferSelect;

const normalizeEmail = (email: string) => email.trim().toLowerCase();

/** The row as it is in the database, still encrypted. */
export async function findUserByEmail(email: string): Promise<UserRow | undefined> {
  const emailIndex = await blindIndex("email", normalizeEmail(email));
  const [row] = await db.select().from(users).where(eq(users.emailIndex, emailIndex)).limit(1);
  return row;
}

/**
 * Opens the user who is logging in. Null means the row was changed in the database.
 */
export async function openAccount(row: UserRow): Promise<UserRow | null> {
  const user = await openRow("users", row);
  if (!user) console.error(`User ${row.id} was changed outside Maaya. Access refused.`);
  return user;
}

/** Returns the new user's id, or null if the email is already registered. */
export async function createUser(input: {
  name?: string | null;
  email: string;
  password: string;
  role: UserRole;
}): Promise<string | null> {
  if (await findUserByEmail(input.email)) return null;

  const email = normalizeEmail(input.email);
  const row = await sealRow("users", {
    id: randomUUID(),
    name: input.name || null,
    email,
    emailIndex: await blindIndex("email", email),
    passwordHash: await hash(input.password, 12),
    role: input.role,
    accountStatus: "active" as const,
  });
  // Two registrations at the same moment: the unique email index lets only one in.
  const [created] = await db
    .insert(users)
    .values(row)
    .onConflictDoNothing({ target: users.emailIndex })
    .returning({ id: users.id });
  if (!created) {
    await deleteUserKeys(row.id);
    return null;
  }
  return created.id;
}
