import * as Crypto from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';
import { PinVault, type KeyValueStore } from './pin';

const secureStore: KeyValueStore = {
  get: (k) => SecureStore.getItemAsync(k),
  set: (k, v) => SecureStore.setItemAsync(k, v),
  remove: (k) => SecureStore.deleteItemAsync(k),
};

function toHex(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += b.toString(16).padStart(2, '0');
  return s;
}

/** The app's PIN vault: expo-secure-store + expo-crypto SHA-256. */
export const pinVault = new PinVault({
  store: secureStore,
  sha256Hex: (text) => Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, text, { encoding: Crypto.CryptoEncoding.HEX }),
  randomHex: (n) => toHex(Crypto.getRandomBytes(n)),
  randomBytes: (n) => Crypto.getRandomBytes(n),
  now: Date.now,
});
