/** Full round trip: TypeScript -> Python service -> TypeScript. Run with: npm run test:crypto */
import assert from "node:assert/strict";
import { once } from "node:events";
import { after, before, test } from "node:test";
import { spawnPython } from "../../scripts/python.mjs";
import {
  type KeyRecord,
  blindIndex,
  createKey,
  openRows,
  publicKeyOf,
  resealRows,
  sealRows,
} from "./client";
import { startService } from "./start-service";

let service: ReturnType<typeof spawnPython>;
let userKey: KeyRecord;
let contentKey: KeyRecord;

async function throwawayKeys(): Promise<Record<string, string>> {
  const code = "import json; from crypto_service.setup_keys import new_environment as e; print(json.dumps(e()))";
  const child = spawnPython(["-c", code], { stdio: ["ignore", "pipe", "inherit"] });
  let output = "";
  child.stdout!.on("data", (chunk) => (output += chunk));
  await once(child, "close");
  return JSON.parse(output);
}

before(async () => {
  service = await startService(await throwawayKeys());
  [userKey, contentKey] = await Promise.all([createKey("user-1", "user"), createKey("system", "content")]);
});

after(() => service?.kill());

test("user data uses ECC and content uses RSA", () => {
  assert.equal(userKey.algorithm, "ecc");
  assert.equal(contentKey.algorithm, "rsa");
});

test("rows come back exactly as they were, in order", async () => {
  const profile = { name: "রাইয়ান 🌸", email: "a@example.com", location: null };
  const post = { title: "Hello", content: "line 1\nline 2 ".repeat(50), tags: ["pcos", "advice"] };
  const refs = [
    { key: userKey, context: ["users", "1", "role=user"] },
    { key: contentKey, context: ["forum_posts", "1"] },
  ];
  const sealed = await sealRows([
    { ...refs[0], data: profile },
    { ...refs[1], data: post },
  ]);
  assert.ok(!JSON.stringify(sealed).includes("example.com"));
  assert.deepEqual(await openRows(sealed.map((row, i) => ({ ...row, ...refs[i] }))), [profile, post]);
  assert.deepEqual(await openRows([]), []);
});

test("a tampered row is null and the others still open", async () => {
  const context = ["users", "1", "role=user"];
  const [row] = await sealRows([{ key: userKey, context, data: "secret" }]);
  const results = await openRows([
    { ...row, key: userKey, context },
    { ...row, key: userKey, context: ["users", "1", "role=admin"] },
    { ...row, key: userKey, context: ["users", "2", "role=user"] },
    { ...row, key: userKey, context, ciphertext: "A" + row.ciphertext.slice(1) + "x" },
  ]);
  assert.deepEqual(results, ["secret", null, null, null]);
});

test("sealing with a modified key record is refused", async () => {
  const forged = { ...userKey, public_key: (await createKey("attacker", "user")).public_key };
  await assert.rejects(sealRows([{ key: forged, context: [], data: "x" }]), /failed/);
});

test("rows survive key rotation", async () => {
  const context = ["forum_posts", "1"];
  const nextKey = await createKey("system", "content", 2);
  const [row] = await sealRows([{ key: contentKey, context, data: "my post" }]);
  const [moved, tampered] = await resealRows([
    { ...row, key: contentKey, new_key: nextKey, context },
    { ...row, key: contentKey, new_key: nextKey, context: ["forum_posts", "2"] },
  ]);
  assert.ok(moved);
  assert.equal(tampered, null);
  assert.deepEqual(await openRows([{ ...moved, key: nextKey, context }]), ["my post"]);
  assert.deepEqual(await openRows([{ ...moved, key: contentKey, context }]), [null]);
});

test("only the public key is given out, and only if it was not swapped", async () => {
  const given = await publicKeyOf(userKey);
  assert.deepEqual(given, { algorithm: "ecc", version: 1, public_key: userKey.public_key });
  const forged = { ...userKey, public_key: contentKey.public_key };
  await assert.rejects(publicKeyOf(forged), /failed/);
});

test("equal emails share an index, different ones do not", async () => {
  assert.equal(await blindIndex("email", "a@example.com"), await blindIndex("email", "a@example.com"));
  assert.notEqual(await blindIndex("email", "a@example.com"), await blindIndex("email", "b@example.com"));
});

test("a wrong or missing secret is refused", async () => {
  const secret = process.env.CRYPTO_SERVICE_SECRET;
  try {
    process.env.CRYPTO_SERVICE_SECRET = "wrong";
    await assert.rejects(blindIndex("email", "x"), /401/);
  } finally {
    process.env.CRYPTO_SERVICE_SECRET = secret;
  }
  const response = await fetch(new URL("/open", process.env.CRYPTO_SERVICE_URL), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: "[]",
  });
  assert.equal(response.status, 401);
});
