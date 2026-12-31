import { bigint, integer, pgEnum, pgTable, text, timestamp, uuid, boolean, varchar } from "drizzle-orm/pg-core";
import { userRole, accountStatus } from "./enums";
import { sealedColumns } from "./sealed";

export const userRoleEnum = pgEnum("user_role", userRole);
export const accountStatusEnum = pgEnum("account_status", accountStatus);

export const users = pgTable("users", {
  id: uuid("user_id").primaryKey().defaultRandom(),
  name: varchar("name", { length: 255 }),
  email: varchar("email", { length: 255 }).unique(),
  /** HMAC of the email, so login can find it while the email itself is encrypted. */
  emailIndex: text("email_index").unique(),
  passwordHash: text("password_hash").notNull(),
  role: userRoleEnum("role").notNull(),
  accountStatus: accountStatusEnum("account_status").default("pending"),
  isAnonymous: boolean("is_anonymous").default(false),
  likedTags: text("liked_tags").array(),
  ageGroup: varchar("age_group", { length: 50 }),
  gender: varchar("gender", { length: 30 }),
  location: varchar("location", { length: 100 }),
  notifyDoctorHelp: boolean("notify_doctor_help").default(true).notNull(),
  notifyForumActivity: boolean("notify_forum_activity").default(true).notNull(),
  notifyModeration: boolean("notify_moderation").default(true).notNull(),
  notifySystem: boolean("notify_system").default(true).notNull(),
  restrictionEndsAt: timestamp("restriction_ends_at", { withTimezone: true }),
  /** Two-step login. These two are always empty here: the values are inside encrypted_data. */
  totpSecret: text("totp_secret"),
  totpBackupCodes: text("totp_backup_codes").array(),
  totpEnabled: boolean("totp_enabled").default(false).notNull(),
  /** The last code used, so that a code cannot be used twice. */
  totpLastStep: bigint("totp_last_step", { mode: "number" }),
  /** Codes tried since the last correct one, so that codes cannot be guessed. */
  totpTries: integer("totp_tries").default(0).notNull(),
  totpTriedAt: timestamp("totp_tried_at", { withTimezone: true }),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
  ...sealedColumns(),
});
