/**
 * @cms/engine public types. See docs/PHONE_SERVER.md. Core code (everything except src/drivers/node.ts and tests)
 * must run in Hermes (React Native): no Node built-ins, no DOM-only APIs, no WebCrypto.
 */
import type {
  DailyJobsResult,
  EngineArgs,
  EngineContract,
  EngineErrorCode,
  EngineMethodName,
  EngineResult,
  ReportRequest,
  UploadResult,
} from '@cms/shared';

export type SqlParam = string | number | null;

/** Synchronous SQL driver. node:sqlite (DatabaseSync) and expo-sqlite (openDatabaseSync) both fit. */
export interface SqlDriver {
  exec(sql: string): void;
  run(sql: string, params?: SqlParam[]): { changes: number };
  get<T>(sql: string, params?: SqlParam[]): T | undefined;
  all<T>(sql: string, params?: SqlParam[]): T[];
  /** BEGIN IMMEDIATE … COMMIT; ROLLBACK and rethrow on error. Nested calls join the outer transaction. */
  transaction<T>(fn: () => T): T;
}

/** Document file storage. Keys: `${case_id}/${uuid}-${safe_file_name}`. */
export interface FileStore {
  importFile(srcPath: string, key: string, opts?: { move?: boolean }): Promise<{ size: number }>;
  writeBytes(key: string, bytes: Uint8Array): Promise<void>;
  readBytes(key: string): Promise<Uint8Array>;
  exists(key: string): Promise<boolean>;
  size(key: string): Promise<number>;
  delete(key: string): Promise<void>;
  absolutePath(key: string): string;
  listKeys(): Promise<string[]>;
  /** Modification time (ms since epoch) for the orphan sweep; null when unknown. */
  mtimeMs?(key: string): Promise<number | null>;
}

export interface Platform {
  /** Render report HTML to a PDF file; returns its absolute path. Phone: expo-print. Devserver: Playwright. */
  htmlToPdf?(html: string, fileName: string): Promise<string>;
  writeTempFile(name: string, bytes: Uint8Array): Promise<string>;
}

/** Cryptographic randomness, injected (Hermes has no WebCrypto). Node: crypto.randomBytes; RN: expo-crypto. */
export type RandomBytes = (n: number) => Uint8Array;

export class EngineError extends Error {
  readonly code: EngineErrorCode;
  readonly detail?: string;
  constructor(code: EngineErrorCode, message: string, detail?: string) {
    super(message);
    this.name = 'EngineError';
    this.code = code;
    this.detail = detail;
  }
  toJSON() {
    return { code: this.code, message: this.message, ...(this.detail ? { detail: this.detail } : {}) };
  }
}

export function isEngineError(e: unknown): e is EngineError {
  return e instanceof EngineError || (typeof e === 'object' && e !== null && (e as { name?: string }).name === 'EngineError');
}

/** One async method per EngineContract key, e.g. `engine.get_case({ id })`. */
export type EngineMethods = { [M in EngineMethodName]: (args: EngineArgs<M>) => Promise<EngineResult<M>> };

export interface DocumentFile {
  path: string;
  file_name: string;
  mime_type: string;
  size_bytes: number;
}

export interface ExportedReportFile {
  path: string;
  file_name: string;
  mime_type: string;
}

export interface Engine extends EngineMethods {
  call<M extends EngineMethodName>(method: M, args: EngineArgs<M>): Promise<EngineResult<M>>;
  addDocumentFromFile(a: {
    case_id: string;
    category_id: string;
    file_name: string;
    mime_type?: string;
    source_path: string;
    move?: boolean;
  }): Promise<UploadResult>;
  addDocumentFromBytes(a: { case_id: string; category_id: string; file_name: string; mime_type?: string; bytes: Uint8Array }): Promise<UploadResult>;
  getDocumentFile(document_id: string): Promise<DocumentFile>;
  exportReport(req: ReportRequest, platform: Platform): Promise<ExportedReportFile>;
  runDailyJobs(opts?: { now?: Date }): Promise<DailyJobsResult>;
  onChange(listener: (version: number) => void): () => void;
  snapshotDatabase(destPath: string): void;
  close(): void;
  readonly db: SqlDriver;
  readonly files: FileStore;
}

export interface CreateEngineOptions {
  db: SqlDriver;
  files: FileStore;
  now?: () => Date;
  uuid?: () => string;
  /** Called to close the underlying DB in engine.close(). */
  closeDb?: () => void;
}

export type { EngineContract, EngineMethodName, EngineArgs, EngineResult };
