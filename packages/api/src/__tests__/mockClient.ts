import type { EngineMethodName, ReportRequest, UploadResult } from '@cms/shared';
import { createAuthStateStore, type CmsClient, type ExportedFile, type TransportUploadParams } from '../client';

export interface MockCalls {
  call: { method: EngineMethodName; args: Record<string, unknown> }[];
  upload: TransportUploadParams[];
  documentUrl: { documentId: string; opts?: { download?: boolean } }[];
  exportReport: ReportRequest[];
}

export interface MockOptions {
  call?: (method: EngineMethodName, args: Record<string, unknown>) => unknown;
  upload?: (p: TransportUploadParams) => UploadResult;
  kind?: 'local' | 'http';
}

/** A CmsClient that records every transport call. `call` handlers may throw to simulate engine errors. */
export function createMockClient(o: MockOptions = {}): { client: CmsClient; calls: MockCalls } {
  const calls: MockCalls = { call: [], upload: [], documentUrl: [], exportReport: [] };
  const state = createAuthStateStore('unlocked');
  const client: CmsClient = {
    kind: o.kind ?? 'local',
    async call(method, args) {
      calls.call.push({ method, args: args as Record<string, unknown> });
      return (o.call ? await o.call(method, args as Record<string, unknown>) : null) as never;
    },
    async uploadDocument(p) {
      calls.upload.push(p);
      return (
        o.upload?.(p) ?? { document_id: 'doc-1', storage_path: `${p.caseId}/u-${p.fileName}`, mime_type: p.mimeType ?? 'application/pdf', size_bytes: 5 }
      );
    },
    async documentUrl(documentId, opts) {
      calls.documentUrl.push({ documentId, opts });
      return `file:///docs/${documentId}`;
    },
    async exportReport(req): Promise<ExportedFile> {
      calls.exportReport.push(req);
      return { fileName: `${req.report}.${req.format}`, mimeType: 'application/pdf', path: '/tmp/r.pdf', uri: 'file:///tmp/r.pdf' };
    },
    subscribeChanges: () => () => {},
    auth: {
      getState: state.get,
      subscribe: state.subscribe,
      isPaired: () => true,
      pair: async () => ({ idleTimeoutMinutes: 30 }),
      logout: async () => {},
      checkSession: async () => 'unlocked',
    },
  };
  return { client, calls };
}

/** Engine-shaped error (same shape as @cms/engine EngineError, without importing it). */
export function engineError(code: string, message: string, detail?: string): Error {
  const e = new Error(message) as Error & { code: string; detail?: string };
  e.name = 'EngineError';
  e.code = code;
  if (detail) e.detail = detail;
  return e;
}
