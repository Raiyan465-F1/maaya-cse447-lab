import { sql } from "drizzle-orm";
import { bigint, integer, pgEnum, pgTable, text, timestamp, unique, uniqueIndex } from "drizzle-orm/pg-core";
import { keyStatus } from "./enums";

export const keyStatusEnum = pgEnum("key_status", keyStatus);

/** Key records made by the crypto service. The private key is stored encrypted. */
export const cryptoKeys = pgTable("crypto_keys", {
  id: bigint("crypto_key_id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
  owner: text("owner").notNull(),
  purpose: text("purpose").notNull().$type<"user" | "content">(),
  algorithm: text("algorithm").notNull().$type<"ecc" | "rsa">(),
  version: integer("version").notNull(),
  publicKey: text("public_key").notNull(),
  encryptedPrivateKey: text("encrypted_private_key").notNull(),
  mac: text("mac").notNull(),
  status: keyStatusEnum("status").default("active").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  retiredAt: timestamp("retired_at", { withTimezone: true }),
}, (table) => [
  unique("crypto_keys_owner_purpose_version_unique").on(table.owner, table.purpose, table.version),
  uniqueIndex("crypto_keys_one_active").on(table.owner, table.purpose).where(sql`status = 'active'`),
]);
