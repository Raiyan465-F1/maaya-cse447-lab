/** Key rotation. Server-only. */
import { createKey } from "@/lib/crypto/client";
import { findActiveKey, replaceKey } from "@/lib/keys/store";
import { moveRowsToKey } from "@/lib/private-data";

/** Rotates a key ("content" or a user id). Returns null if the key does not exist. */
export async function rotateKey(id: string) {
  const current = await findActiveKey(id);
  if (!current) return null;

  const next = await createKey(current.owner, current.purpose, current.version + 1);
  await replaceKey(next);
  return { version: next.version, ...(await moveRowsToKey(next)) };
}
