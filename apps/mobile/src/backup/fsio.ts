/**
 * expo-file-system glue for the backup: zip sink/source over FileHandle, native SHA-256, small fs helpers.
 */
import { Directory, File, FileMode, Paths } from 'expo-file-system';
import type { ByteSource, ZipSink } from './zip';

export function toUri(p: string): string {
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(p)) return p;
  return `file://${encodeURI(p)}`;
}

export function toPath(uri: string): string {
  if (!uri.startsWith('file://')) return uri;
  const p = uri.slice('file://'.length);
  try {
    return decodeURIComponent(p);
  } catch {
    return p;
  }
}

/** Lower-case hex SHA-256 computed natively (no bytes through JS). */
export async function sha256File(uri: string): Promise<string> {
  const d = await new File(uri).digest('SHA-256');
  return d.toLowerCase();
}

export function fileSize(uri: string): number {
  const f = new File(uri);
  return f.exists ? f.size : -1;
}

export function ensureDir(dir: Directory): Directory {
  if (!dir.exists) dir.create({ intermediates: true, idempotent: true });
  return dir;
}

export function removeQuietly(entry: File | Directory) {
  try {
    if (entry.exists) entry.delete();
  } catch {
    // best effort
  }
}

/** Our own working folders. Never inside the engine's documents folder. */
export function backupStateDir(): Directory {
  return ensureDir(new Directory(Paths.document, 'backup-state'));
}
export function backupWorkDir(name: string): Directory {
  return ensureDir(new Directory(Paths.cache, 'backup-work', name));
}

/** Free bytes on the app's storage, or Infinity when unknown. */
export function availableBytes(): number {
  try {
    const n = Paths.availableDiskSpace;
    return typeof n === 'number' && n > 0 ? n : Infinity;
  } catch {
    return Infinity;
  }
}

/** Appending zip sink over a FileHandle (Truncate mode); `writeAt` seeks back to patch a header. */
export function fileZipSink(file: File): ZipSink & { close(): void } {
  if (!file.parentDirectory.exists) file.parentDirectory.create({ intermediates: true, idempotent: true });
  file.create({ overwrite: true });
  const h = file.open(FileMode.ReadWrite);
  let end = 0;
  return {
    async write(bytes) {
      h.offset = end;
      await h.writeBytes(bytes);
      end += bytes.length;
    },
    async writeAt(offset, bytes) {
      h.offset = offset;
      h.writeBytesSync(bytes);
      h.offset = end;
    },
    close() {
      h.close();
    },
  };
}

/** Random-access source over a FileHandle (works for file:// and, when the provider allows seeking, content://). */
export function fileByteSource(file: File): ByteSource & { close(): void } {
  const h = file.open(FileMode.ReadOnly);
  const size = h.size ?? file.size;
  if (typeof size !== 'number' || size < 0) {
    h.close();
    throw new Error('Cannot read the size of the selected file.');
  }
  return {
    size,
    async read(offset, length) {
      h.offset = offset;
      return h.readBytes(length);
    },
    close() {
      h.close();
    },
  };
}

/** Chunks of a file, for ZipWriter.addEntry. */
export async function* fileChunks(file: File, chunkSize = 1 << 20): AsyncGenerator<Uint8Array> {
  const h = file.open(FileMode.ReadOnly);
  try {
    for (;;) {
      const c = await h.readBytes(chunkSize);
      if (c.length === 0) return;
      yield c;
    }
  } finally {
    h.close();
  }
}

/** Streaming writer for restore (one entry → one file). */
export function fileWriter(file: File): { write(c: Uint8Array): Promise<void>; close(): void } {
  if (!file.parentDirectory.exists) file.parentDirectory.create({ intermediates: true, idempotent: true });
  file.create({ overwrite: true });
  const h = file.open(FileMode.Truncate);
  return {
    write(c) {
      return h.writeBytes(c);
    },
    close() {
      h.close();
    },
  };
}

/** Copies a file to another (possibly SAF content://) file in chunks. */
export async function copyInChunks(src: File, dest: File, onProgress?: (done: number) => void): Promise<void> {
  const out = dest.open(FileMode.Truncate);
  let done = 0;
  try {
    for await (const c of fileChunks(src)) {
      await out.writeBytes(c);
      done += c.length;
      onProgress?.(done);
    }
  } finally {
    out.close();
  }
}

/** Recursively lists files under `dir` as relative keys (`a/b.pdf`). */
export function listFilesRecursive(dir: Directory, prefix = ''): string[] {
  if (!dir.exists) return [];
  const out: string[] = [];
  for (const e of dir.list()) {
    const rel = prefix ? `${prefix}/${e.name}` : e.name;
    if (e instanceof Directory) out.push(...listFilesRecursive(e, rel));
    else out.push(rel);
  }
  return out;
}

function pathInfo(uri: string): { exists: boolean; isDirectory: boolean } {
  const i = Paths.info(uri);
  return { exists: i.exists, isDirectory: !!i.isDirectory };
}

/** SwapFs / VerifyFs (restore.ts) over expo-file-system. All URIs are file://. */
export const expoFs = {
  exists(uri: string): boolean {
    return pathInfo(uri).exists;
  },
  move(from: string, to: string): void {
    const info = pathInfo(from);
    if (!info.exists) throw new Error(`missing ${from}`);
    if (info.isDirectory) new Directory(from).moveSync(new Directory(to));
    else new File(from).moveSync(new File(to));
  },
  remove(uri: string): void {
    const info = pathInfo(uri);
    if (!info.exists) return;
    if (info.isDirectory) new Directory(uri).delete();
    else new File(uri).delete();
  },
  mkdirp(uri: string): void {
    const d = new Directory(uri);
    if (!d.exists) d.create({ intermediates: true, idempotent: true });
  },
  size(uri: string): number {
    return fileSize(uri);
  },
  sha256(uri: string): Promise<string> {
    return sha256File(uri);
  },
};
