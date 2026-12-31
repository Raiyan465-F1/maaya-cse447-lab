/**
 * Applies migrations/0007_encryption.sql to a database that already has Maaya's tables,
 * without drizzle-kit push (push can suggest unrelated destructive changes).
 * Everything is applied together, or nothing is.
 *
 * On an empty database use `npm run db:push` instead.
 *
 * Usage: npm run db:apply-encryption
 */

import { readFileSync } from "node:fs";
import { neon } from "@neondatabase/serverless";
import { config } from "dotenv";

config({ path: ".env" });

const url = process.env.DATABASE_URL;
if (!url) {
  console.error("Missing DATABASE_URL in .env");
  process.exit(1);
}

const statements = readFileSync("migrations/0007_encryption.sql", "utf8").split(
  "--> statement-breakpoint",
);

const sql = neon(url);
await sql.transaction(statements.map((statement) => sql.query(statement)));

console.log(`OK: applied ${statements.length} statements.`);
