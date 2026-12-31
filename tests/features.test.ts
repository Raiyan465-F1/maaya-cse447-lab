/**
 * Uses the running app like a browser does, one test per requirement of the lab project, and
 * looks at the rows in the database. Deletes what it makes.
 * Run with: npm run test:features   (while npm run dev:all is running)
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { after, before, test } from "node:test";
import { parseEnv } from "node:util";
import { and, eq, inArray, notInArray } from "drizzle-orm";
import { userOwner } from "@/lib/keys/store";
import { updateUserAccess } from "@/lib/private-data";
import { codeAt } from "@/lib/two-step";
import { findUserByEmail } from "@/lib/users";
import { db } from "@/src/db";
import {
  alerts, comments, cryptoKeys, cycleLogs, doctorAnswers, doctorQuestions, doctorRatings, forumPostMedia,
  forumPosts, reports, sessions, symptomLogs, userCycleOnboarding, users,
} from "@/src/schema";

const APP = process.env.APP_URL ?? "http://localhost:3000";
const run = randomUUID().slice(0, 8);
/** In every text written here, so that it is easy to search for in the database. */
const SECRET = `readable-${run}`;
const PASSWORD = `password-${run}`;

/** A report also notifies the real admins, so those rows are put back afterwards. */
const REPORT_ALERT = "admin-report-queue";

class Browser {
  cookies = new Map<string, string>();

  async send(method: string, path: string, body?: unknown) {
    const form = body instanceof URLSearchParams;
    const response = await fetch(APP + path, {
      method,
      redirect: "manual",
      headers: {
        cookie: [...this.cookies].map((pair) => pair.join("=")).join("; "),
        ...(body && !form ? { "content-type": "application/json" } : {}),
      },
      body: form ? body : body ? JSON.stringify(body) : undefined,
    });
    for (const line of response.headers.getSetCookie()) {
      const [name, ...value] = line.split(";")[0].split("=");
      if (value.join("=")) this.cookies.set(name, value.join("="));
      else this.cookies.delete(name);
    }
    const text = await response.text();
    let data: any = text;
    try {
      data = JSON.parse(text);
    } catch {}
    return { status: response.status, data };
  }

  async login(email: string, password: string, code = "") {
    const { csrfToken } = (await this.send("GET", "/api/auth/csrf")).data;
    const form = new URLSearchParams({ csrfToken, email, password, code, json: "true" });
    const { data } = await this.send("POST", "/api/auth/callback/credentials", form);
    return new URL(data.url).searchParams.get("error") ?? "ok";
  }

  async logout() {
    const { csrfToken } = (await this.send("GET", "/api/auth/csrf")).data;
    await this.send("POST", "/api/auth/signout", new URLSearchParams({ csrfToken, json: "true" }));
  }

  user = async () => (await this.send("GET", "/api/auth/session")).data.user ?? null;
}

const people = ["alice", "bob", "doctor", "admin"] as const;
type Person = (typeof people)[number];
const emailOf = (name: Person) => `${name}-${SECRET}@example.invalid`;
const browsers = Object.fromEntries(people.map((name) => [name, new Browser()])) as Record<Person, Browser>;
const { alice, bob, doctor, admin } = browsers;
const ids = {} as Record<Person, string>;
let postId: number;
let commentId: number;
let questionId: number;
let otherAlerts: (typeof alerts.$inferSelect)[] = [];

/** Checks a stored row: nothing readable, something encrypted, and a MAC. */
function assertSealed(row: { encryptedData: string | null; mac: string | null }) {
  assert.equal(JSON.stringify(row).includes(run), false, "the row is readable");
  assert.ok(row.encryptedData && row.encryptedData.length > 100);
  assert.match(row.mac ?? "", /^[0-9a-f]{64}$/);
}
const postRow = async () => (await db.select().from(forumPosts).where(eq(forumPosts.id, postId)))[0];
const postIn = (forum: any) => forum.posts.find((post: any) => post.id === postId);
const forumOf = async (browser: Browser) => (await browser.send("GET", "/api/forum")).data;

before(async () => {
  const { CRYPTO_SERVICE_SECRET } = parseEnv(readFileSync(".env.crypto.local", "utf8"));
  process.env.CRYPTO_SERVICE_URL ??= "http://127.0.0.1:8447";
  process.env.CRYPTO_SERVICE_SECRET ??= CRYPTO_SERVICE_SECRET;
  otherAlerts = await db.select().from(alerts).where(eq(alerts.eventKey, REPORT_ALERT));
});

