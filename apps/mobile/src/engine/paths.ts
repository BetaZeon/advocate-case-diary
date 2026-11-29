/** Helpers between `file://` URIs (expo APIs) and plain absolute paths (engine / Kotlin / SQLite). */
export function toPath(uriOrPath: string): string {
  if (!uriOrPath.startsWith('file://')) return uriOrPath;
  const p = uriOrPath.slice('file://'.length);
  try {
    return decodeURIComponent(p);
  } catch {
    return p;
  }
}

export function toUri(uriOrPath: string): string {
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(uriOrPath)) return uriOrPath;
  return `file://${encodeURI(uriOrPath)}`;
}

/** Reject keys that could escape the store root. */
export function assertSafeKey(key: string): string[] {
  const parts = key.split('/');
  if (!key || parts.some((p) => p === '' || p === '.' || p === '..' || p.includes('\\'))) {
    throw new Error(`Invalid file key: ${key}`);
  }
  return parts;
}
