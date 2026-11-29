import { Directory, File, Paths } from 'expo-file-system';
import * as Print from 'expo-print';
import type { Platform } from '@cms/engine';
import { safeFileName } from '@cms/shared';
import { toPath, toUri } from './paths';

/** A4 landscape in PostScript points. */
const A4_LANDSCAPE = { width: 842, height: 595 };

function tempDir(): Directory {
  const dir = new Directory(Paths.cache, 'engine-tmp', `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
  dir.create({ intermediates: true, idempotent: true });
  return dir;
}

/** Engine Platform for the phone: temp files in the cache dir, PDFs via expo-print. Returns plain absolute paths. */
export const phonePlatform: Platform = {
  async writeTempFile(name, bytes) {
    const f = new File(tempDir(), safeFileName(name));
    f.create({ overwrite: true });
    await f.write(bytes);
    return toPath(f.uri);
  },
  async htmlToPdf(html, fileName) {
    const { uri } = await Print.printToFileAsync({ html, ...A4_LANDSCAPE });
    const printed = new File(toUri(uri));
    const dest = new File(tempDir(), safeFileName(fileName));
    await printed.move(dest);
    return toPath(dest.uri);
  },
};

/** Remove generated temp files (reports, uploads) older than an hour. */
export function sweepTempFiles(maxAgeMs = 60 * 60 * 1000) {
  const root = new Directory(Paths.cache, 'engine-tmp');
  if (!root.exists) return;
  const cutoff = Date.now() - maxAgeMs;
  for (const entry of root.list()) {
    const ts = Number(entry.name.split('-')[0]);
    if (Number.isFinite(ts) && ts < cutoff) {
      try {
        entry.delete();
      } catch {
        /* ignore */
      }
    }
  }
}
