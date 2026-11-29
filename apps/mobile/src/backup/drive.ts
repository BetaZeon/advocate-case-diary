/**
 * Google Drive REST v3 client (only what the backup needs). Transport and tokens are injected, so request
 * construction is unit-tested with mocks; the phone wires `fetch` + expo-file-system upload/download (driveRn.ts).
 *
 * Uploads use the resumable protocol for every file: `POST /upload/drive/v3/files?uploadType=resumable` with the
 * JSON metadata returns a session URI, and the file body is then `PUT` to it by expo-file-system straight from disk
 * (no bytes pass through JS). A file only appears on Drive once its body is complete, so an interrupted upload never
 * leaves a half-written document that a later run would mistake for a finished one.
 */

export const DRIVE_API = 'https://www.googleapis.com/drive/v3';
export const DRIVE_UPLOAD_API = 'https://www.googleapis.com/upload/drive/v3';
export const FOLDER_MIME = 'application/vnd.google-apps.folder';
export const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.file';

export interface DriveFile {
  id: string;
  name: string;
  size?: string;
  mimeType?: string;
  createdTime?: string;
  appProperties?: Record<string, string>;
}

export interface HttpResponseLike {
  status: number;
  headers: { get(name: string): string | null };
  text(): Promise<string>;
}

export interface DriveTransport {
  fetch(url: string, init: { method: string; headers: Record<string, string>; body?: string }): Promise<HttpResponseLike>;
  /** PUT a local file as the raw request body (streams from disk). */
  uploadFile(
    url: string,
    fileUri: string,
    init: { method: 'PUT'; headers: Record<string, string>; onProgress?: (sent: number, total: number) => void },
  ): Promise<{ status: number; body: string }>;
  /** GET into a local file (streams to disk). Must reject with an error whose `status` is the HTTP status. */
  downloadFile(url: string, destUri: string, init: { headers: Record<string, string>; onProgress?: (written: number, total: number) => void }): Promise<void>;
  sleep(ms: number): Promise<void>;
}

export interface TokenProvider {
  getAccessToken(): Promise<string>;
  /** Drop a token the API rejected (401) so the next getAccessToken() fetches a fresh one. */
  invalidate(token: string): Promise<void>;
}

export class DriveError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly reason?: string,
  ) {
    super(message);
    this.name = 'DriveError';
  }
}

const FILE_FIELDS = 'id,name,size,mimeType,createdTime,appProperties';
const RETRYABLE = new Set([408, 429, 500, 502, 503, 504]);

