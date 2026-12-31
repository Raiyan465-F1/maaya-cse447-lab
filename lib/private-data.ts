/**
 * Encrypts private fields before a row is saved, and opens them after it is loaded.
 * Do not import this module from Client Components.
 *
 *   Create:  await db.insert(comments).values(await sealRow("comments", { postId, authorId, content }));
 *
 *   View:    const rows = await openAll("comments", await db.select().from(comments));
 *            // Rows that were changed in the database are left out. openRows gives null for them.
 *
 *   Edit:    const comment = await openRow("comments", row);
 *            await db.update(comments).set(await sealEdit("comments", comment, { content }))
 *              .where(eq(comments.id, comment.id));
 *
 * Save everything these return. The plaintext fields in it are null.
 */
import { randomUUID } from "node:crypto";
import { type SQL, and, asc, eq, getTableColumns, gt, inArray, isNotNull, ne } from "drizzle-orm";
import type { PgTable, PgUpdateSetSource } from "drizzle-orm/pg-core";
import {
  type KeyRecord,
  openRows as openWithService,
  resealRows,
  sealRows as sealWithService,
} from "@/lib/crypto/client";
import { CONTENT_OWNER, activeKeys, loadKeys, userOwner } from "@/lib/keys/store";
import { db } from "@/src/db";
import * as schema from "@/src/schema";

/**
 * fields: the private columns, which get encrypted.
 * bound:  plain columns covered by the MAC, so changing them in the database is detected.
 * owner:  the column with the user whose ECC key is used. Without it, the row is shared
 *         content and uses the RSA content key.
 */
export const TABLES = {
  users: {
    table: schema.users,
    owner: "id",
    fields: [
      "name", "email", "likedTags", "ageGroup", "gender", "location", "totpSecret",
      "totpBackupCodes",
    ],
    bound: [
      "emailIndex", "passwordHash", "role", "accountStatus", "restrictionEndsAt", "totpEnabled",
    ],
  },
  doctorProfiles: {
    table: schema.doctorProfiles,
    owner: "userId",
    fields: ["specialty", "bio", "qualifications", "institution", "availabilityInfo"],
    bound: [],
  },
  cycleLogs: {
    table: schema.cycleLogs,
    owner: "userId",
    fields: [
      "startDate", "endDate", "cyclePhase", "predictedCycleLength", "actualCycleLength",
      "predictedDifference", "predictedStartDate", "predictedEndDate", "notes",
    ],
    bound: [],
  },
  symptomLogs: {
    table: schema.symptomLogs,
    owner: "userId",
    fields: ["logDate", "symptoms", "severity", "mood", "waterIntake", "flowIntensity", "notes"],
    bound: [],
  },
  userCycleOnboarding: {
    table: schema.userCycleOnboarding,
    owner: "userId",
    fields: [
      "averageCycleLength", "averagePeriodLength", "height", "weight", "regularity",
      "flowIntensity", "periodSymptoms", "concerns", "stressLevel", "sleepHours",
      "activityLevel", "hydration", "primaryGoal",
    ],
    bound: [],
  },
  forumPosts: {
    table: schema.forumPosts,
    fields: ["title", "content", "tags"],
    bound: ["authorId", "anonymousOwnerHash"],
  },
  forumPostMedia: { table: schema.forumPostMedia, fields: ["url"], bound: ["postId"] },
  comments: {
    table: schema.comments,
    fields: ["content"],
    bound: ["postId", "parentCommentId", "authorId"],
  },
  reports: {
    table: schema.reports,
    fields: ["reason"],
    bound: ["reporterId", "postId", "commentId"],
  },
  doctorQuestions: { table: schema.doctorQuestions, fields: ["questionText"], bound: ["userId"] },
  doctorAnswers: {
    table: schema.doctorAnswers,
    fields: ["answerText"],
    bound: ["questionId", "doctorUserId"],
  },
  doctorRatings: {
    table: schema.doctorRatings,
    fields: ["comment"],
    bound: ["doctorUserId", "userId"],
  },
  alerts: { table: schema.alerts, fields: ["title", "message"], bound: ["userId"] },
} as const;

