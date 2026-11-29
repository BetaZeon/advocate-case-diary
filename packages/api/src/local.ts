/**
 * Phone transport: calls the in-process @cms/engine directly. Types only are imported from @cms/engine, so this module
 * adds no engine code to any bundle; the app passes its own engine instance.
 */
import type { Engine, Platform } from '@cms/engine';
import type { EngineArgs, EngineMethodName, EngineResult, ReportRequest, UploadResult } from '@cms/shared';
import { createAuthStateStore, type CmsClient, type DocumentUrlOptions, type ExportedFile, type TransportUploadParams } from './client';
import { CmsError, toCmsError } from './errors';
import { fileUriToPath, pathToFileUri } from './internal';

/** The engine surface the local client uses (the real `Engine` satisfies it). */
export type LocalEngine = Pick<Engine, 'call' | 'addDocumentFromFile' | 'addDocumentFromBytes' | 'getDocumentFile' | 'exportReport' | 'onChange'>;

export interface LocalClientOptions {
  /** Needed by exportReport (PDF rendering / temp files). Without it exportReport throws STORAGE. */
  platform?: Platform;
  /** Default for uploads from `fileUri`: move the source file into document storage instead of copying. Default false. */
  moveUploads?: boolean;
}

export interface LocalCmsClient extends CmsClient {
  readonly kind: 'local';
  readonly engine: LocalEngine;
}

async function toBytes(body: Blob | ArrayBuffer | Uint8Array): Promise<Uint8Array> {
  if (body instanceof Uint8Array) return body;
  if (body instanceof ArrayBuffer) return new Uint8Array(body);
  if (ArrayBuffer.isView(body)) return new Uint8Array(body.buffer, body.byteOffset, body.byteLength);
  return new Uint8Array(await (body as Blob).arrayBuffer());
}

async function guard<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    throw toCmsError(e);
  }
}

export function createLocalClient(engine: LocalEngine, opts: LocalClientOptions = {}): LocalCmsClient {
  const authState = createAuthStateStore('unlocked');

  return {
    kind: 'local',
    engine,

    call<M extends EngineMethodName>(method: M, args: EngineArgs<M>): Promise<EngineResult<M>> {
      return guard(() => engine.call(method, args));
    },

    uploadDocument(p: TransportUploadParams): Promise<UploadResult> {
      return guard(async () => {
        p.onProgress?.(0);
        let res: UploadResult;
        if (p.fileUri) {
          res = await engine.addDocumentFromFile({
            case_id: p.caseId,
            category_id: p.categoryId,
            file_name: p.fileName,
            ...(p.mimeType ? { mime_type: p.mimeType } : {}),
            source_path: fileUriToPath(p.fileUri),
            move: p.move ?? opts.moveUploads ?? false,
          });
        } else if (p.body !== undefined) {
          res = await engine.addDocumentFromBytes({
            case_id: p.caseId,
            category_id: p.categoryId,
            file_name: p.fileName,
            ...(p.mimeType ? { mime_type: p.mimeType } : {}),
            bytes: await toBytes(p.body),
          });
        } else {
          throw new CmsError('VALIDATION', 'Choose a file to upload.', { detail: 'uploadDocument needs fileUri or body' });
        }
        p.onProgress?.(1);
        return res;
      });
    },

    documentUrl(documentId: string, _opts?: DocumentUrlOptions): Promise<string> {
      return guard(async () => pathToFileUri((await engine.getDocumentFile(documentId)).path));
    },

    exportReport(req: ReportRequest): Promise<ExportedFile> {
      return guard(async () => {
        if (!opts.platform) {
          throw new CmsError('STORAGE', 'Report export is not available.', { detail: 'createLocalClient was created without `platform`' });
        }
        const f = await engine.exportReport(req, opts.platform);
        return { fileName: f.file_name, mimeType: f.mime_type, path: f.path, uri: pathToFileUri(f.path) };
      });
    },

    subscribeChanges(cb: (version: number) => void): () => void {
      return engine.onChange(cb);
    },

    auth: {
      getState: () => authState.get(),
      subscribe: (cb) => authState.subscribe(cb),
      isPaired: () => true,
      pair: async () => {
        throw new CmsError('VALIDATION', 'Pairing is only used by the web portal.');
      },
      logout: async () => {},
      checkSession: async () => 'unlocked',
    },
  };
}
