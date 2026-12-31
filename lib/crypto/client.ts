/**
 * The only place Maaya talks to the Python crypto service (crypto_service/).
 */

/** One row of the key table. `private_key` is already encrypted by the service. */
export type KeyRecord = {
  owner: string;
  purpose: KeyPurpose;
  algorithm: "ecc" | "rsa";
  version: number;
  public_key: string;
  private_key: string;
  mac: string;
};

/** "user" data is protected with ECC, "content" with RSA. */
export type KeyPurpose = "user" | "content";

export type SealedRow = { ciphertext: string; mac: string };

/**
 * What the row belongs to: table, row id, and any plain column that must not be edited,
 * such as `role=user`. Opening needs exactly the same values as sealing.
 */
export type RowContext = readonly string[];

type RowRef = { key: KeyRecord; context: RowContext };

const TIMEOUT_MS = 30_000;

export class CryptoServiceError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "CryptoServiceError";
  }
}

async function call<T>(path: string, body: unknown): Promise<T> {
  const url = process.env.CRYPTO_SERVICE_URL;
  const secret = process.env.CRYPTO_SERVICE_SECRET;
  if (!url || !secret) {
    throw new CryptoServiceError(
      "CRYPTO_SERVICE_URL and CRYPTO_SERVICE_SECRET are not set. Start Maaya with: npm run dev:all",
    );
  }

  let response: Response;
  try {
    response = await fetch(new URL(path, url), {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${secret}` },
      body: JSON.stringify(body),
      cache: "no-store",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (cause) {
    throw new CryptoServiceError("The crypto service is not reachable", { cause });
  }
  // The response body is left out of the message because it can repeat private input.
  if (!response.ok) throw new CryptoServiceError(`Crypto service ${path} failed: ${response.status}`);
  return (await response.json()) as T;
}

/** Creates a key pair. For rotation, create the next version and then call resealRows. */
export function createKey(owner: string, purpose: KeyPurpose, version = 1): Promise<KeyRecord> {
  return call("/keys", { owner, purpose, version });
}

/** Encrypts each row's private fields and adds a MAC. Results keep the input order. */
export async function sealRows(
  rows: readonly (RowRef & { data: unknown })[],
): Promise<SealedRow[]> {
  if (rows.length === 0) return [];
  return call(
    "/seal",
    rows.map((row) => ({ ...row, data: JSON.stringify(row.data) })),
  );
}

/**
 * Checks each MAC, then decrypts. A row that was tampered with comes back as null,
 * so one bad row does not hide the others. Callers must handle null.
 */
export async function openRows<T>(rows: readonly (RowRef & SealedRow)[]): Promise<(T | null)[]> {
  if (rows.length === 0) return [];
  const opened = await call<(string | null)[]>("/open", rows);
  return opened.map((data) => (data === null ? null : (JSON.parse(data) as T)));
}

/**
 * The public half of a key, after checking its MAC, so a key swapped in the database is never
 * given out.
 */
export function publicKeyOf(
  key: KeyRecord,
): Promise<{ algorithm: "ecc" | "rsa"; version: number; public_key: string }> {
  return call("/public-key", key);
}

/**
 * Key rotation: moves rows to a new key without the plaintext leaving the service.
 * A row that was tampered with comes back as null.
 */
export async function resealRows(
  rows: readonly (RowRef & SealedRow & { new_key: KeyRecord })[],
): Promise<(SealedRow | null)[]> {
  if (rows.length === 0) return [];
  return call("/reseal", rows);
}

/** A keyed hash for finding an encrypted value, such as an email at login. */
export async function blindIndex(purpose: string, value: string): Promise<string> {
  const [index] = await call<string[]>("/index", [{ purpose, value }]);
  return index;
}
