/**
 * Key rotation: makes the next version of a key, retires the old one, and moves the rows over.
 * Do not import this module from Client Components.
 */
import { createKey } from "@/lib/crypto/client";
import { findActiveKey, replaceKey } from "@/lib/keys/store";
import { moveRowsToKey } from "@/lib/private-data";

/**
 * Takes "content" or a user id. Returns null if there is no such key.
 *
 * The retired key is kept, so a row that was not moved still opens: for example one saved
 * while this was running, or if this stopped halfway. The next rotation moves it.
 */
export async function rotateKey(id: string) {
  const current = await findActiveKey(id);
  if (!current) return null;

  const next = await createKey(current.owner, current.purpose, current.version + 1);
  await replaceKey(next);
  return { version: next.version, ...(await moveRowsToKey(next)) };
}
