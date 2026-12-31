import { integer, text, uuid } from "drizzle-orm/pg-core";

/**
 * Columns of every table with private data. The old column of each private field stays in the
 * table for its type, but is always empty: the value is inside encrypted_data.
 */
export const sealedColumns = () => ({
  /** Made before saving, because the MAC covers it. */
  recordUid: uuid("record_uid").unique(),
  /** The private fields as one JSON text, encrypted. */
  encryptedData: text("encrypted_data"),
  mac: text("mac"),
  /** Which version of the key in crypto_keys opens this row. */
  keyVersion: integer("key_version"),
});
