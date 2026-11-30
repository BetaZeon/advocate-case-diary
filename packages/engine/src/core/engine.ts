import { reportRequestSchema, type EngineArgs, type EngineMethodName, type EngineResult, type ReportRequest } from '@cms/shared';
import { migrate } from '../db/schema';
import { renderReportFile } from '../reports/export';
import { EngineError, type CreateEngineOptions, type Engine, type EngineMethods, type Platform } from '../types';
import * as backupStatus from './backup-status';
import { type Ctx, createCtx } from './context';
import * as cases from './cases';
import * as companies from './companies';
import { getDashboard } from './dashboard';
import * as docs from './documents';
import * as email from './email';
import { runDailyJobs } from './jobs';
import { getReport } from './report-data';
import * as st from './settings';
import * as tr from './transitions';
import { parseOrThrow } from './util';

type Impl = { [M in EngineMethodName]: (ctx: Ctx, args: EngineArgs<M>) => EngineResult<M> };

/** Every EngineContract method. The compiler checks this table is complete. */
const METHODS: Impl = {
  // cases
  create_case: cases.createCase,
  update_case: cases.updateCase,
  get_case: cases.getCase,
  get_activity: cases.getActivity,
  list_queue: cases.listQueue,
  search_cases: cases.searchCases,
  // transitions
  mark_vakalatnama_received: tr.markVakalatnamaReceived,
  mark_jawabdawa_prepared: tr.markJawabdawaPrepared,
  mark_jawabdawa_sent: tr.markJawabdawaSent,
  mark_jawabdawa_received: tr.markJawabdawaReceived,
  send_for_registration: tr.sendForRegistration,
  mark_registration_received: tr.markRegistrationReceived,
  transfer_to_allocated: tr.transferToAllocated,
  assign_to_other_advocate: tr.assignToOtherAdvocate,
  archive_case: tr.archiveCase,
  close_case: tr.closeCase,
  restore_case: tr.restoreCase,
  // documents
  update_document: docs.updateDocument,
  soft_delete_document: docs.softDeleteDocument,
  restore_document: docs.restoreDocument,
  list_categories: (ctx) => docs.listCategories(ctx),
  create_category: docs.createCategory,
  list_documents: docs.listDocuments,
  // read RPCs
  get_dashboard: (ctx) => getDashboard(ctx),
  get_report: getReport,
  // companies
  list_companies: companies.listCompanies,
  get_company: companies.getCompany,
  create_company: companies.createCompany,
  update_company: companies.updateCompany,
  delete_company: companies.deleteCompany,
  company_case_count: companies.companyCaseCount,
  // notifications
  mark_notification_read: st.markNotificationRead,
  mark_all_notifications_read: (ctx) => st.markAllNotificationsRead(ctx),
  list_notifications: st.listNotifications,
  unread_notification_count: (ctx) => st.unreadNotificationCount(ctx),
  // settings / profile
  get_settings: (ctx) => st.getSettings(ctx),
  update_settings: st.updateSettings,
  get_profile: (ctx) => st.getProfile(ctx),
  update_profile: st.updateProfile,
  // email reminders
  list_email_contacts: email.listEmailContacts,
  create_email_contact: email.createEmailContact,
  update_email_contact: email.updateEmailContact,
  delete_email_contact: email.deleteEmailContact,
  list_email_templates: email.listEmailTemplates,
  create_email_template: email.createEmailTemplate,
  update_email_template: email.updateEmailTemplate,
  delete_email_template: email.deleteEmailTemplate,
  list_jawabdawa_pending_by_company: (ctx) => email.listJawabdawaPendingByCompany(ctx),
  prepare_jawabdawa_reminder: email.prepareJawabdawaReminder,
  log_email_prepared: email.logEmailPrepared,
  // sync
  get_change_version: (ctx) => ctx.changeVersion(),
  // backup health
  set_backup_status: backupStatus.setBackupStatus,
  get_backup_status: (ctx) => backupStatus.getBackupStatus(ctx),
};

export const ENGINE_METHOD_NAMES = Object.keys(METHODS) as EngineMethodName[];

