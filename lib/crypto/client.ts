/** Client for the Python crypto service. */

/** A stored key. `private_key` is encrypted. */
export type KeyRecord = {
  owner: string;
  purpose: KeyPurpose;
  algorithm: "ecc" | "rsa";
  version: number;
  public_key: string;
  private_key: string;
  mac: string;
};

/** "user" uses ECC, "content" uses RSA. */
export type KeyPurpose = "user" | "content";

export type SealedRow = { ciphertext: string; mac: string };

/** Values the MAC binds to a row, such as its table and id. */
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
  // The response body may contain private input.
  if (!response.ok) throw new CryptoServiceError(`Crypto service ${path} failed: ${response.status}`);
  return (await response.json()) as T;
}

/** Creates a key pair. */
export function createKey(owner: string, purpose: KeyPurpose, version = 1): Promise<KeyRecord> {
  return call("/keys", { owner, purpose, version });
}

/** Encrypts rows and adds a MAC to each. */
export async function sealRows(
  rows: readonly (RowRef & { data: unknown })[],
): Promise<SealedRow[]> {
  if (rows.length === 0) return [];
  return call(
    "/seal",
    rows.map((row) => ({ ...row, data: JSON.stringify(row.data) })),
  );
}

/** Verifies and decrypts rows. A modified row returns null. */
export async function openRows<T>(rows: readonly (RowRef & SealedRow)[]): Promise<(T | null)[]> {
  if (rows.length === 0) return [];
  const opened = await call<(string | null)[]>("/open", rows);
  return opened.map((data) => (data === null ? null : (JSON.parse(data) as T)));
}

/** Returns the public key after checking its MAC. */
export function publicKeyOf(
  key: KeyRecord,
): Promise<{ algorithm: "ecc" | "rsa"; version: number; public_key: string }> {
  return call("/public-key", key);
}

/** Re-encrypts rows with a new key. A modified row returns null. */
export async function resealRows(
  rows: readonly (RowRef & SealedRow & { new_key: KeyRecord })[],
): Promise<(SealedRow | null)[]> {
  if (rows.length === 0) return [];
  return call("/reseal", rows);
}

/** Keyed hash for finding an encrypted value. */
export async function blindIndex(purpose: string, value: string): Promise<string> {
  const [index] = await call<string[]>("/index", [{ purpose, value }]);
  return index;
}
