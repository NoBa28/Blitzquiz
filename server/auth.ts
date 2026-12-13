// Cryptographic building blocks: password hashing, random secrets, cookies.
import crypto from 'node:crypto';
import { promisify } from 'node:util';

const scrypt = promisify(crypto.scrypt) as (
  password: string,
  salt: Buffer,
  keylen: number,
  options: crypto.ScryptOptions,
) => Promise<Buffer>;

const SCRYPT_KEYLEN = 64;
/** OWASP recommendation for scrypt (equivalent variant of N=2^17,p=1): N=2^15, r=8, p=3 – ≈32 MiB RAM each. */
export const SCRYPT_PARAMS = { N: 2 ** 15, r: 8, p: 3 };
const maxmem = (N: number, r: number) => 128 * N * r * 2;

/** Limits concurrent hash computations so that a flood of logins cannot bring the server down. */
const MAX_CONCURRENT_HASHES = 4;
const MAX_QUEUED_HASHES = 64;
let running = 0;
const queue: (() => void)[] = [];

export class BusyError extends Error {}

async function withHashSlot<T>(fn: () => Promise<T>): Promise<T> {
  if (running >= MAX_CONCURRENT_HASHES) {
    if (queue.length >= MAX_QUEUED_HASHES) throw new BusyError('Server ausgelastet. Bitte gleich nochmals versuchen.');
    await new Promise<void>((resolve) => queue.push(resolve));
  }
  running++;
  try {
    return await fn();
  } finally {
    running--;
    queue.shift()?.();
  }
}

/** Creates a hash in the format scrypt$N$r$p$salt$hash (base64url). */
export async function hashPassword(password: string, params = SCRYPT_PARAMS): Promise<string> {
  const salt = crypto.randomBytes(16);
  const { N, r, p } = params;
  const hash = await withHashSlot(() => scrypt(password.normalize('NFKC'), salt, SCRYPT_KEYLEN, { N, r, p, maxmem: maxmem(N, r) }));
  return ['scrypt', N, r, p, salt.toString('base64url'), hash.toString('base64url')].join('$');
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const parts = stored.split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
  const [, nStr, rStr, pStr, saltStr, hashStr] = parts as [string, string, string, string, string, string];
  const N = Number(nStr);
  const r = Number(rStr);
  const p = Number(pStr);
  if (![N, r, p].every(Number.isSafeInteger) || N > 2 ** 20 || r > 32 || p > 4) return false;
  const expected = Buffer.from(hashStr, 'base64url');
  if (expected.length === 0) return false;
  const actual = await withHashSlot(() =>
    scrypt(password.normalize('NFKC'), Buffer.from(saltStr, 'base64url'), expected.length, { N, r, p, maxmem: maxmem(N, r) }),
  );
  return crypto.timingSafeEqual(actual, expected);
}

/** Must this be re-hashed because the parameters have been strengthened since it was stored? */
export function needsRehash(stored: string): boolean {
  const [, n, r, p] = stored.split('$');
  return Number(n) !== SCRYPT_PARAMS.N || Number(r) !== SCRYPT_PARAMS.r || Number(p) !== SCRYPT_PARAMS.p;
}

// ------------------------------------------------------------ Random secrets

/** Random, unguessable value (default: 256 bits). */
export function newSecret(bytes = 32): string {
  return crypto.randomBytes(bytes).toString('base64url');
}

/** Secrets are only stored as SHA-256 (they have enough entropy, no salt needed). */
export function hashSecret(secret: string): string {
  return crypto.createHash('sha256').update(secret).digest('hex');
}

export function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

// ---------------------------------------------------------------------- Cookies

export function parseCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header || header.length > 8192) return out;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx < 0) continue;
    const name = part.slice(0, idx).trim();
    const value = part.slice(idx + 1).trim();
    if (!name || name in out) continue;
    try {
      out[name] = decodeURIComponent(value);
    } catch {
      out[name] = value;
    }
  }
  return out;
}

export const SESSION_COOKIE = 'bq_session';

/** The Secure flag is added when the app runs on HTTPS (see config.secureCookies). */
export function sessionCookie(token: string, maxAgeSec: number, secure = false): string {
  const parts = [`${SESSION_COOKIE}=${token}`, 'Path=/', 'HttpOnly', 'SameSite=Strict', `Max-Age=${maxAgeSec}`];
  if (secure) parts.push('Secure');
  return parts.join('; ');
}