after(async () => {
  const accounts = await Promise.all(people.map((name) => findUserByEmail(emailOf(name))));
  const mine = accounts.flatMap((account) => (account ? [account.id] : []));
  if (mine.length === 0) return;
  await db.delete(forumPosts).where(inArray(forumPosts.authorId, mine));
  await db.delete(users).where(inArray(users.id, mine));
  await db.delete(cryptoKeys).where(inArray(cryptoKeys.owner, mine.map(userOwner)));
  const old = otherAlerts.map((alert) => alert.id);
  await db.delete(alerts).where(and(eq(alerts.eventKey, REPORT_ALERT), old.length ? notInArray(alerts.id, old) : undefined));
  for (const { id, ...alert } of otherAlerts) await db.update(alerts).set(alert).where(eq(alerts.id, id));
});

test("1. registration and login", async () => {
  for (const name of people) {
    const { status } = await browsers[name].send("POST", "/api/auth/register", {
      name: `${name} ${SECRET}`,
      email: emailOf(name),
      password: PASSWORD,
    });
    assert.equal(status, 201);
  }
  const again = { email: emailOf("alice").toUpperCase(), password: PASSWORD };
  assert.equal((await alice.send("POST", "/api/auth/register", again)).status, 409);
  assert.equal((await alice.send("POST", "/api/auth/register", { email: "x", password: PASSWORD })).status, 400);

  assert.equal(await alice.login(emailOf("alice"), "wrong password"), "CredentialsSignin");
  assert.equal(await alice.user(), null);
  for (const name of people) {
    assert.equal(await browsers[name].login(emailOf(name), PASSWORD), "ok");
    ids[name] = (await browsers[name].user()).id;
  }
});

test("2. user information is encrypted at registration and decrypted when read", async () => {
  const [row] = await db.select().from(users).where(eq(users.id, ids.alice));
  assertSealed(row);
  assert.equal(row.email, null);
  const { data } = await alice.send("GET", "/api/profile");
  assert.equal(data.email, emailOf("alice"));
  assert.equal(data.name, `alice ${SECRET}`);
});

test("3. passwords are hashed and salted", async () => {
  const rows = await db.select().from(users).where(inArray(users.id, [ids.alice, ids.bob]));
  for (const row of rows) assert.match(row.passwordHash, /^\$2[aby]\$\d\d\$.{53}$/);
  assert.notEqual(rows[0].passwordHash, rows[1].passwordHash, "the same password, with another salt");
});

test("4. two-step authentication", async () => {
  assert.equal((await bob.send("POST", "/api/profile/two-step", { password: "wrong" })).status, 400);
  const { data } = await bob.send("POST", "/api/profile/two-step", { password: PASSWORD });
  const base32 = new URL(data.uri).searchParams.get("secret")!;
  const bits = [...base32].map((c) => "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567".indexOf(c).toString(2).padStart(5, "0")).join("");
  const secret = Buffer.from(bits.match(/.{8}/g)!.map((byte) => parseInt(byte, 2))).toString("hex");
  const code = (change = 0) => codeAt(secret, Math.floor(Date.now() / 30_000) + change);

  const used = code();
  const { data: on } = await bob.send("PUT", "/api/profile/two-step", { code: used });
  assert.equal(on.backupCodes.length, 8);
  await bob.logout();

  assert.equal(await bob.login(emailOf("bob"), PASSWORD), "CODE_REQUIRED");
  assert.equal(await bob.login(emailOf("bob"), PASSWORD, "not it"), "CODE_WRONG");
  assert.equal(await bob.login(emailOf("bob"), PASSWORD, used), "CODE_WRONG");
  assert.equal(await bob.user(), null);
  assert.equal(await bob.login(emailOf("bob"), PASSWORD, code(1)), "ok");
  assert.equal((await bob.user()).id, ids.bob);

  const [row] = await db.select().from(users).where(eq(users.id, ids.bob));
  assert.equal(JSON.stringify(row).includes(secret) || JSON.stringify(row).includes(base32), false);
});

test("5. roles: admins and regular users", async () => {
  await updateUserAccess(ids.admin, { role: "admin" });
  await updateUserAccess(ids.doctor, { role: "doctor" });
  assert.equal((await admin.user()).role, "admin", "a new role works without logging in again");

  for (const [method, path] of [
    ["GET", "/api/admin/keys"],
    ["POST", "/api/admin/keys"],
    ["GET", "/api/admin/moderation"],
    ["POST", "/api/admin/onboard-doctor"],
    ["PATCH", `/api/admin/moderation/users/${ids.bob}`],
  ]) {
    assert.equal((await alice.send(method, path, method === "GET" ? undefined : {})).status, 403, path);
  }
  assert.equal((await admin.send("GET", "/api/admin/keys")).status, 200);
  assert.equal((await admin.send("GET", "/api/admin/moderation")).status, 200);
});

