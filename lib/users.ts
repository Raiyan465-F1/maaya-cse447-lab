/** Creates and finds users. Server-only. */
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

/** Finds the encrypted user row by email. */
export async function findUserByEmail(email: string): Promise<UserRow | undefined> {
  const emailIndex = await blindIndex("email", normalizeEmail(email));
  const [row] = await db.select().from(users).where(eq(users.emailIndex, emailIndex)).limit(1);
  return row;
}

/** Decrypts the user logging in. Returns null if the row was modified. */
export async function openAccount(row: UserRow): Promise<UserRow | null> {
  const user = await openRow("users", row);
  if (!user) console.error(`User ${row.id} was changed outside Maaya. Access refused.`);
  return user;
}

/** Returns the new user's id, or null if the email is taken. */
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
  // Nothing is inserted if another request took the email first.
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
