/**
 * Applies migrations/0007_encryption.sql to an existing database in one transaction.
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