test("6. create, view and edit a profile", async () => {
  const changes = { name: `new ${SECRET}`, location: `city ${SECRET}`, likedTags: [SECRET] };
  assert.equal((await alice.send("PATCH", "/api/profile", changes)).status, 200);
  const { data } = await alice.send("GET", "/api/profile");
  assert.deepEqual([data.name, data.location, data.likedTags], Object.values(changes));
  assertSealed((await db.select().from(users).where(eq(users.id, ids.alice)))[0]);
});

test("7. create, view and edit a post", async () => {
  const post = { title: `first ${SECRET}`, content: `hello ${SECRET}`, tags: [SECRET], media: [{ kind: "image", url: `https://example.invalid/${SECRET}.png` }] };
  const created = await alice.send("POST", "/api/forum", post);
  assert.equal(created.status, 201);
  postId = created.data.posts.find((item: any) => item.title === post.title).id;
  assert.equal(postIn(created.data).media[0].url, post.media[0].url);

  const edited = { ...post, title: `second ${SECRET}` };
  assert.equal((await bob.send("PATCH", `/api/forum/posts/${postId}`, edited)).status, 403);
  assert.equal((await alice.send("PATCH", `/api/forum/posts/${postId}`, edited)).status, 200);
  const seen = postIn(await forumOf(bob));
  assert.deepEqual([seen.title, seen.content, seen.tags], [edited.title, post.content, post.tags]);

  assertSealed(await postRow());
  assertSealed((await db.select().from(forumPostMedia).where(eq(forumPostMedia.postId, postId)))[0]);

  assert.equal((await bob.send("POST", `/api/forum/posts/${postId}/vote`, { voteType: "upvote" })).data.upvotes, 1);
  const { data } = await alice.send("GET", "/api/forum/tags?sort=popular&limit=250");
  assert.deepEqual(data.tags.find((item: any) => item.tag === SECRET), { tag: SECRET, usageCount: 1, interactionCount: 1 });
});

test("8. comments and replies", async () => {
  const add = await bob.send("POST", "/api/forum/comments", { postId, content: `comment ${SECRET}` });
  assert.equal(add.status, 201);
  commentId = postIn(add.data).comments[0].id;
  const reply = await alice.send("POST", "/api/forum/comments", { postId, parentCommentId: commentId, content: `reply ${SECRET}` });
  assert.equal(postIn(reply.data).comments[0].replies[0].content, `reply ${SECRET}`);
  const edit = await bob.send("PATCH", `/api/forum/comments/${commentId}`, { content: `edited ${SECRET}` });
  assert.equal(postIn(edit.data).comments[0].content, `edited ${SECRET}`);

  const rows = await db.select().from(comments).where(eq(comments.postId, postId));
  assert.equal(rows.length, 2);
  rows.forEach(assertSealed);
});

test("9. questions, answers and ratings", async () => {
  const asked = await alice.send("POST", "/api/questions", {
    questionTitle: `question ${SECRET}`,
    questionText: `details ${SECRET}`,
    isAnonymous: true,
    selectedDoctorUserId: undefined,
  });
  assert.equal(asked.status, 201);
  assert.equal("encryptedData" in asked.data, false);
  questionId = asked.data.id;

  const seen = (await doctor.send("GET", "/api/questions")).data.find((item: any) => item.id === questionId);
  assert.match(seen.questionText, new RegExp(`^question ${SECRET}`));
  assert.deepEqual([seen.userId, seen.userEmail], [null, null], "an anonymous question does not say who asked");

  const answer = { answerText: `answer ${SECRET}` };
  assert.equal((await bob.send("POST", `/api/questions/${questionId}/answers`, answer)).status, 403);
  assert.equal((await doctor.send("POST", `/api/questions/${questionId}/answers`, answer)).status, 201);
  const mine = (await alice.send("GET", `/api/questions/mine/${questionId}`)).data;
  assert.deepEqual([mine.status, mine.answers[0].answerText], ["answered", answer.answerText]);
  assert.equal((await bob.send("GET", `/api/questions/${questionId}/answers`)).status, 403);
  assert.equal((await new Browser().send("GET", `/api/questions/${questionId}/answers`)).status, 401);

  for (const [rating, status] of [[4, 201], [5, 200]]) {
    const rated = await alice.send("POST", `/api/doctors/${ids.doctor}/rate`, { rating, comment: `rating ${SECRET}` });
    assert.equal(rated.status, status);
  }
  const { rating } = (await alice.send("GET", `/api/doctors/${ids.doctor}/rate`)).data;
  assert.deepEqual([rating.rating, rating.comment], [5, `rating ${SECRET}`]);

  assertSealed((await db.select().from(doctorQuestions).where(eq(doctorQuestions.id, questionId)))[0]);
  assertSealed((await db.select().from(doctorAnswers).where(eq(doctorAnswers.questionId, questionId)))[0]);
  assertSealed((await db.select().from(doctorRatings).where(eq(doctorRatings.userId, ids.alice)))[0]);
});