type Tables = typeof TABLES;
export type PrivateTable = keyof Tables;

type Field<T extends PrivateTable> = Tables[T]["fields"][number];
type Bound<T extends PrivateTable> = Tables[T]["bound"][number];
type Owner<T extends PrivateTable> = Tables[T] extends { owner: infer O extends string } ? O : never;
type Insert<T extends PrivateTable> = Tables[T]["table"]["$inferInsert"];
type Select<T extends PrivateTable> = Tables[T]["table"]["$inferSelect"];
type SealedColumns = { recordUid: string; encryptedData: string; mac: string; keyVersion: number };

type ToSeal<T extends PrivateTable> = Pick<Insert<T>, (Field<T> | Bound<T>) & keyof Insert<T>> &
  Record<Owner<T>, string> & { recordUid?: string | null };
type Sealed<T extends PrivateTable, R> = Omit<R, Field<T> | keyof SealedColumns> &
  Record<Field<T>, null> &
  SealedColumns;
type ToOpen<T extends PrivateTable> = Pick<
  Select<T>,
  (Field<T> | Bound<T> | Owner<T> | keyof SealedColumns) & keyof Select<T>
>;

type AnyRow = Record<string, unknown>;

const purposeOf = (name: PrivateTable) => ("owner" in TABLES[name] ? "user" : "content");

function ownerOf(name: PrivateTable, row: AnyRow): string {
  const config = TABLES[name];
  return "owner" in config ? userOwner(row[config.owner] as string) : CONTENT_OWNER;
}

/** The value that will be in the database: a column left out gets its default. */
function valueOf(name: PrivateTable, row: AnyRow, column: string): unknown {
  if (row[column] !== undefined) return row[column];
  const columns = getTableColumns(TABLES[name].table) as Record<string, { default?: unknown }>;
  return columns[column].default ?? null;
}

/** What the MAC covers besides the encrypted data. */
function contextOf(name: PrivateTable, row: AnyRow): string[] {
  const bound = TABLES[name].bound.map((column) => {
    const value = valueOf(name, row, column);
    return `${column}=${value instanceof Date ? value.toISOString() : String(value)}`;
  });
  return [name, row.recordUid as string, ...bound];
}

/** Encrypts new rows before saving. */
export async function sealRows<T extends PrivateTable, R extends ToSeal<T>>(
  name: T,
  rows: readonly R[],
): Promise<Sealed<T, R>[]> {
  const fields: readonly string[] = TABLES[name].fields;
  const prepared = (rows as readonly AnyRow[]).map(
    (row): AnyRow => ({ ...row, recordUid: row.recordUid ?? randomUUID() }),
  );

  const keys = await activeKeys(purposeOf(name), prepared.map((row) => ownerOf(name, row)));
  const sealed = await sealWithService(
    prepared.map((row) => ({
      key: keys.get(ownerOf(name, row))!,
      context: contextOf(name, row),
      data: Object.fromEntries(fields.map((field) => [field, valueOf(name, row, field)])),
    })),
  );

  return prepared.map((row, i) => ({
    ...row,
    ...Object.fromEntries(fields.map((field) => [field, null])),
    encryptedData: sealed[i].ciphertext,
    mac: sealed[i].mac,
    keyVersion: keys.get(ownerOf(name, row))!.version,
  })) as unknown as Sealed<T, R>[];
}

export async function sealRow<T extends PrivateTable, R extends ToSeal<T>>(name: T, row: R) {
  const [sealed] = await sealRows(name, [row]);
  return sealed;
}

/**
 * Encrypts an opened row again with some changes. Returns only the columns to save, so votes
 * and other plain columns that changed in the meantime are not overwritten.
 */
