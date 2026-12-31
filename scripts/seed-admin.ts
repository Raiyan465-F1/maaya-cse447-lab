/**
 * One-off script to create an admin, or make an existing user an admin.
 *
 * PowerShell:
 *   $env:ADMIN_EMAIL="admin@maaya.health"; $env:ADMIN_PASSWORD="your-secure-password"; npm run db:seed-admin
 *
 * It starts the crypto service by itself, because the admin's name and email are encrypted.
 */
import { readFileSync } from "node:fs";
import { parseEnv } from "node:util";
import { hash } from "bcryptjs";
import { startService } from "../lib/crypto/start-service";
import { updateUser } from "../lib/private-data";
import { createUser, findUserByEmail } from "../lib/users";

const email = process.env.ADMIN_EMAIL ?? "admin@maaya.local";
const password = process.env.ADMIN_PASSWORD ?? "";
if (password.length < 8) {
  console.error("Set ADMIN_PASSWORD to at least 8 characters");
  process.exit(1);
}

const service = await startService(parseEnv(readFileSync(".env.crypto.local", "utf8")));
try {
  const existing = await findUserByEmail(email);
  if (existing) {
    await updateUser(existing.id, {
      role: "admin",
      accountStatus: "active",
      restrictionEndsAt: null,
      passwordHash: await hash(password, 12),
    });
    console.log(`Updated existing user to admin: ${email}`);
  } else {
    await createUser({ email, password, role: "admin" });
    console.log(`Created admin user: ${email}`);
  }
} finally {
  service.kill();
}
