import { integer, text, uuid } from "drizzle-orm/pg-core";

/** Columns shared by every table with encrypted fields. */
export const sealedColumns = () => ({
  /** Random row id covered by the MAC. */
  recordUid: uuid("record_uid").unique(),
  /** The private fields, encrypted as JSON. */
  encryptedData: text("encrypted_data"),
  mac: text("mac"),
  /** Version of the key that encrypted this row. */
  keyVersion: integer("key_version"),
});