export async function sealEdit<
  T extends PrivateTable,
  C extends Partial<Pick<Insert<T>, (Field<T> | Bound<T>) & keyof Insert<T>>>,
>(name: T, opened: ToOpen<T>, changes: C) {
  const sealed = await sealRow(name, { ...opened, ...changes } as unknown as ToSeal<T>);
  const { recordUid, encryptedData, mac, keyVersion, ...rest } = sealed as unknown as AnyRow & SealedColumns;
  const columns = [...TABLES[name].fields, ...Object.keys(changes)];
  return {
    ...Object.fromEntries(columns.map((column) => [column, rest[column]])),
    recordUid,
    encryptedData,
    mac,
    keyVersion,
  } as Omit<C, Field<T>> & Record<Field<T>, null> & SealedColumns;
}

/**
 * Checks and decrypts loaded rows, in the same order. A row that was changed in the
 * database comes back as null, and must not be shown.
 */
export async function openRows<T extends PrivateTable, R extends ToOpen<T>>(
  name: T,
  rows: readonly R[],
): Promise<(R | null)[]> {
  if (rows.length === 0) return [];
  const all = rows as readonly AnyRow[];
  const owners = [...new Set(all.map((row) => ownerOf(name, row)))];
  const keys = new Map(
    (await loadKeys(purposeOf(name), owners)).map((key) => [`${key.owner} ${key.version}`, key]),
  );
  const keyOf = (row: AnyRow) => keys.get(`${ownerOf(name, row)} ${row.keyVersion}`);

  // A row that is not encrypted has no MAC, so it is refused like a tampered one.
  const complete = all.filter((row) => row.recordUid && row.encryptedData && row.mac && keyOf(row));
  const data = await openWithService<AnyRow>(
    complete.map((row) => ({
      key: keyOf(row)!,
      context: contextOf(name, row),
      ciphertext: row.encryptedData as string,
      mac: row.mac as string,
    })),
  );
  const opened = new Map(complete.map((row, i) => [row, data[i]]));

  return rows.map((row) => {
    const fields = opened.get(row);
    return fields ? { ...row, ...fields } : null;
  });
}

export async function openRow<T extends PrivateTable, R extends ToOpen<T>>(name: T, row: R) {
  const [opened] = await openRows(name, [row]);
  return opened;
}

/** Decrypted rows, without the ones that were changed in the database. */
export async function openAll<T extends PrivateTable, R extends ToOpen<T>>(name: T, rows: readonly R[]) {
  return (await openRows(name, rows)).filter((row) => row !== null);
}

/** A row without its encrypted columns, for an API response. */
export function withoutSeal<R extends { [K in keyof SealedColumns]: unknown }>(row: R) {
  const { recordUid: _uid, encryptedData: _data, mac: _mac, keyVersion: _version, ...rest } = row;
  return rest;
}

/**
 * Decrypted users by id, without password hashes or other columns pages do not need.
 * A user whose row was tampered with is left out.
 */
export async function getUsers(userIds: readonly (string | null | undefined)[]) {
  const ids = [...new Set(userIds.filter((id): id is string => Boolean(id)))];
  const rows = ids.length
    ? await openRows(
        "users",
        await db.select().from(schema.users).where(inArray(schema.users.id, ids)),
      )
    : [];
  return new Map(
    rows.flatMap((user) => {
      if (!user) return [];
      const { id, name, email, role, ageGroup, gender, location, createdAt } = user;
      return [[id, { id, name, email, role, ageGroup, gender, location, createdAt }] as const];
    }),
  );
}

/** The row was changed by another request between loading and saving it. */
export class EditConflictError extends Error {
  constructor() {
    super("This was just changed somewhere else. Try again");
    this.name = "EditConflictError";
  }
}

/**
 * Changes a user and their MAC, which covers most of the row. Never update a user without this
 * or saveUser. Returns false if there is no such user.
 */