/** Escape a value for a Drive `q` string literal. */
export function qString(v: string): string {
  return `'${v.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
}

function friendly(status: number, body: string): DriveError {
  let reason: string | undefined;
  let msg = '';
  try {
    const j = JSON.parse(body) as { error?: { message?: string; errors?: { reason?: string }[] } };
    reason = j.error?.errors?.[0]?.reason;
    msg = j.error?.message ?? '';
  } catch {
    // not JSON
  }
  if (reason === 'storageQuotaExceeded') return new DriveError(status, 'Your Google Drive is full. Free up space or buy more storage, then try again.', reason);
  if (status === 401) return new DriveError(status, 'Google sign-in expired. Connect your Google account again.', reason);
  if (status === 403 && (reason === 'userRateLimitExceeded' || reason === 'rateLimitExceeded')) {
    return new DriveError(status, 'Google Drive is busy. The backup will retry later.', reason);
  }
  if (status === 404) return new DriveError(status, 'File not found on Google Drive.', reason);
  return new DriveError(status, `Google Drive error ${status}${msg ? `: ${msg}` : ''}`, reason);
}

function isRetryable(status: number, reason?: string) {
  return RETRYABLE.has(status) || (status === 403 && (reason === 'userRateLimitExceeded' || reason === 'rateLimitExceeded'));
}

export interface DriveClientOptions {
  transport: DriveTransport;
  tokens: TokenProvider;
  /** Attempts for retryable errors (429/5xx/network). Default 4. */
  attempts?: number;
}

export function createDriveClient({ transport, tokens, attempts = 4 }: DriveClientOptions) {
  /** Runs `op` with a bearer token; refreshes the token once on 401; retries 429/5xx/network errors with backoff. */
  async function withAuth<T>(op: (auth: Record<string, string>) => Promise<T>): Promise<T> {
    let refreshed = false;
    for (let attempt = 1; ; attempt++) {
      const token = await tokens.getAccessToken();
      try {
        return await op({ Authorization: `Bearer ${token}` });
      } catch (e) {
        const status = (e as { status?: number }).status;
        const reason = (e as { reason?: string }).reason;
        if (status === 401 && !refreshed) {
          refreshed = true;
          await tokens.invalidate(token);
          attempt--;
          continue;
        }
        const network = status === undefined; // fetch/upload rejected without an HTTP status
        if (attempt < attempts && (network || isRetryable(status, reason))) {
          await transport.sleep(Math.min(30_000, 1000 * 2 ** (attempt - 1)));
          continue;
        }
        throw e;
      }
    }
  }

  async function request(method: string, url: string, body?: unknown, extraHeaders: Record<string, string> = {}): Promise<HttpResponseLike> {
    return withAuth(async (auth) => {
      const headers: Record<string, string> = { ...auth, ...extraHeaders };
      if (body !== undefined) headers['Content-Type'] = 'application/json; charset=UTF-8';
      const res = await transport.fetch(url, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
      if (res.status >= 400) throw friendly(res.status, await res.text());
      return res;
    });
  }

  async function json<T>(method: string, url: string, body?: unknown): Promise<T> {
    const res = await request(method, url, body);
    const text = await res.text();
    return (text ? JSON.parse(text) : {}) as T;
  }

  async function list(q: string): Promise<DriveFile[]> {
    const out: DriveFile[] = [];
    let pageToken: string | undefined;
    do {
      const params = new URLSearchParamsLite({
        q,
        spaces: 'drive',
        pageSize: '1000',
        fields: `nextPageToken,files(${FILE_FIELDS})`,
        ...(pageToken ? { pageToken } : {}),
      });
      const page = await json<{ files?: DriveFile[]; nextPageToken?: string }>('GET', `${DRIVE_API}/files?${params}`);
      out.push(...(page.files ?? []));
      pageToken = page.nextPageToken;
    } while (pageToken);
    return out;
  }

  return {
    list,

    listChildren(folderId: string, extra?: string) {
      return list(`${qString(folderId)} in parents and trashed = false${extra ? ` and ${extra}` : ''}`);
    },

    /** Finds a folder this app created (`appProperties.cdRole = role`) under `parentId` (or My Drive root), else creates it. */
    async ensureFolder(name: string, role: string, parentId?: string): Promise<string> {
      const q = [
        `mimeType = ${qString(FOLDER_MIME)}`,
        'trashed = false',
        `appProperties has { key='cdRole' and value=${qString(role)} }`,
        parentId ? `${qString(parentId)} in parents` : `'root' in parents`,
      ].join(' and ');
      const found = await list(q);
      if (found.length > 0) {
        // Oldest wins if two were ever created concurrently.
        found.sort((a, b) => (a.createdTime ?? '').localeCompare(b.createdTime ?? ''));
        return found[0]!.id;
      }
      const created = await json<DriveFile>('POST', `${DRIVE_API}/files?fields=${FILE_FIELDS}`, {
        name,
        mimeType: FOLDER_MIME,
        appProperties: { cdRole: role },
        ...(parentId ? { parents: [parentId] } : {}),
      });
      return created.id;
    },

    /** Resumable upload of a local file (body streamed from disk). */
    async uploadFile(a: {
      name: string;
      parentId: string;
      fileUri: string;
      size: number;
      mimeType: string;
      appProperties?: Record<string, string>;
      onProgress?: (sent: number, total: number) => void;
    }): Promise<DriveFile> {
      return withAuth(async (auth) => {
        const init = await transport.fetch(`${DRIVE_UPLOAD_API}/files?uploadType=resumable&fields=${FILE_FIELDS}`, {
          method: 'POST',
          headers: {
            ...auth,
            'Content-Type': 'application/json; charset=UTF-8',
            'X-Upload-Content-Type': a.mimeType,
            'X-Upload-Content-Length': String(a.size),
          },
          body: JSON.stringify({ name: a.name, parents: [a.parentId], mimeType: a.mimeType, appProperties: a.appProperties ?? {} }),
        });
        if (init.status >= 400) throw friendly(init.status, await init.text());
        const session = init.headers.get('location') ?? init.headers.get('Location');
        if (!session) throw new DriveError(0, 'Google Drive did not return an upload session.');
        const res = await transport.uploadFile(session, a.fileUri, {
          method: 'PUT',
          headers: { ...auth, 'Content-Type': a.mimeType },
          onProgress: a.onProgress,
        });
        if (res.status >= 400) throw friendly(res.status, res.body);
        const file = JSON.parse(res.body) as DriveFile;
        if (file.size !== undefined && Number(file.size) !== a.size) {
          throw new DriveError(0, `Upload of ${a.name} was incomplete (${file.size} of ${a.size} bytes).`);
        }
        return file;
      });
    },

    async downloadFile(id: string, destUri: string, onProgress?: (written: number, total: number) => void): Promise<void> {
      await withAuth((auth) => transport.downloadFile(`${DRIVE_API}/files/${encodeURIComponent(id)}?alt=media`, destUri, { headers: auth, onProgress }));
    },

    async downloadText(id: string): Promise<string> {
      const res = await request('GET', `${DRIVE_API}/files/${encodeURIComponent(id)}?alt=media`);
      return res.text();
    },

    /** Permanently deletes a file this app created (drive.file allows it). A missing file is not an error. */
    async deleteFile(id: string): Promise<void> {
      try {
        await request('DELETE', `${DRIVE_API}/files/${encodeURIComponent(id)}`);
      } catch (e) {
        if ((e as DriveError).status === 404) return;
        throw e;
      }
    },

    async about(): Promise<{ limit?: number; usage?: number }> {
      const r = await json<{ storageQuota?: { limit?: string; usage?: string } }>('GET', `${DRIVE_API}/about?fields=storageQuota`);
      return { limit: r.storageQuota?.limit ? Number(r.storageQuota.limit) : undefined, usage: r.storageQuota?.usage ? Number(r.storageQuota.usage) : undefined };
    },
  };
}

export type DriveClient = ReturnType<typeof createDriveClient>;

/** Tiny query-string builder (RN's URLSearchParams polyfill differs across versions). */
class URLSearchParamsLite {
  constructor(private readonly params: Record<string, string>) {}
  toString() {
    return Object.entries(this.params)
      .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
      .join('&');
  }
}
