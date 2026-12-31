/**
 * Two-step login: the password, then a code from an authenticator app (TOTP, RFC 6238).
 * The app and Maaya share a secret. Both make the same code from the secret and the time.
 * The secret and the backup codes are private fields of the user, so they are encrypted with
 * the user's ECC key, covered by the MAC, and moved by key rotation.
 * Do not import this module from Client Components.
 */
import { createHmac, randomBytes, randomInt } from "node:crypto";
import { and, eq, isNull, lt, or, sql } from "drizzle-orm";
import { EditConflictError, saveUser, updateUser } from "@/lib/private-data";
import { db } from "@/src/db";
import { users } from "@/src/schema";

type User = typeof users.$inferSelect;
export type CodeResult = "ok" | "wrong" | "locked";

const STEP_SECONDS = 30;
const MAX_TRIES = 5;
const LOCK_MINUTES = 15;
const BACKUP_CODES = 8;

/** The 6-digit code of one 30-second step. The secret is in hex. */
export function codeAt(secret: string, step: number): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const hash = createHmac("sha1", Buffer.from(secret, "hex")).update(counter).digest();
  // The last 4 bits of the hash say which 4 bytes to use. The first bit of those is dropped.
  const start = hash[hash.length - 1] & 15;
  const number = hash.readUInt32BE(start) & 0x7fffffff;
  return String(number % 1_000_000).padStart(6, "0");
}

/** The step a code belongs to, or null. One step early or late is fine, for slow clocks. */
export function findStep(secret: string, code: string, now = Date.now()): number | null {
  const current = Math.floor(now / 1000 / STEP_SECONDS);
  return [current, current - 1, current + 1].find((step) => codeAt(secret, step) === code) ?? null;
}

/** Authenticator apps want the secret in base32: 5 bits per character. */
export function toBase32(bytes: Buffer): string {
  const bits = [...bytes].map((byte) => byte.toString(2).padStart(8, "0")).join("");
  return (bits.match(/.{1,5}/g) ?? [])
    .map((five) => "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567"[parseInt(five.padEnd(5, "0"), 2)])
    .join("");
}

const newBackupCode = () => String(randomInt(10 ** 12)).padStart(12, "0");

/**
 * Counts this try before the code is checked, so many requests at the same moment cannot get
 * past the limit. False if there were too many wrong codes.
 */
async function countTry(userId: string): Promise<boolean> {
  const lockEnds = sql`${users.totpTriedAt} + make_interval(mins => ${LOCK_MINUTES})`;
  const counted = await db
    .update(users)
    .set({
      totpTries: sql`case when ${lockEnds} < now() then 1 else ${users.totpTries} + 1 end`,
      totpTriedAt: sql`now()`,
    })
    .where(
      and(
        eq(users.id, userId),
        or(lt(users.totpTries, MAX_TRIES), sql`${lockEnds} < now()`),
      ),
    )
    .returning({ id: users.id });
  return counted.length === 1;
}

/** Marks a step as used. False if it, or a later one, was used before. */
async function markStepUsed(userId: string, step: number): Promise<boolean> {
  const used = await db
    .update(users)
    .set({ totpLastStep: step, totpTries: 0 })
    .where(and(eq(users.id, userId), or(isNull(users.totpLastStep), lt(users.totpLastStep, step))))
    .returning({ id: users.id });
  return used.length === 1;
}

/** Removes a backup code. False if there is no such code, or another request just used it. */
async function spendBackupCode(user: User, code: string): Promise<boolean> {
  const codes = user.totpBackupCodes ?? [];
  if (!codes.includes(code)) return false;
  try {
    await saveUser(user, { totpBackupCodes: codes.filter((c) => c !== code), totpTries: 0 });
    return true;
  } catch (error) {
    if (error instanceof EditConflictError) return false;
    throw error;
  }
}

/** Checks a code from the app, or a backup code. Each one works only once. */
export async function checkCode(user: User, input: string): Promise<CodeResult> {
  if (!(await countTry(user.id))) return "locked";
  const code = input.replace(/\D/g, "");
  const step = user.totpSecret === null ? null : findStep(user.totpSecret, code);
  const correct = step === null ? await spendBackupCode(user, code) : await markStepUsed(user.id, step);
  return correct ? "ok" : "wrong";
}

/** Step 1 of turning it on: a new secret, to scan as a QR code. Login does not ask for codes yet. */
export async function startTwoStep(user: User): Promise<{ key: string; uri: string }> {
  const secret = randomBytes(20);
  await saveUser(user, { totpSecret: secret.toString("hex"), totpBackupCodes: null });
  const key = toBase32(secret);
  const uri = `otpauth://totp/Maaya:${encodeURIComponent(user.email ?? "")}?secret=${key}&issuer=Maaya`;
  return { key, uri };
}

/** Step 2: a correct code shows that the app has the secret. Returns the backup codes. */
export async function confirmTwoStep(user: User, input: string): Promise<Exclude<CodeResult, "ok"> | string[]> {
  const result = await checkCode(user, input);
  if (result !== "ok") return result;
  const totpBackupCodes = Array.from({ length: BACKUP_CODES }, newBackupCode);
  await saveUser(user, { totpEnabled: true, totpBackupCodes });
  return totpBackupCodes;
}

export async function turnOffTwoStep(user: User, input: string): Promise<CodeResult> {
  const result = await checkCode(user, input);
  if (result === "ok") {
    await updateUser(user.id, { totpEnabled: false, totpSecret: null, totpBackupCodes: null });
  }
  return result;
}
