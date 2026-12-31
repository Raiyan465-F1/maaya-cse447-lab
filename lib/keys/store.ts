/**
 * Key storage: saves the key records made by the crypto service, and loads them again.
 * The private keys stay encrypted here. Only the crypto service can open them.
 * Do not import this module from Client Components.
 */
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

/** If another request just saved a key for the same owner, that one is kept. */
export async function saveKey(key: KeyRecord): Promise<void> {
  await db.insert(cryptoKeys).values(toRow(key)).onConflictDoNothing();
}

/** For a registration that did not go through. */
export async function deleteUserKeys(userId: string): Promise<void> {
  await db.delete(cryptoKeys).where(eq(cryptoKeys.owner, userOwner(userId)));
}

/**
 * Rotation: retires the active key and saves the next version, both or neither. Fails if
 * another rotation of the same key got there first.
 */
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

/**
 * The key a route asks for: "content" for the shared key, otherwise a user id.
 * Null if there is no such key.
 */
export async function findActiveKey(id: string): Promise<KeyRecord | null> {
  const [purpose, owner]: [KeyPurpose, string] =
    id === "content" ? ["content", CONTENT_OWNER] : ["user", userOwner(id)];
  return (await loadActive(purpose, [owner])).get(owner) ?? null;
}

/** Every version of the owners' keys, for opening rows. */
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

/** The key that encrypts new data, per owner. An owner without a key gets one. */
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

/** For the admin page: every active key, without its private key. */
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
