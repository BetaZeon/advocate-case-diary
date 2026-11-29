import type { FileStore } from '@cms/engine';

/** In-memory FileStore for tests; `sources` simulates files on disk for importFile. */
export function memoryFileStore(sources: Map<string, Uint8Array> = new Map()): FileStore & { data: Map<string, Uint8Array> } {
  const data = new Map<string, Uint8Array>();
  return {
    data,
    async importFile(src, key, opts) {
      const bytes = sources.get(src);
      if (!bytes) throw new Error(`missing ${src}`);
      data.set(key, bytes);
      if (opts?.move) sources.delete(src);
      return { size: bytes.byteLength };
    },
    async writeBytes(key, bytes) {
      data.set(key, bytes);
    },
    async readBytes(key) {
      const b = data.get(key);
      if (!b) throw new Error(`missing ${key}`);
      return b;
    },
    async exists(key) {
      return data.has(key);
    },
    async size(key) {
      return data.get(key)?.byteLength ?? 0;
    },
    async delete(key) {
      data.delete(key);
    },
    absolutePath: (key) => `/mem/${key}`,
    async listKeys() {
      return [...data.keys()];
    },
    async mtimeMs() {
      return 0;
    },
  };
}