/** Internal handle used by seedDemo (clock pinning, direct SQL in one change). Not part of the public API. */
export const ENGINE_INTERNAL: unique symbol = Symbol.for('cms.engine.internal');
export interface EngineInternal {
  ctx: Ctx;
}

function wrapUnknown(e: unknown): never {
  if (e instanceof EngineError) throw e;
  if (typeof e === 'object' && e !== null && (e as { name?: string }).name === 'EngineError') throw e;
  const msg = e instanceof Error ? e.message : String(e);
  if (/FOREIGN KEY constraint failed/i.test(msg)) throw new EngineError('VALIDATION', 'This record is linked to other records and cannot be changed or removed.', msg);
  if (/UNIQUE constraint failed/i.test(msg)) throw new EngineError('DUPLICATE', 'A matching record already exists.', msg);
  if (/CHECK constraint failed|NOT NULL constraint failed/i.test(msg)) throw new EngineError('VALIDATION', 'Some of the entered details are invalid.', msg);
  throw new EngineError('UNKNOWN', 'Something went wrong. Please try again.', msg);
}

export function createEngine(opts: CreateEngineOptions): Engine {
  migrate(opts.db, { now: opts.now, uuid: opts.uuid });
  const ctx = createCtx(opts);
  let closed = false;

  const call = async <M extends EngineMethodName>(method: M, args: EngineArgs<M>): Promise<EngineResult<M>> => {
    if (closed) throw new EngineError('UNKNOWN', 'Engine is closed.');
    const impl = (METHODS as Record<string, ((c: Ctx, a: unknown) => unknown) | undefined>)[method as string];
    if (!impl || !Object.prototype.hasOwnProperty.call(METHODS, method)) throw new EngineError('NOT_FOUND', `Unknown method: ${String(method)}`);
    try {
      return impl(ctx, (args ?? {}) as unknown) as EngineResult<M>;
    } catch (e) {
      wrapUnknown(e);
    }
  };

  const methods = {} as EngineMethods;
  for (const name of ENGINE_METHOD_NAMES) {
    (methods as Record<string, unknown>)[name] = (args: unknown) => call(name, args as never);
  }

  const guard = async <T>(fn: () => Promise<T>): Promise<T> => {
    if (closed) throw new EngineError('UNKNOWN', 'Engine is closed.');
    try {
      return await fn();
    } catch (e) {
      wrapUnknown(e);
    }
  };

  const engine: Engine & { [ENGINE_INTERNAL]: EngineInternal } = {
    ...methods,
    call,
    db: opts.db,
    files: opts.files,
    addDocumentFromFile: (a) => guard(() => docs.addDocumentFromFile(ctx, a)),
    addDocumentFromBytes: (a) => guard(() => docs.addDocumentFromBytes(ctx, a)),
    getDocumentFile: (id) => guard(() => docs.getDocumentFile(ctx, id)),
    exportReport: (req: ReportRequest, platform: Platform) =>
      guard(async () => {
        const r = parseOrThrow(reportRequestSchema, req);
        const data = getReport(ctx, { p_report: r.report, p_from: r.from ?? null, p_to: r.to ?? null, p_company_id: r.company_id ?? null });
        return renderReportFile(data, r.format, platform, { report: r.report });
      }),
    runDailyJobs: (o) => guard(() => runDailyJobs(ctx, o)),
    onChange: (listener) => ctx.onChange(listener),
    snapshotDatabase(destPath: string) {
      if (closed) throw new EngineError('UNKNOWN', 'Engine is closed.');
      try {
        opts.db.run('VACUUM INTO ?', [destPath]);
      } catch (e) {
        throw new EngineError('STORAGE', 'Could not write the database snapshot.', e instanceof Error ? e.message : String(e));
      }
    },
    close() {
      if (closed) return;
      closed = true;
      opts.closeDb?.();
    },
    [ENGINE_INTERNAL]: { ctx },
  };
  return engine;
}

export function engineInternal(engine: Engine): EngineInternal {
  const i = (engine as unknown as { [ENGINE_INTERNAL]?: EngineInternal })[ENGINE_INTERNAL];
  if (!i) throw new EngineError('UNKNOWN', 'Not an engine created by createEngine().');
  return i;
}
