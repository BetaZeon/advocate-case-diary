/** Small crypto helpers on injected randomness + @noble/hashes. Hermes-safe (no Buffer, no WebCrypto, no btoa). */
import { sha256 } from '@noble/hashes/sha2';
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils';
import type { RandomBytes } from '../types';

const B64URL = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

export function base64url(bytes: Uint8Array): string {
  let out = '';
  let i = 0;
  for (; i + 2 < bytes.length; i += 3) {
    const n = (bytes[i]! << 16) | (bytes[i + 1]! << 8) | bytes[i + 2]!;
    out += B64URL[(n >> 18) & 63]! + B64URL[(n >> 12) & 63]! + B64URL[(n >> 6) & 63]! + B64URL[n & 63]!;
  }
  const rem = bytes.length - i;
  if (rem === 1) {
    const n = bytes[i]! << 16;
    out += B64URL[(n >> 18) & 63]! + B64URL[(n >> 12) & 63]!;
  } else if (rem === 2) {
    const n = (bytes[i]! << 16) | (bytes[i + 1]! << 8);
    out += B64URL[(n >> 18) & 63]! + B64URL[(n >> 12) & 63]! + B64URL[(n >> 6) & 63]!;
  }
  return out;
}

export function sha256Hex(s: string): string {
  return bytesToHex(sha256(utf8ToBytes(s)));
}

/** URL-safe random token: n random bytes, base64url (32 bytes → 43 chars). */
export function randomToken(randomBytes: RandomBytes, n = 32): string {
  const b = randomBytes(n);
  if (b.length !== n) throw new Error('randomBytes returned the wrong length');
  return base64url(b);
}

/** RFC 4122 v4 UUID from injected randomness. */
export function randomUuid(randomBytes: RandomBytes): string {
  const b = randomBytes(16);
  b[6] = (b[6]! & 0x0f) | 0x40;
  b[8] = (b[8]! & 0x3f) | 0x80;
  const h = bytesToHex(b);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/** `length` decimal digits, uniformly distributed (rejection sampling on 32-bit words, no modulo bias). */
export function randomDigits(randomBytes: RandomBytes, length: number): string {
  const range = 10 ** length;
  if (range > 2 ** 32) throw new Error('too many digits');
  const limit = Math.floor(2 ** 32 / range) * range; // accept values < limit
  for (;;) {
    const b = randomBytes(4);
    const v = ((b[0]! << 24) >>> 0) + (b[1]! << 16) + (b[2]! << 8) + b[3]!;
    if (v < limit) return String(v % range).padStart(length, '0');
  }
}

/** Compares two strings in time independent of where they differ (length mismatch still walks `expected`). */
export function constantTimeEqual(given: string, expected: string): boolean {
  let diff = given.length ^ expected.length;
  for (let i = 0; i < expected.length; i++) {
    diff |= (given.charCodeAt(i) || 0) ^ expected.charCodeAt(i);
  }
  return diff === 0;
}
