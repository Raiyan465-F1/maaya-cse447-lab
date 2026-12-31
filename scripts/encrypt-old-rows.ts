/**
 * Encrypts rows that were saved before the encryption was added. Safe to run again: rows that
 * are already encrypted are skipped.
 *
 * Usage: npm run db:encrypt-old-rows
 */
import { readFileSync } from "node:fs";
import { parseEnv } from "node:util";
import { eq, getTableColumns, isNull } from "drizzle-orm";
import type { PgTable } from "drizzle-orm/pg-core";
import { blindIndex } from "@/lib/crypto/client";
import { startService } from "@/lib/crypto/start-service";
import { type PrivateTable, TABLES, sealRow } from "@/lib/private-data";
import { db } from "@/src/db";
import { users } from "@/src/schema";

const service = await startService(parseEnv(readFileSync(".env.crypto.local", "utf8")));

try {
  for (const name of Object.keys(TABLES) as PrivateTable[]) {
    const table = TABLES[name].table as PgTable;
    const columns = TABLES[name].table as typeof users;
    const [idName, idColumn] = Object.entries(getTableColumns(table)).find(([, column]) => column.primary)!;

    const rows = (await db.select().from(table).where(isNull(columns.encryptedData))) as Record<string, any>[];
    for (const row of rows) {
      if (name === "users" && row.email) {
        row.emailIndex = await blindIndex("email", row.email.trim().toLowerCase());
      }
      const { [idName]: id, ...values } = (await sealRow(name, row as any)) as Record<string, any>;
      await db.update(table).set(values as any).where(eq(idColumn, id));
    }
    console.log(`${name}: ${rows.length} encrypted`);
  }
} finally {
  service.kill();
}