test("10. notifications and reports", async () => {
  const list = (await alice.send("GET", "/api/notifications")).data.notifications;
  assert.ok(list.some((item: any) => `${item.title} ${item.message}`.includes(SECRET)));
  assert.equal((await alice.send("PATCH", `/api/notifications/${list[0].id}`, { isRead: true })).status, 200);
  const stored = await db.select().from(alerts).where(inArray(alerts.userId, Object.values(ids)));
  assert.ok(stored.length >= 3);
  stored.forEach(assertSealed);

  const reason = `reason ${SECRET}`;
  assert.equal((await bob.send("POST", `/api/forum/posts/${postId}/report`, { reason })).status, 201);
  assert.equal((await alice.send("POST", `/api/forum/comments/${commentId}/report`, { reason })).status, 201);
  const { data } = await admin.send("GET", "/api/admin/moderation");
  const seen = data.reports.filter((report: any) => report.reason === reason);
  assert.equal(seen.length, 2);
  assert.ok(seen.every((report: any) => report.target.content.includes(SECRET)));
  (await db.select().from(reports).where(eq(reports.postId, postId))).forEach(assertSealed);
});

test("11. health data", async () => {
  const day = (back: number) => new Date(Date.now() - back * 86_400_000).toISOString().slice(0, 10);
  const onboarding = { averageCycleLength: 30, averagePeriodLength: 4, height: SECRET.slice(0, 20), weight: "55", regularity: "mostly", periodSymptoms: [SECRET], concerns: [], notificationsEnabled: true };
  assert.equal((await alice.send("POST", "/api/cycle-tracking/onboarding", onboarding)).status, 200);
  assert.equal((await alice.send("POST", "/api/cycle-tracking/onboarding", { ...onboarding, averageCycleLength: 29 })).status, 200);

  // The older cycle is saved last, so the order has to come from the dates.
  assert.equal((await alice.send("POST", "/api/cycle-tracking", { startDate: day(3) })).status, 200);
  assert.equal((await alice.send("POST", "/api/cycle-tracking", { startDate: day(33), endDate: day(29) })).status, 200);
  const ended = await alice.send("PUT", "/api/cycle-tracking", { endDate: day(0) });
  assert.deepEqual([ended.data.cycleLog.startDate, ended.data.cycleLog.actualCycleLength], [day(3), 4]);
  const { cycleLogs: logs } = (await alice.send("GET", "/api/cycle-tracking")).data;
  assert.deepEqual(logs.map((log: any) => log.startDate), [day(3), day(33)]);

  const symptoms = { mood: "calm", weight: "56", sexDrive: SECRET };
  assert.equal((await alice.send("POST", "/api/cycle-tracking/symptoms", symptoms)).data.symptomLog.symptoms.sexDrive, SECRET);
  const analytics = (await alice.send("GET", "/api/cycle-tracking/analytics")).data;
  assert.deepEqual([analytics.dayOfCycle, analytics.cycleAverageDays, analytics.userStats.weight], [4, 30, "56"]);
  assert.equal((await alice.send("GET", "/api/cycle-tracking/status")).status, 200);

  const cycles = await db.select().from(cycleLogs).where(eq(cycleLogs.userId, ids.alice));
  assert.equal(cycles.length, 2);
  for (const row of cycles) {
    assertSealed(row);
    assert.deepEqual([row.startDate, row.endDate, row.predictedCycleLength], [null, null, null]);
  }
  assertSealed((await db.select().from(symptomLogs).where(eq(symptomLogs.userId, ids.alice)))[0]);
  assertSealed((await db.select().from(userCycleOnboarding).where(eq(userCycleOnboarding.userId, ids.alice)))[0]);
});

