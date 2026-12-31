/**
 * Saves, opens and tampers with real rows in the database from .env, then deletes them.
 * Run with: npm run test:private-data
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { after, before, test } from "node:test";
import { parseEnv } from "node:util";
import { eq, inArray } from "drizzle-orm";
import { startService } from "@/lib/crypto/start-service";
import { activeKeys, userOwner } from "@/lib/keys/store";
import { getUsers, openRow, openRows, sealEdit, sealRow, sealRows, updateUserAccess } from "@/lib/private-data";
import { db } from "@/src/db";
import { comments, cryptoKeys, cycleLogs, forumPosts, users } from "@/src/schema";

let service: Awaited<ReturnType<typeof startService>>;
const userId = randomUUID();
const plainUserId = randomUUID();
let postId: number;

const loadUser = async (id = userId) => (await db.select().from(users).where(eq(users.id, id)))[0];
const loadPost = async () => (await db.select().from(forumPosts).where(eq(forumPosts.id, postId)))[0];

before(async () => {
  // The real master keys, because the content key made here stays in the database.
  service = await startService(parseEnv(readFileSync(".env.crypto.local", "utf8")));
  await db.insert(users).values([
    await sealRow("users", {
      id: userId,
      name: "Test Person",
      email: `${userId}@example.invalid`,
      passwordHash: "none",
      role: "user" as const,
      accountStatus: "active" as const,
    }),
  ]);
  await db.insert(users).values({
    id: plainUserId,
    name: "Plain Person",
    email: `${plainUserId}@example.invalid`,
    passwordHash: "none",
    role: "user",
  });
  const post = await sealRow("forumPosts", {
    title: "Secret title",
    content: "আমার প্রশ্ন ".repeat(40),
    tags: ["one", "two"],
    authorId: userId,
  });
  [{ id: postId }] = await db.insert(forumPosts).values(post).returning({ id: forumPosts.id });
});

after(async () => {
  try {
    if (postId) await db.delete(forumPosts).where(eq(forumPosts.id, postId));
    await db.delete(users).where(inArray(users.id, [userId, plainUserId]));
    await db.delete(cryptoKeys).where(eq(cryptoKeys.owner, userOwner(userId)));
  } finally {
    service?.kill();
  }
});

test("a saved row has no plaintext, and opens correctly", async () => {
  const [user, post] = await Promise.all([loadUser(), loadPost()]);
  assert.equal(JSON.stringify([user, post]).match(/Test Person|example\.invalid|Secret title|আমার|"one"/), null);

  const opened = await openRow("forumPosts", post);
  assert.equal(opened?.title, "Secret title");
  assert.equal(opened?.content, "আমার প্রশ্ন ".repeat(40));
  assert.deepEqual(opened?.tags, ["one", "two"]);
});

test("the key table holds no readable private key, and two requests make one key", async () => {
  const owner = userOwner(userId);
  await db.delete(cryptoKeys).where(eq(cryptoKeys.owner, `${owner}-race`));
  const [a, b] = await Promise.all([activeKeys("user", [`${owner}-race`]), activeKeys("user", [`${owner}-race`])]);
  await db.delete(cryptoKeys).where(eq(cryptoKeys.owner, `${owner}-race`));
  assert.deepEqual(a, b);

  const [key] = await db.select().from(cryptoKeys).where(eq(cryptoKeys.owner, owner));
  assert.equal(key.algorithm, "ecc");
  assert.ok(key.encryptedPrivateKey.length > 500, "an RSA block, not a 64 digit number");
});

test("editing keeps the other fields and does not touch votes", async () => {
  const opened = (await openRow("forumPosts", await loadPost()))!;
  await db.update(forumPosts).set({ upvotes: 7 }).where(eq(forumPosts.id, postId));
  await db.update(forumPosts).set(await sealEdit("forumPosts", opened, { title: "New title" })).where(eq(forumPosts.id, postId));

  const edited = await openRow("forumPosts", await loadPost());
  assert.equal(edited?.title, "New title");
  assert.deepEqual(edited?.tags, ["one", "two"]);
  assert.equal(edited?.upvotes, 7);
  assert.equal(edited?.recordUid, opened.recordUid);
});

test("columns left out get their defaults, encrypted", async () => {
  await db.insert(cycleLogs).values(await sealRow("cycleLogs", { userId, startDate: "2026-12-01" }));
  const [row] = await db.select().from(cycleLogs).where(eq(cycleLogs.userId, userId));
  assert.equal(row.startDate, null);
  assert.equal(row.predictedCycleLength, null);
  const opened = await openRow("cycleLogs", row);
  assert.equal(opened?.startDate, "2026-12-01");
  assert.equal(opened?.predictedCycleLength, 28);
});

test("one tampered row is null and the others still open", async () => {
  const saved = await db
    .insert(comments)
    .values(await sealRows("comments", ["first", "second", "third"].map((content) => ({ postId, authorId: userId, content }))))
    .returning();
  // Copying a whole encrypted comment over another one, except the unique record id
  const { encryptedData, mac } = saved[0];
  await db.update(comments).set({ encryptedData, mac }).where(eq(comments.id, saved[1].id));

  const rows = await db.select().from(comments).where(eq(comments.postId, postId)).orderBy(comments.id);
  assert.deepEqual((await openRows("comments", rows)).map((row) => row?.content ?? null), ["first", null, "third"]);
});

test("changing the author in the database is detected", async () => {
  await db.update(forumPosts).set({ authorId: plainUserId }).where(eq(forumPosts.id, postId));
  assert.equal(await openRow("forumPosts", await loadPost()), null);
  await db.update(forumPosts).set({ authorId: userId }).where(eq(forumPosts.id, postId));
  assert.ok(await openRow("forumPosts", await loadPost()));
});

test("a role can be changed through Maaya but not directly in the database", async () => {
  const ends = new Date("2027-01-31T10:20:30.123Z");
  assert.equal(await updateUserAccess(userId, { accountStatus: "suspended", restrictionEndsAt: ends }), true);
  const user = await openRow("users", await loadUser());
  assert.equal(user?.accountStatus, "suspended");
  assert.equal(user?.restrictionEndsAt?.getTime(), ends.getTime());
  assert.equal(user?.name, "Test Person");

  await db.update(users).set({ role: "admin" }).where(eq(users.id, userId));
  assert.equal(await openRow("users", await loadUser()), null);
  assert.equal((await getUsers([userId])).size, 0);
  await assert.rejects(updateUserAccess(userId, { accountStatus: "active" }));
  await db.update(users).set({ role: "user" }).where(eq(users.id, userId));
  assert.equal(await updateUserAccess(randomUUID(), { role: "admin" }), false);
});

test("a row written without encryption is refused", async () => {
  const names = await getUsers([userId, plainUserId, null, userId]);
  assert.equal(names.get(userId)?.name, "Test Person");
  assert.equal(names.has(plainUserId), false);
  await assert.rejects(updateUserAccess(plainUserId, { role: "admin" }));
});
