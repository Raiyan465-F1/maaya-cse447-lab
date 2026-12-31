/**
 * Registration, login checks, two-step login, sessions and key rotation, in the database from .env.
 * Deletes everything it makes. Run with: npm run test:accounts
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { after, before, test } from "node:test";
import { parseEnv } from "node:util";
import { and, eq, inArray } from "drizzle-orm";
import { startService } from "@/lib/crypto/start-service";
import { getDoctors } from "@/lib/doctors";
import { getModerationSnapshot, updateUserModerationStatus } from "@/lib/moderation-server";
import { rotateKey } from "@/lib/keys/rotation";
import { findActiveKey, loadKeys, userOwner } from "@/lib/keys/store";
import { openRow, sealRow, sealRows, updateUser, updateUserAccess } from "@/lib/private-data";
import { loadSessionUser, endSession, readCookie, signCookie, startSession } from "@/lib/session";
import { checkCode, codeAt, confirmTwoStep, findStep, startTwoStep, toBase32, turnOffTwoStep } from "@/lib/two-step";
import { createUser, findUserByEmail, openAccount } from "@/lib/users";
import { db } from "@/src/db";
import { cryptoKeys, cycleLogs, doctorProfiles, sessions, users } from "@/src/schema";

let service: Awaited<ReturnType<typeof startService>>;
const email = `${randomUUID()}@example.invalid`;
let userId: string;
let otherId: string;

const loadUser = async () => (await db.select().from(users).where(eq(users.id, userId)))[0];
const openUser = async () => (await openAccount(await loadUser()))!;
const changeInDatabase = (changes: Partial<typeof users.$inferInsert>) =>
  db.update(users).set(changes).where(eq(users.id, userId));

before(async () => {
  service = await startService(parseEnv(readFileSync(".env.crypto.local", "utf8")));
  userId = (await createUser({ name: "Test Person", email: ` ${email.toUpperCase()} `, password: "password-1", role: "doctor" }))!;
  otherId = (await createUser({ email: `other-${email}`, password: "password-2", role: "user" }))!;
});

after(async () => {
  try {
    const ids = [userId, otherId].filter(Boolean);
    await db.delete(users).where(inArray(users.id, ids));
    await db.delete(cryptoKeys).where(inArray(cryptoKeys.owner, ids.map(userOwner)));
  } finally {
    service?.kill();
  }
});

test("a new user is unreadable in the database and is found by email", async () => {
  const row = await loadUser();
  assert.equal(JSON.stringify(row).match(/test person|example\.invalid|password-1/i), null);
  assert.equal((await findUserByEmail(email))?.id, userId);
  assert.equal((await openAccount(row))?.email, email);
});

test("an email can only register once, even twice at the same moment", async () => {
  assert.equal(await createUser({ email, password: "password-3", role: "user" }), null);

  const raceEmail = `race-${email}`;
  const keyCount = async () => (await db.select({ id: cryptoKeys.id }).from(cryptoKeys)).length;
  const keysBefore = await keyCount();
  const register = () => createUser({ email: raceEmail, password: "password-4", role: "user" });
  const ids = await Promise.all([register(), register()]);
  const created = ids.filter((id) => id !== null);
  await db.delete(users).where(inArray(users.id, created));
  await db.delete(cryptoKeys).where(inArray(cryptoKeys.owner, created.map(userOwner)));
  assert.equal(created.length, 1);
  assert.equal(await keyCount(), keysBefore, "the refused registration leaves no key behind");
});

test("role, password and email index cannot be changed directly in the database", async () => {
  const [row, other] = [await loadUser(), (await findUserByEmail(`other-${email}`))!];
  for (const change of [
    { role: "admin" as const },
    { passwordHash: other.passwordHash },
    { emailIndex: "someone-else" },
    // Replacing the encrypted row with a plain one
    { encryptedData: null, mac: null, role: "admin" as const },
  ]) {
    await changeInDatabase(change);
    assert.equal(await openAccount(await loadUser()), null, JSON.stringify(Object.keys(change)));
    await changeInDatabase(row);
  }
  assert.ok(await openAccount(await loadUser()));
});

test("a cookie with a changed user or signature is refused", () => {
  const ids = { sessionId: randomUUID(), userId: randomUUID() };
  const cookie = signCookie(ids, "secret");
  assert.deepEqual(readCookie(cookie, "secret"), ids);
  assert.equal(readCookie(cookie.replace(ids.userId, randomUUID()), "secret"), null);
  assert.equal(readCookie(cookie, "other secret"), null);
  assert.equal(readCookie(`${ids.sessionId}.${ids.userId}`, "secret"), null);
  assert.equal(readCookie("", "secret"), null);
});

test("a session follows role changes, and stops after logout, a ban or too long", async () => {
  const session = { sessionId: await startSession(userId), userId };
  assert.equal((await loadSessionUser(session))?.role, "doctor");
  assert.equal(await loadSessionUser({ ...session, userId: otherId }), null);

  await updateUserAccess(userId, { role: "admin" });
  assert.equal((await loadSessionUser(session))?.role, "admin");
  await updateUserAccess(userId, { role: "doctor" });

  await endSession(session.sessionId);
  assert.equal(await loadSessionUser(session), null);

  const idle = { sessionId: await startSession(userId), userId };
  await db.update(sessions).set({ lastUsedAt: new Date(Date.now() - 25 * 3600_000) }).where(eq(sessions.id, idle.sessionId));
  assert.equal(await loadSessionUser(idle), null);

  const banned = { sessionId: await startSession(userId), userId };
  await updateUserAccess(userId, { accountStatus: "banned" });
  assert.equal(await loadSessionUser(banned), null);
  await updateUserAccess(userId, { accountStatus: "active" });
  assert.equal(await loadSessionUser(banned), null, "a ban ends the session for good");
});

test("a finished ban is lifted, also with several requests at once", async () => {
  const session = { sessionId: await startSession(userId), userId };
  await updateUserAccess(userId, { accountStatus: "suspended", restrictionEndsAt: new Date(Date.now() - 1000) });
  const loaded = await Promise.all([1, 2, 3].map(() => loadSessionUser(session)));
  assert.deepEqual(loaded.map((user) => user?.accountStatus), ["active", "active", "active"]);
  const user = await openAccount(await loadUser());
  assert.equal(user?.accountStatus, "active");
  assert.equal(user?.restrictionEndsAt, null);
});

test("rotating a user's key moves their rows, and old data still opens", async () => {
  await updateUser(userId, { location: "Dhaka", notifySystem: false });
  await db.insert(doctorProfiles).values(await sealRow("doctorProfiles", { userId, bio: "My bio" }));
  // More than one batch
  const logs = Array.from({ length: 30 }, (_, i) => ({ userId, notes: `Log ${i}` }));
  await db.insert(cycleLogs).values(await sealRows("cycleLogs", logs));
  const [tampered] = await db.select().from(cycleLogs).where(eq(cycleLogs.userId, userId)).limit(1);
  await db.update(cycleLogs).set({ mac: "wrong" }).where(eq(cycleLogs.id, tampered.id));
  const otherBefore = await findUserByEmail(`other-${email}`);

  assert.deepEqual(await rotateKey(userId), { version: 2, moved: 31, refused: 1 });

  const row = await loadUser();
  assert.equal(row.keyVersion, 2);
  const user = await openAccount(row);
  assert.equal(user?.location, "Dhaka");
  assert.equal(user?.notifySystem, false);
  const [profile] = await db.select().from(doctorProfiles).where(eq(doctorProfiles.userId, userId));
  assert.equal((await openRow("doctorProfiles", profile))?.bio, "My bio");

  assert.equal((await findActiveKey(userId))?.version, 2);
  const [old] = await db
    .select()
    .from(cryptoKeys)
    .where(and(eq(cryptoKeys.owner, userOwner(userId)), eq(cryptoKeys.version, 1)));
  assert.equal(old.status, "retired");
  assert.equal((await loadKeys("user", [userOwner(userId)])).length, 2);
  assert.deepEqual(await findUserByEmail(`other-${email}`), otherBefore);
  assert.equal(await rotateKey(randomUUID()), null);
});

test("a doctor's name and profile are decrypted for other pages", async () => {
  const doctors = await getDoctors([userId, otherId, null]);
  assert.equal(doctors.get(userId)?.displayName, "Test Person");
  assert.equal(doctors.get(userId)?.profile?.bio, "My bio");
  assert.equal(doctors.get(otherId)?.displayName, `Other ${email.split("@")[0].split("-").map((part) => part[0].toUpperCase() + part.slice(1)).join(" ")}`);
  assert.equal(doctors.get(otherId)?.profile, null);
  assert.ok(!("passwordHash" in doctors.get(userId)!));
});

test("suspending from the moderation page keeps the MAC right, and a tampered user is flagged", async () => {
  assert.equal(await updateUserModerationStatus(userId, "suspended", null), true);
  assert.equal((await openAccount(await loadUser()))?.accountStatus, "suspended");
  assert.equal(await updateUserModerationStatus(randomUUID(), "active", null), false);

  await changeInDatabase({ accountStatus: "active" });
  const listed = (await getModerationSnapshot()).users;
  assert.equal(listed.find((user) => user.id === userId)?.name, "Changed outside Maaya");
  assert.equal(listed.find((user) => user.id === otherId)?.email, `other-${email}`);
  await assert.rejects(updateUserModerationStatus(userId, "active", null));
  await changeInDatabase({ accountStatus: "suspended" });
  assert.equal(await updateUserModerationStatus(userId, "active", null), true);
});

test("codes match the examples in the TOTP standard (RFC 6238)", () => {
  const secret = Buffer.from("12345678901234567890");
  for (const [seconds, code] of [[59, "287082"], [1111111109, "081804"], [20000000000, "353130"]] as const) {
    assert.equal(codeAt(secret.toString("hex"), Math.floor(seconds / 30)), code);
    assert.equal(findStep(secret.toString("hex"), code, (seconds + 30) * 1000), Math.floor(seconds / 30));
    assert.equal(findStep(secret.toString("hex"), code, (seconds + 90) * 1000), null);
  }
  assert.equal(toBase32(secret), "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ");
});

test("two-step login: codes work once, survive a rotation, and cannot be guessed or removed", async () => {
  // Each check needs a code that was not used yet, so this forgets the last one instead of waiting.
  const freshCode = async () => {
    await changeInDatabase({ totpLastStep: null });
    return codeAt((await openUser()).totpSecret!, Math.floor(Date.now() / 30_000));
  };

  const { key, uri } = await startTwoStep(await openUser());
  assert.ok(uri.includes(key));
  assert.equal((await loadUser()).totpEnabled, false, "not on before the first correct code");
  const wrong = await confirmTwoStep(await openUser(), "000000x");
  assert.equal(wrong, "wrong");
  const backupCodes = await confirmTwoStep(await openUser(), await freshCode());
  assert.ok(Array.isArray(backupCodes) && backupCodes.length === 8);

  const row = await loadUser();
  const secret = (await openUser()).totpSecret!;
  assert.equal(row.totpEnabled, true);
  assert.equal(row.totpSecret, null);
  for (const hidden of [secret, key, backupCodes[0]]) assert.ok(!JSON.stringify(row).includes(hidden));

  await rotateKey(userId);
  const code = await freshCode();
  const user = await openUser();
  const same = await Promise.all([checkCode(user, code), checkCode(user, code)]);
  assert.deepEqual(same.sort(), ["ok", "wrong"], "the same code twice at the same moment");
  const backup = await Promise.all([1, 2].map(() => checkCode(user, backupCodes[0].replace(/(.{4})/g, "$1 "))));
  assert.deepEqual(backup.sort(), ["ok", "wrong"]);
  assert.equal(await checkCode(await openUser(), backupCodes[0]), "wrong");

  await changeInDatabase({ totpEnabled: false });
  assert.equal(await openAccount(await loadUser()), null, "switching it off in the database");
  await changeInDatabase({ totpEnabled: true });

  await changeInDatabase({ totpTries: 0 });
  const guesses = await Promise.all(Array.from({ length: 8 }, () => checkCode(user, "1")));
  assert.equal(guesses.filter((result) => result === "locked").length, 3);
  assert.equal(await checkCode(await openUser(), await freshCode()), "locked", "even a correct code");
  await changeInDatabase({ totpTriedAt: new Date(Date.now() - 16 * 60_000) });
  assert.equal(await turnOffTwoStep(await openUser(), "1"), "wrong");
  assert.equal(await turnOffTwoStep(await openUser(), await freshCode()), "ok");
  const off = await openUser();
  assert.deepEqual([off.totpEnabled, off.totpSecret, off.totpBackupCodes], [false, null, null]);
});

test("two rotations of one key at the same moment make one new version", async () => {
  const results = await Promise.allSettled([rotateKey(otherId), rotateKey(otherId)]);
  assert.deepEqual(results.map((result) => result.status).sort(), ["fulfilled", "rejected"]);
  assert.equal((await findActiveKey(otherId))?.version, 2);
  assert.ok(await openAccount((await findUserByEmail(`other-${email}`))!));
});
