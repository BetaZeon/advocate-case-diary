import { CmsError } from '@cms/api';

/** Minimal XMLHttpRequest surface used here (injectable for tests). */
export interface XhrLike {
  open(method: string, url: string): void;
  setRequestHeader(name: string, value: string): void;
  send(body: Blob | ArrayBuffer | Uint8Array): void;
  abort(): void;
  upload: { onprogress: ((e: { lengthComputable: boolean; loaded: number; total: number }) => void) | null };
  onload: (() => void) | null;
  onerror: (() => void) | null;
  onabort: (() => void) | null;
  ontimeout: (() => void) | null;
  status: number;
  responseText: string;
}

export interface XhrUploadParams {
  /** Supabase project URL, e.g. http://127.0.0.1:54321 */
  supabaseUrl: string;
  anonKey: string;
  /** The signed-in user's access token (storage RLS: first path segment must equal auth.uid()). */
  accessToken: string;
  bucket: string;
  path: string;
  body: Blob;
  contentType: string;
  /** 0..1 as bytes are sent. */
  onProgress?: (fraction: number) => void;
  signal?: AbortSignal;
  /** For tests. Defaults to `new XMLHttpRequest()`. */
  createXhr?: () => XhrLike;
}

/** `POST {url}/storage/v1/object/{bucket}/{path}` (each path segment URL-encoded). */
export function storageObjectUrl(supabaseUrl: string, bucket: string, path: string): string {
  const base = supabaseUrl.replace(/\/+$/, '');
  return `${base}/storage/v1/object/${encodeURIComponent(bucket)}/${path.split('/').map(encodeURIComponent).join('/')}`;
}

/**
 * Uploads one object to Supabase Storage with XMLHttpRequest so real upload progress is available
 * (supabase-js' storage client exposes none). Never overwrites (x-upsert: false).
 * Errors: CmsError NETWORK (connection failed / aborted / timed out), AUTH (401/403), STORAGE (other non-2xx).
 */
export function uploadWithProgress(p: XhrUploadParams): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const xhr = p.createXhr ? p.createXhr() : (new XMLHttpRequest() as unknown as XhrLike);
    xhr.open('POST', storageObjectUrl(p.supabaseUrl, p.bucket, p.path));
    xhr.setRequestHeader('Authorization', `Bearer ${p.accessToken}`);
    xhr.setRequestHeader('apikey', p.anonKey);
    xhr.setRequestHeader('x-upsert', 'false');
    xhr.setRequestHeader('content-type', p.contentType);
    xhr.setRequestHeader('cache-control', 'max-age=3600');

    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable && e.total > 0) p.onProgress?.(Math.min(1, e.loaded / e.total));
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        p.onProgress?.(1);
        resolve();
        return;
      }
      let message = '';
      try {
        const body = JSON.parse(xhr.responseText) as { message?: string; error?: string };
        message = body.message || body.error || '';
      } catch {
        message = xhr.responseText?.slice(0, 200) ?? '';
      }
      const detail = `HTTP ${xhr.status}${message ? `: ${message}` : ''}`;
      if (xhr.status === 401 || xhr.status === 403) {
        reject(new CmsError('AUTH', 'Upload not authorised. Please sign in again.', { detail, sqlState: String(xhr.status) }));
      } else {
        reject(new CmsError('STORAGE', 'Upload failed. Please try again.', { detail, sqlState: String(xhr.status) }));
      }
    };
    const networkError = (what: string) => () => reject(new CmsError('NETWORK', undefined, { detail: `upload ${what}` }));
    xhr.onerror = networkError('failed');
    xhr.ontimeout = networkError('timed out');
    xhr.onabort = networkError('aborted');
    if (p.signal) {
      if (p.signal.aborted) {
        xhr.abort();
        return;
      }
      p.signal.addEventListener('abort', () => xhr.abort(), { once: true });
    }
    xhr.send(p.body);
  });
}
