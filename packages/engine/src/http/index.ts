/** `@cms/engine/http`: the phone's /api router, pairing/auth and report file rendering. */
export { createHttpHandler, ERROR_STATUS, type HttpHandler, type HttpHandlerOptions } from './handler';
export type { HttpRequest, HttpResponse } from './types';
export { isAllowedHost, contentDisposition, summarizeUserAgent, utf8Length, INLINE_SAFE_MIME } from './util';
export {
  createPairingStore,
  ensurePairingSchema,
  type PairingStore,
  type PairingStoreOptions,
} from '../pairing';
export { renderReportFile, renderXlsx, renderReportHtml, reportFileName, REPORT_MIME, type ReportFormat } from '../reports';
