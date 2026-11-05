import { randomBytes, scrypt as scryptCallback, timingSafeEqual, type ScryptOptions } from 'node:crypto';

/** Promisified scrypt that keeps the options argument (the built-in overload drops it). */
function scrypt(password: string, salt: Buffer, keyLength: number, options: ScryptOptions): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scryptCallback(password, salt, keyLength, options, (error, derivedKey) => {
      if (error) reject(error);
      else resolve(derivedKey);
    });
  });
}

/** scrypt cost parameters. Stored with each hash so they can be raised later. */
export const SCRYPT_PARAMS = { N: 16_384, r: 8, p: 1, keyLength: 64 } as const;

const PREFIX = 'scrypt';
const SALT_BYTES = 16;

/**
 * Hash a password with a random salt.
 * Format: scrypt$N$r$p$<salt base64url>$<derived key base64url>
 * The format is self-describing so parameters can change without breaking old
 * rows; `verifyPassword` reads N/r/p from the stored value.
 */
export async function hashPassword(password: string): Promise<string> {
  assertPasswordInput(password);
  const salt = randomBytes(SALT_BYTES);
  const derived = await scrypt(password, salt, SCRYPT_PARAMS.keyLength, {
    N: SCRYPT_PARAMS.N,
    r: SCRYPT_PARAMS.r,
    p: SCRYPT_PARAMS.p,
  });
  return [
    PREFIX,
    SCRYPT_PARAMS.N,
    SCRYPT_PARAMS.r,
    SCRYPT_PARAMS.p,
    salt.toString('base64url'),
    derived.toString('base64url'),
  ].join('$');
}

/**
 * Verify a password against a stored hash. Returns false (never throws) for
 * malformed or unsupported hashes so callers can keep a single generic error.
 */
export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  if (typeof password !== 'string' || typeof stored !== 'string') return false;
  const parts = stored.split('$');
  if (parts.length !== 6 || parts[0] !== PREFIX) return false;

  const N = Number(parts[1]);
  const r = Number(parts[2]);
  const p = Number(parts[3]);
  if (!Number.isInteger(N) || !Number.isInteger(r) || !Number.isInteger(p)) return false;
  // Guard against a malicious/corrupt row forcing unbounded memory or CPU.
  if (N < 1_024 || N > 1_048_576 || r < 1 || r > 32 || p < 1 || p > 16) return false;

  const saltPart = parts[4];
  const hashPart = parts[5];
  if (!saltPart || !hashPart) return false;

  let salt: Buffer;
  let expected: Buffer;
  try {
    salt = Buffer.from(saltPart, 'base64url');
    expected = Buffer.from(hashPart, 'base64url');
  } catch {
    return false;
  }
  if (salt.length < 8 || expected.length < 16) return false;

  const actual = await scrypt(password, salt, expected.length, { N, r, p });
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

function assertPasswordInput(password: string): void {
  if (typeof password !== 'string' || password.length === 0) {
    throw new Error('password must be a non-empty string');
  }
  if (Buffer.byteLength(password, 'utf8') > 1_024) {
    throw new Error('password must be at most 1024 bytes');
  }
}
