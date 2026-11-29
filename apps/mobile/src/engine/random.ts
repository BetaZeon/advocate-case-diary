import * as Crypto from 'expo-crypto';
import type { RandomBytes } from '@cms/engine';

/** Cryptographically secure random bytes (Hermes has no WebCrypto). */
export const randomBytes: RandomBytes = (n) => Crypto.getRandomBytes(n);
