/** Stores and loads encrypted key records. Server-only. */
import { and, asc, eq, inArray } from "drizzle-orm";
import { type KeyPurpose, type KeyRecord, createKey } from "@/lib/crypto/client";
import { db } from "@/src/db";
import { cryptoKeys } from "@/src/schema";

/** Owner of the shared content key. */
export const CONTENT_OWNER = "maaya";

/** Owner of a user's own key. */
export const userOwner = (userId: string) => `user:${userId}`;

function toRecord(row: typeof cryptoKeys.$inferSelect): KeyRecord {
  return {
    owner: row.owner,
    purpose: row.purpose,
    algorithm: row.algorithm,
    version: row.version,
    public_key: row.publicKey,
    private_key: row.encryptedPrivateKey,
    mac: row.mac,
  };
}

function toRow(key: KeyRecord): typeof cryptoKeys.$inferInsert {
  return {
    owner: key.owner,
    purpose: key.purpose,
    algorithm: key.algorithm,
    version: key.version,
    publicKey: key.public_key,
    encryptedPrivateKey: key.private_key,
    mac: key.mac,
  };
}

/** Saves a key, or keeps the one that already exists for the owner. */
export async function saveKey(key: KeyRecord): Promise<void> {
  await db.insert(cryptoKeys).values(toRow(key)).onConflictDoNothing();
}

export async function deleteUserKeys(userId: string): Promise<void> {
  await db.delete(cryptoKeys).where(eq(cryptoKeys.owner, userOwner(userId)));
}

/** Retires the active key and saves the next version in one transaction. */
export async function replaceKey(next: KeyRecord): Promise<void> {
  await db.batch([
    db
      .update(cryptoKeys)
      .set({ status: "retired", retiredAt: new Date() })
      .where(
        and(
          eq(cryptoKeys.owner, next.owner),
          eq(cryptoKeys.purpose, next.purpose),
          eq(cryptoKeys.version, next.version - 1),
        ),
      ),
    db.insert(cryptoKeys).values(toRow(next)),
  ]);
}

/** Finds a key by "content" or user id. Returns null if it does not exist. */
export async function findActiveKey(id: string): Promise<KeyRecord | null> {
  const [purpose, owner]: [KeyPurpose, string] =
    id === "content" ? ["content", CONTENT_OWNER] : ["user", userOwner(id)];
  return (await loadActive(purpose, [owner])).get(owner) ?? null;
}

/** Every version of the owners' keys. */
export async function loadKeys(purpose: KeyPurpose, owners: string[]): Promise<KeyRecord[]> {
  if (owners.length === 0) return [];
  const rows = await db
    .select()
    .from(cryptoKeys)
    .where(and(eq(cryptoKeys.purpose, purpose), inArray(cryptoKeys.owner, owners)));
  return rows.map(toRecord);
}

async function loadActive(purpose: KeyPurpose, owners: string[]) {
  const rows = await db
    .select()
    .from(cryptoKeys)
    .where(
      and(
        eq(cryptoKeys.purpose, purpose),
        eq(cryptoKeys.status, "active"),
        inArray(cryptoKeys.owner, owners),
      ),
    );
  return new Map(rows.map((row) => [row.owner, toRecord(row)]));
}

/** The active key of each owner. Creates missing keys. */
export async function activeKeys(
  purpose: KeyPurpose,
  owners: string[],
): Promise<Map<string, KeyRecord>> {
  if (owners.length === 0) return new Map();
  const keys = await loadActive(purpose, owners);
  const missing = [...new Set(owners)].filter((owner) => !keys.has(owner));
  if (missing.length === 0) return keys;

  await Promise.all(missing.map(async (owner) => saveKey(await createKey(owner, purpose))));
  const saved = await loadActive(purpose, owners);
  for (const owner of missing) {
    if (!saved.has(owner)) throw new Error("A key owner has no active key");
  }
  return saved;
}

/** All active keys, without private keys. */
export async function listActiveKeys() {
  const rows = await db
    .select({
      owner: cryptoKeys.owner,
      algorithm: cryptoKeys.algorithm,
      version: cryptoKeys.version,
      createdAt: cryptoKeys.createdAt,
    })
    .from(cryptoKeys)
    .where(eq(cryptoKeys.status, "active"))
    .orderBy(asc(cryptoKeys.id));
  return rows.map(({ owner, ...key }) => ({
    id: owner === CONTENT_OWNER ? "content" : owner.replace("user:", ""),
    ...key,
  }));
}