export async function updateUser(
  userId: string,
  changes: Partial<Insert<"users">>,
): Promise<boolean> {
  const { users } = schema;
  const [row] = await db.select().from(users).where(eq(users.id, userId)).limit(1);
  if (!row) return false;

  const user = await openRow("users", row);
  if (!user) throw new Error("This user was changed outside Maaya");
  await saveUser(user, changes);
  return true;
}

/** Changes a user that was already opened. */
export async function saveUser(
  user: Select<"users">,
  changes: Partial<Insert<"users">>,
): Promise<void> {
  const { users } = schema;
  const values = { ...changes, updatedAt: new Date(), ...(await sealEdit("users", user, changes)) };

  // Comparing the MAC stops this from overwriting an edit made since the user was loaded.
  const updated = await db
    .update(users)
    .set(values)
    .where(and(eq(users.id, user.id), eq(users.mac, user.mac!)))
    .returning({ id: users.id });
  if (updated.length === 0) throw new EditConflictError();
}

/** Changes what a user is allowed to do. */
export function updateUserAccess(
  userId: string,
  changes: Partial<Pick<Select<"users">, "role" | "accountStatus" | "restrictionEndsAt">>,
): Promise<boolean> {
  return updateUser(userId, changes);
}

const MOVE_BATCH = 25;

/**
 * Key rotation: encrypts every row of the key's owner again with this new key. The plaintext
 * never leaves the crypto service. Rows that were tampered with stay as they are.
 */
export async function moveRowsToKey(newKey: KeyRecord): Promise<{ moved: number; refused: number }> {
  let moved = 0;
  let refused = 0;
  const oldKeys = new Map(
    (await loadKeys(newKey.purpose, [newKey.owner])).map((key) => [key.version, key]),
  );

  for (const name of Object.keys(TABLES) as PrivateTable[]) {
    if (purposeOf(name) !== newKey.purpose) continue;
    const config = TABLES[name];
    const table = config.table as PgTable;
    // Every table in the list has these columns, but TypeScript cannot follow that here.
    const columns = config.table as typeof schema.users;
    const ownRows: SQL[] = [isNotNull(columns.encryptedData), ne(columns.keyVersion, newKey.version)];
    if ("owner" in config) {
      const ownerColumn = getTableColumns(table)[config.owner];
      ownRows.push(eq(ownerColumn, newKey.owner.replace("user:", "")));
    }

    let last: string | null = null;
    for (;;) {
      const rows = (await db
        .select()
        .from(table)
        .where(and(...ownRows, last === null ? undefined : gt(columns.recordUid, last)))
        .orderBy(asc(columns.recordUid))
        .limit(MOVE_BATCH)) as (AnyRow & SealedColumns)[];
      if (rows.length === 0) break;
      last = rows[rows.length - 1].recordUid;

      const movable = rows.filter((row) => row.recordUid && row.mac && oldKeys.has(row.keyVersion));
      const resealed = await resealRows(
        movable.map((row) => ({
          key: oldKeys.get(row.keyVersion)!,
          new_key: newKey,
          context: contextOf(name, row),
          ciphertext: row.encryptedData,
          mac: row.mac,
        })),
      );
      const saved = await Promise.all(
        movable.map(async (row, i) => {
          const result = resealed[i];
          if (!result) return false;
          // If someone edited the row meanwhile, the MAC is different and their edit is kept.
          await db
            .update(table)
            .set({
              encryptedData: result.ciphertext,
              mac: result.mac,
              keyVersion: newKey.version,
            } as PgUpdateSetSource<PgTable>)
            .where(and(eq(columns.recordUid, row.recordUid), eq(columns.mac, row.mac)));
          return true;
        }),
      );
      const count = saved.filter(Boolean).length;
      moved += count;
      refused += rows.length - count;
    }
  }
  return { moved, refused };
}
