/**
 * Persistent upload queue — pure TypeScript, no React Native imports.
 * Everything platform-specific (AsyncStorage, NetInfo, expo-file-system, Supabase) is injected
 * through the interfaces below so the queue logic is unit-testable in Node.
 */

export type UploadJobStatus = 'pending' | 'uploading' | 'failed';

export interface UploadJob {
  /** Also used as the storage object uuid, so a retried upload overwrites the same object. */
  id: string;
  caseId: string;
  /** Shown in the uploads screen ("CMS-2025-00012"). Optional. */
  caseLabel?: string | null;
  categoryId: string;
  categoryName?: string | null;
  fileName: string;
  mimeType: string;
  /** Private copy inside the app's document directory (deleted on success / removal). */
  localUri: string;
  sizeBytes: number;
  attempts: number;
  status: UploadJobStatus;
  error: string | null;
  /** Epoch ms before which the job must not be retried (exponential backoff). */
  nextAttemptAt: number;
  createdAt: number;
  /** 0..1 — transient, not meaningful after a restart. */
  progress: number;
}

export interface EnqueueInput {
  caseId: string;
  caseLabel?: string | null;
  categoryId: string;
  categoryName?: string | null;
  fileName: string;
  mimeType: string;
  /** Source file (picker/scanner/cache). The queue copies it into its own storage first. */
  sourceUri: string;
  /** Delete the source after copying (true for temp files we created, e.g. a merged scan PDF). */
  deleteSource?: boolean;
}

/** Persists the job list (AsyncStorage in the app, a Map in tests). */
export interface QueueStorage {
  load(): Promise<UploadJob[]>;
  save(jobs: UploadJob[]): Promise<void>;
}

/** Local file operations (expo-file-system in the app). */
export interface QueueFileStore {
  /** Copy `sourceUri` into queue-owned storage; returns the new uri and its size in bytes. */
  importFile(sourceUri: string, jobId: string, fileName: string): Promise<{ uri: string; sizeBytes: number }>;
  remove(uri: string): Promise<void>;
  deleteSource?(uri: string): Promise<void>;
}

export interface NetworkMonitor {
  isOnline(): Promise<boolean> | boolean;
  /** Called with the new state whenever connectivity changes. Returns unsubscribe. */
  subscribe(listener: (online: boolean) => void): () => void;
}

/** Thrown by an uploader to mark a failure that retrying cannot fix (bad file type, case deleted, …). */
export class PermanentUploadError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PermanentUploadError';
  }
}

export interface Uploader {
  /** Upload the file and register the document. Throw on failure; resolve on success. */
  upload(job: UploadJob, onProgress: (fraction: number) => void): Promise<void>;
}

export interface TimerApi {
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

export interface UploadQueueDeps {
  storage: QueueStorage;
  files: QueueFileStore;
  network: NetworkMonitor;
  uploader: Uploader;
  newId: () => string;
  now?: () => number;
  timers?: TimerApi;
  maxAttempts?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
  /** Called after a job succeeded and was removed (e.g. invalidate the case's document queries). */
  onJobSucceeded?: (job: UploadJob) => void;
  onError?: (e: unknown) => void;
}
