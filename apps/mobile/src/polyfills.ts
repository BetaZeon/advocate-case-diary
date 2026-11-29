/**
 * Must be imported first (src/app/_layout.tsx).
 * - URL / URLSearchParams: RN's built-in URL is incomplete (used by expo-router links and @cms/shared helpers).
 * - crypto.getRandomValues / randomUUID: backed by expo-crypto (Hermes has no Web Crypto).
 */
import 'react-native-url-polyfill/auto';
import * as ExpoCrypto from 'expo-crypto';

type CryptoLike = {
  getRandomValues?: <T extends ArrayBufferView | null>(array: T) => T;
  randomUUID?: () => string;
};

const g = globalThis as unknown as { crypto?: CryptoLike };
if (!g.crypto) g.crypto = {};
if (typeof g.crypto.getRandomValues !== 'function') {
  g.crypto.getRandomValues = (<T extends ArrayBufferView | null>(array: T): T =>
    ExpoCrypto.getRandomValues(array as unknown as Uint8Array) as unknown as T) as CryptoLike['getRandomValues'];
}
if (typeof g.crypto.randomUUID !== 'function') {
  g.crypto.randomUUID = () => ExpoCrypto.randomUUID();
}
