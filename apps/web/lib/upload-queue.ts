/**
 * Upload queue for the Documents tab: validates every chosen file up front, then uploads the valid ones one at a time
 * (the phone's single-threaded server handles one body at a time best) and reports per-file state + real progress.
 * The transfer itself is @cms/api's uploadDocument (XMLHttpRequest → POST /api/upload with upload progress).
 */
export type UploadState = 'queued' | 'uploading' | 'done' | 'error';

export interface UploadItem<F = File> {
  key: string;
  file: F;
  state: UploadState;
  /** 0..1 bytes sent. */
  progress?: number;
  error?: string;
}

export interface FileLike {
  name: string;
  size: number;
  type: string;
}

function messageOf(e: unknown, fallback: string): string {
  return e instanceof Error && e.message ? e.message : fallback;
}

/** One item per file: 'queued' when `validate` accepts it, else 'error' with the validation message. */
export function prepareBatch<F extends FileLike>(files: Iterable<F>, validate: (f: F) => void, keyPrefix = String(Date.now())): UploadItem<F>[] {
  return Array.from(files, (file, i) => {
    const key = `${keyPrefix}-${i}-${file.name}`;
    try {
      validate(file);
      return { key, file, state: 'queued' as const };
    } catch (e) {
      return { key, file, state: 'error' as const, error: messageOf(e, 'Invalid file') };
    }
  });
}

/**
 * Uploads the queued items sequentially. `patch` receives every state change (uploading + progress, done, error).
 * A failing file does not stop the rest. Resolves with the number of successful uploads.
 */
export async function runUploads<F>(
  items: UploadItem<F>[],
  upload: (file: F, onProgress: (fraction: number) => void) => Promise<unknown>,
  patch: (key: string, p: Partial<UploadItem<F>>) => void,
): Promise<number> {
  let ok = 0;
  for (const item of items) {
    if (item.state !== 'queued') continue;
    patch(item.key, { state: 'uploading', progress: 0 });
    try {
      await upload(item.file, (f) => patch(item.key, { progress: Math.max(0, Math.min(1, f)) }));
      patch(item.key, { state: 'done', progress: 1 });
      ok++;
    } catch (e) {
      patch(item.key, { state: 'error', error: messageOf(e, 'Upload failed') });
    }
  }
  return ok;
}
