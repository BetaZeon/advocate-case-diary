import { Directory, File, Paths } from 'expo-file-system';
import type { FileStore } from '@cms/engine';
import { assertSafeKey, toPath, toUri } from './paths';

export const DOCUMENTS_DIR_NAME = 'documents';

export function documentsRoot(): Directory {
  return new Directory(Paths.document, DOCUMENTS_DIR_NAME);
}

function ensureDir(dir: Directory) {
  if (!dir.exists) dir.create({ intermediates: true, idempotent: true });
}

/** FileStore on expo-file-system, rooted at `<documentDirectory>/documents/`. */
export function createFileStore(root: Directory = documentsRoot()): FileStore {
  ensureDir(root);
  const fileFor = (key: string) => new File(root, ...assertSafeKey(key));

  function walk(dir: Directory, prefix: string, out: string[]) {
    for (const entry of dir.list()) {
      const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry instanceof Directory) walk(entry, rel, out);
      else out.push(rel);
    }
  }

  return {
    async importFile(srcPath, key, opts) {
      const src = new File(toUri(srcPath));
      if (!src.exists) throw new Error(`Source file not found: ${srcPath}`);
      const dest = fileFor(key);
      ensureDir(dest.parentDirectory);
      if (dest.exists) dest.delete();
      // SDK 58: copy/move/write are async — await them before reading the size.
      if (opts?.move) await src.move(dest);
      else await src.copy(dest);
      return { size: new File(dest.uri).size };
    },
    async writeBytes(key, bytes) {
      const f = fileFor(key);
      ensureDir(f.parentDirectory);
      f.create({ overwrite: true });
      await f.write(bytes);
    },
    async readBytes(key) {
      return fileFor(key).bytes();
    },
    async exists(key) {
      return fileFor(key).exists;
    },
    async size(key) {
      const f = fileFor(key);
      return f.exists ? f.size : 0;
    },
    async delete(key) {
      const f = fileFor(key);
      if (f.exists) f.delete();
    },
    absolutePath(key) {
      return toPath(fileFor(key).uri);
    },
    async listKeys() {
      if (!root.exists) return [];
      const out: string[] = [];
      walk(root, '', out);
      return out;
    },
    async mtimeMs(key) {
      const f = fileFor(key);
      if (!f.exists) return null;
      return f.modificationTime ?? null;
    },
  };
}