test("12. the pages show the decrypted data", async () => {
  for (const [browser, path] of [
    [alice, "/dashboard"],
    [doctor, "/dashboard"],
    [bob, `/forum/users/${ids.alice}`],
  ] as const) {
    const { status, data } = await browser.send("GET", path);
    assert.equal(status, 200, path);
    assert.ok(data.includes(SECRET), path);
  }
});

test("13. a MAC detects changes made in the database", async () => {
  const before = await postRow();
  const last = before.encryptedData!.at(-1) === "0" ? "1" : "0";
  for (const change of [
    { encryptedData: before.encryptedData!.slice(0, -1) + last },
    { mac: "0".repeat(64) },
    { authorId: ids.bob },
  ]) {
    await db.update(forumPosts).set(change).where(eq(forumPosts.id, postId));
    assert.equal(postIn(await forumOf(bob)), undefined, "the changed post is not shown");
    await db.update(forumPosts).set({ encryptedData: before.encryptedData, mac: before.mac, authorId: before.authorId }).where(eq(forumPosts.id, postId));
  }
  assert.ok(postIn(await forumOf(bob)));

  await db.update(users).set({ role: "admin" }).where(eq(users.id, ids.doctor));
  assert.equal(await doctor.user(), null, "nobody becomes an admin by editing the database");
  assert.equal(await doctor.login(emailOf("doctor"), PASSWORD), "CredentialsSignin");
  await db.update(users).set({ role: "doctor" }).where(eq(users.id, ids.doctor));
  assert.equal(await doctor.login(emailOf("doctor"), PASSWORD), "ok");
});

test("14. keys: generation, distribution, storage and rotation, with ECC and RSA", async () => {
  const [stored] = await db.select().from(cryptoKeys).where(eq(cryptoKeys.owner, userOwner(ids.alice)));
  assert.equal(stored.algorithm, "ecc");
  assert.ok(stored.encryptedPrivateKey.length > 500);

  const { data: key } = await bob.send("GET", `/api/keys/${ids.alice}`);
  assert.deepEqual(Object.keys(key).sort(), ["algorithm", "id", "publicKey", "version"]);
  assert.equal((await bob.send("GET", "/api/keys/content")).data.algorithm, "rsa");

  const rotated = await admin.send("POST", "/api/admin/keys", { id: ids.alice });
  assert.deepEqual([rotated.data.version, rotated.data.refused], [2, 0]);
  assert.ok(rotated.data.moved >= 5, "the user, 2 cycles, symptoms and onboarding");
  const { data: after } = await bob.send("GET", `/api/keys/${ids.alice}`);
  assert.notEqual(after.publicKey, key.publicKey);
  assert.equal((await alice.send("GET", "/api/profile")).data.name, `new ${SECRET}`);
  assert.equal((await alice.send("GET", "/api/cycle-tracking")).data.cycleLogs.length, 2);
});

test("15. an admin can moderate, and a ban ends the session", async () => {
  assert.equal((await admin.send("PATCH", `/api/admin/moderation/posts/${postId}`, { status: "hidden" })).status, 200);
  assert.equal(postIn(await forumOf(bob)), undefined);
  assert.equal((await admin.send("PATCH", `/api/admin/moderation/posts/${postId}`, { status: "active" })).status, 200);
  assert.ok(postIn(await forumOf(bob)));

  const ban = { accountStatus: "banned", indefinite: true };
  assert.equal((await admin.send("PATCH", `/api/admin/moderation/users/${ids.bob}`, ban)).status, 200);
  assert.equal(await bob.user(), null);
});

test("16. sessions cannot be forged, and end at logout", async () => {
  const cookie = "next-auth.session-token";
  const token = alice.cookies.get(cookie)!;
  const [sessionId, , signature] = token.split(".");
  assert.equal(token.split(".").length, 3);

  const thief = new Browser();
  for (const forged of [`${sessionId}.${ids.admin}.${signature}`, `${sessionId}.${ids.alice}.${"0".repeat(64)}`, "x"]) {
    thief.cookies.set(cookie, forged);
    assert.equal(await thief.user(), null);
  }

  await alice.logout();
  thief.cookies.set(cookie, token);
  assert.equal(await thief.user(), null, "a copied cookie stops working after logout");
  assert.ok((await db.select().from(sessions).where(eq(sessions.id, sessionId)))[0].revokedAt);
});

test("17. deleting a post and its comments", async () => {
  assert.equal(await alice.login(emailOf("alice"), PASSWORD), "ok");
  assert.equal((await alice.send("DELETE", `/api/forum/posts/${postId}`)).status, 200);
  assert.equal(await postRow(), undefined);
  assert.equal((await db.select().from(comments).where(eq(comments.postId, postId))).length, 0);
});
