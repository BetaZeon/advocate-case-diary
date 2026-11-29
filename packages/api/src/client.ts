/**
 * The transport every @cms/api function takes as its first argument.
 *  - Phone app: `createLocalClient(engine)` (./local) calls the in-process @cms/engine.
 *  - Web portal: `createHttpClient()` (./http) calls the phone over HTTP (PHONE_HTTP in @cms/shared).
 */
import type { EngineArgs, EngineMethodName, EngineResult, ReportRequest, UploadResult } from '@cms/shared';

export type CmsClientKind = 'local' | 'http';

/**
 * - local: always 'unlocked' (the phone app runs its own PIN lock above this layer).
 * - http: 'unknown' (token stored, not yet verified) | 'unpaired' (no/expired token) | 'paired'.
 */
export type AuthState = 'unknown' | 'unpaired' | 'paired' | 'unlocked';

export interface PairResult {
  /** Token expires after this many idle minutes (PHONE_SERVER_DEFAULTS.tokenIdleMinutes). */
  idleTimeoutMinutes: number;
}

export interface CmsAuth {
  getState(): AuthState;
  /** Called on every state change. Returns an unsubscribe function. */
  subscribe(cb: (state: AuthState) => void): () => void;
  /** http: a token is stored and has not been rejected. local: always true. */
  isPaired(): boolean;
  /** http: exchange the 6-digit code shown on the phone for a token. local: throws VALIDATION. */
  pair(code: string, deviceName?: string): Promise<PairResult>;
  /** http: revoke the token on the phone (best effort) and forget it. local: no-op. */
  logout(): Promise<void>;
  /** http: GET /api/session → 'paired' | 'unpaired' (throws NETWORK when the phone is unreachable). local: 'unlocked'. */
  checkSession(): Promise<AuthState>;
}

export type UploadBody = Blob | ArrayBuffer | Uint8Array;

export interface TransportUploadParams {
  caseId: string;
  categoryId: string;
  fileName: string;
  mimeType?: string;
  /** File bytes (web; or small in-memory files on the phone). */
  body?: UploadBody;
  /** Phone only: local file path or file:// URI (e.g. from expo-document-picker / camera). */
  fileUri?: string;
  /** Phone only: move instead of copy the source file. Default: the local client's `moveUploads` option. */
  move?: boolean;
  /** 0..1. http with XMLHttpRequest reports real progress; otherwise only 0 and 1. */
  onProgress?: (fraction: number) => void;
}

export interface DocumentUrlOptions {
  /** http: ask the phone for Content-Disposition: attachment. */
  download?: boolean;
}

/** An exported report. http: `data` (bytes). local: `path` + `uri` of a temp file written by the engine. */
export interface ExportedFile {
  fileName: string;
  mimeType: string;
  /** http client: raw bytes. Web: `new Blob([data], { type: mimeType })`. */
  data?: ArrayBuffer;
  /** local client: absolute file path on the phone. */
  path?: string;
  /** local client: `file://` URI of `path` (for expo-sharing / expo-file-system). */
  uri?: string;
}

export interface CmsClient {
  readonly kind: CmsClientKind;
  call<M extends EngineMethodName>(method: M, args: EngineArgs<M>): Promise<EngineResult<M>>;
  uploadDocument(p: TransportUploadParams): Promise<UploadResult>;
  /** http: absolute one-time ticket URL (valid PHONE_SERVER_DEFAULTS.fileTicketSeconds, no auth header needed).
   *  local: `file://` URI of the stored file. */
  documentUrl(documentId: string, opts?: DocumentUrlOptions): Promise<string>;
  exportReport(req: ReportRequest): Promise<ExportedFile>;
  /** Calls `cb(version)` after every committed write. local: engine.onChange; http: long-poll /api/changes. */
  subscribeChanges(cb: (version: number) => void): () => void;
  readonly auth: CmsAuth;
}

/** Tiny observable used by both clients for auth state. */
export function createAuthStateStore(initial: AuthState) {
  let state = initial;
  const listeners = new Set<(s: AuthState) => void>();
  return {
    get: () => state,
    set(next: AuthState) {
      if (next === state) return;
      state = next;
      for (const l of [...listeners]) {
        try {
          l(next);
        } catch {
          /* listener errors must not break the transport */
        }
      }
    },
    subscribe(cb: (s: AuthState) => void): () => void {
      listeners.add(cb);
      return () => {
        listeners.delete(cb);
      };
    },
  };
}
