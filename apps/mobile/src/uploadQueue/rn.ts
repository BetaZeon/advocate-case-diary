/**
 * React Native implementations of the upload queue's injected dependencies:
 * AsyncStorage (persistence), expo-file-system (local copies + upload with progress),
 * NetInfo (connectivity) and @cms/api (storage path + register_document).
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import NetInfo from '@react-native-community/netinfo';
import { Directory, File, Paths, UploadType } from 'expo-file-system';
import { STORAGE_BUCKET, safeFileName } from '@cms/shared';
import {
  CmsError,
  buildStoragePath,
  isCmsError,
  finalizeUploadedDocument,
  toCmsError,
  uploadDocument,
  validateUpload,
  type CmsClient,
} from '@cms/api';
import { UploadQueue } from './queue';
import { PermanentUploadError, type NetworkMonitor, type QueueFileStore, type QueueStorage, type Uploader, type UploadJob } from './types';

const STORAGE_KEY = 'cms.uploadQueue.v1';
const UPLOAD_DIR = 'pending-uploads';

export const asyncStorageQueueStorage: QueueStorage = {
  async load() {
    const raw = await AsyncStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    try {
      const parsed = JSON.parse(raw) as unknown;
      return Array.isArray(parsed) ? (parsed as UploadJob[]) : [];
    } catch {
      return [];
    }
  },
  async save(jobs) {
    await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(jobs.map((j) => ({ ...j, progress: 0 }))));
  },
};

function uploadDir(): Directory {
  const dir = new Directory(Paths.document, UPLOAD_DIR);
  if (!dir.exists) dir.create({ intermediates: true, idempotent: true });
  return dir;
}

export const expoFileStore: QueueFileStore = {
  async importFile(sourceUri, jobId, fileName) {
    const src = new File(sourceUri);
    const dest = new File(uploadDir(), `${jobId}-${safeFileName(fileName)}`);
    await src.copy(dest);
    const size = dest.size;
    return { uri: dest.uri, sizeBytes: size };
  },
  async remove(uri) {
    const f = new File(uri);
    if (f.exists) f.delete();
  },
  async deleteSource(uri) {
    const f = new File(uri);
    if (f.exists) f.delete();
  },
};

/** Connected AND (internet reachable or not yet known). */
function isOnlineState(s: { isConnected: boolean | null; isInternetReachable: boolean | null }): boolean {
  return s.isConnected !== false && s.isInternetReachable !== false;
}

export const netInfoMonitor: NetworkMonitor = {
  async isOnline() {
    return isOnlineState(await NetInfo.fetch());
  },
  subscribe(listener) {
    let last: boolean | null = null;
    return NetInfo.addEventListener((s) => {
      const online = isOnlineState(s);
      if (online !== last) {
        last = online;
        listener(online);
      }
    });
  },
};

function encodeStoragePath(path: string): string {
  return path.split('/').map(encodeURIComponent).join('/');
}

/** CmsError codes that retrying will not fix. */
const PERMANENT_CODES = new Set(['VALIDATION', 'NOT_FOUND', 'INVALID_TRANSITION', 'COMPANY_INACTIVE']);

function asQueueError(e: unknown): Error {
  if (e instanceof PermanentUploadError) return e;
  const err = isCmsError(e) ? e : toCmsError(e);
  if (PERMANENT_CODES.has(err.code)) return new PermanentUploadError(err.message);
  return err;
}

/**
 * Uploads with real progress: streams the local file to the Supabase Storage REST endpoint
 * (`POST /storage/v1/object/<bucket>/<path>`, raw body, user JWT) via expo-file-system's
 * UploadTask, then registers it with rpc register_document. Uses the job id as the object uuid
 * and `x-upsert`, so a retry after "uploaded but not registered" overwrites instead of failing.
 */
export function createSupabaseUploader(client: CmsClient, cfg: { url: string; anonKey: string }): Uploader {
  return {
    async upload(job, onProgress) {
      try {
        const file = new File(job.localUri);
        if (!file.exists) throw new PermanentUploadError('The local copy of this file is missing. Delete and add it again.');
        const size = file.size || job.sizeBytes;
        const mimeType = validateUpload(job.fileName, size, job.mimeType); // throws VALIDATION → permanent

        const { data } = await client.auth.getSession(); // refreshes an expired access token
        const session = data.session;
        if (!session) throw new CmsError('AUTH', 'Sign in to upload documents.');
        const storagePath = buildStoragePath(session.user.id, job.caseId, job.fileName, job.id);

        onProgress(0);
        if (typeof file.createUploadTask === 'function') {
          const task = file.createUploadTask(`${cfg.url}/storage/v1/object/${STORAGE_BUCKET}/${encodeStoragePath(storagePath)}`, {
            httpMethod: 'POST',
            uploadType: UploadType.BINARY_CONTENT,
            mimeType,
            headers: {
              Authorization: `Bearer ${session.access_token}`,
              apikey: cfg.anonKey,
              'Content-Type': mimeType,
              'x-upsert': 'true',
              'cache-control': 'max-age=3600',
            },
            onProgress: ({ bytesSent, totalBytes }) => {
              if (totalBytes > 0) onProgress(Math.min(0.99, bytesSent / totalBytes));
            },
          });
          const res = await task.uploadAsync();
          if (res.status < 200 || res.status >= 300) {
            let msg = `Upload failed (HTTP ${res.status})`;
            try {
              const body = JSON.parse(res.body) as { message?: string; error?: string };
              msg = body.message || body.error || msg;
            } catch {
              /* not JSON */
            }
            if (res.status === 413 || res.status === 415) throw new PermanentUploadError(msg);
            throw new CmsError(res.status === 401 || res.status === 403 ? 'AUTH' : 'STORAGE', msg);
          }
          // register_document verifies the object exists and reads size/mime from storage metadata; finalize also
          // removes the object on a definitive failure and resolves network-ambiguous outcomes.
          await finalizeUploadedDocument(client, {
            caseId: job.caseId,
            categoryId: job.categoryId,
            fileName: job.fileName,
            storagePath,
            mimeType,
            sizeBytes: size,
          });
        } else {
          // Fallback (no native upload task): bytes in memory via supabase-js; progress 0 → 1.
          const body = await file.bytes();
          await uploadDocument(client, { caseId: job.caseId, categoryId: job.categoryId, fileName: job.fileName, mimeType, body });
        }
        onProgress(1);
      } catch (e) {
        throw asQueueError(e);
      }
    },
  };
}

export function createAppUploadQueue(
  client: CmsClient,
  cfg: { url: string; anonKey: string },
  opts: { newId: () => string; onJobSucceeded?: (job: UploadJob) => void },
): UploadQueue {
  return new UploadQueue({
    storage: asyncStorageQueueStorage,
    files: expoFileStore,
    network: netInfoMonitor,
    uploader: createSupabaseUploader(client, cfg),
    newId: opts.newId,
    onJobSucceeded: opts.onJobSucceeded,
    onError: (e) => {
      if (__DEV__) console.warn('[uploadQueue]', e);
    },
  });
}
