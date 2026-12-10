// Self-contained helpers the client needs: spec digest (RFC 8785 JCS + SHA-256) and ULIDs.
// The service imports these from here too, so there is one implementation. No imports outside node:.
import { createHash, randomBytes } from 'node:crypto';

// Spec digest: drop spec_digest, sort+dedupe set fields, RFC 8785 (JCS), SHA-256.
// Must agree with conformance/vectors/digest-vectors.json (enforced in test/digest.test.ts).

const SET_FIELDS: readonly (readonly string[])[] = [['allowed_effects'], ['evidence', 'required']];

type Json = null | boolean | number | string | Json[] | { [k: string]: Json };

export function normalizeForDigest(body: Record<string, unknown>): Record<string, unknown> {
  const doc = structuredClone(body);
  delete doc.spec_digest;
  for (const path of SET_FIELDS) {
    let parent: unknown = doc;
    for (const key of path.slice(0, -1)) {
      parent = parent && typeof parent === 'object' ? (parent as Record<string, unknown>)[key] : undefined;
    }
    const last = path.at(-1)!;
    if (parent && typeof parent === 'object') {
      const p = parent as Record<string, unknown>;
      if (Array.isArray(p[last])) p[last] = [...new Set(p[last] as string[])].sort(compareCodePoints);
    }
  }
  return doc;
}

function compareCodePoints(a: string, b: string): number {
  const x = [...a].map((c) => c.codePointAt(0)!);
  const y = [...b].map((c) => c.codePointAt(0)!);
  for (let i = 0; i < Math.min(x.length, y.length); i++) if (x[i] !== y[i]) return x[i]! - y[i]!;
  return x.length - y.length;
}

export function canonicalize(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    if (typeof value === 'number' && !Number.isFinite(value)) throw new Error('JCS: non-finite number');
    if (value === undefined) throw new Error('JCS: undefined is not JSON');
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) return '[' + value.map(canonicalize).join(',') + ']';
  const obj = value as Record<string, Json>;
  const keys = Object.keys(obj).filter((k) => obj[k] !== undefined).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  return '{' + keys.map((k) => JSON.stringify(k) + ':' + canonicalize(obj[k])).join(',') + '}';
}

export function sha256Hex(data: string): string {
  return createHash('sha256').update(Buffer.from(data, 'utf8')).digest('hex');
}

export function specDigest(body: Record<string, unknown>): string {
  return 'sha256:' + sha256Hex(canonicalize(normalizeForDigest(body)));
}

const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

/** ULID: 48-bit millisecond time + 80 bits of randomness, Crockford base32. */
export function ulid(now: number = Date.now()): string {
  let time = '';
  let t = now;
  for (let i = 0; i < 10; i++) {
    time = ALPHABET[t % 32] + time;
    t = Math.floor(t / 32);
  }
  const bytes = randomBytes(16);
  let rand = '';
  for (let i = 0; i < 16; i++) rand += ALPHABET[bytes[i]! % 32];
  return time + rand;
}
