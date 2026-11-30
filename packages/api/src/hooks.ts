'use client';
/**
 * React bindings (TanStack Query v5). Works in Next.js client components and React Native.
 * Wrap your app in <QueryClientProvider> and <CmsClientProvider client={cmsClient}>.
 */
import { createContext, createElement, useCallback, useContext, useEffect, useRef, useSyncExternalStore, type ReactNode } from 'react';
import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
  type QueryClient,
  type UseMutationOptions,
  type UseMutationResult,
  type UseQueryOptions,
  type UseQueryResult,
} from '@tanstack/react-query';
import type {
  AppNotification,
  AppSettings,
  BackupStatusInfo,
  BackupStatusInput,
  CaseAction,
  CaseActivity,
  CaseListItem,
  Company,
  CompanyInput,
  CompanyStatus,
  CreateCaseResult,
  DashboardData,
  DocumentCategory,
  EmailContact,
  EmailContactInput,
  EmailDraft,
  EmailTemplate,
  EmailTemplateInput,
  EmailTemplatePurpose,
  JawabdawaPendingCompany,
  Paged,
  Profile,
  QueueName,
  ReportData,
  ReportRequest,
} from '@cms/shared';
import type { AuthState, CmsClient, DocumentUrlOptions, ExportedFile, PairResult } from './client';
import { toCmsError, type CmsError } from './errors';
import { queryKeys } from './queryKeys';
import * as auth from './profile';
import * as cases from './cases';
import * as companies from './companies';
import * as documents from './documents';
import { getDashboard } from './dashboard';
import * as notifications from './notifications';
import * as settings from './settings';
import * as backup from './backup';
import * as reports from './reports';
import * as email from './email';

// ---------------------------------------------------------------- context

const CmsClientContext = createContext<CmsClient | null>(null);

export function CmsClientProvider({ client, children }: { client: CmsClient; children?: ReactNode }) {
  return createElement(CmsClientContext.Provider, { value: client }, children);
}

export function useCmsClient(): CmsClient {
  const c = useContext(CmsClientContext);
  if (!c) throw new Error('useCmsClient must be used inside <CmsClientProvider>');
  return c;
}

// ---------------------------------------------------------------- invalidation

/** Everything that can change when a case's state, data or documents change (BRD §10.2 live dashboard). */
export async function invalidateCaseRelated(qc: QueryClient, caseId?: string | null): Promise<void> {
  const keys: (readonly unknown[])[] = [
    queryKeys.cases.lists(),
    queryKeys.cases.searches(),
    queryKeys.dashboard(),
    queryKeys.notifications.all,
    queryKeys.reports.all,
    queryKeys.email.jawabdawaPending(),
  ];
  if (caseId) keys.push(queryKeys.cases.detail(caseId), queryKeys.cases.activity(caseId));
  await Promise.all(keys.map((queryKey) => qc.invalidateQueries({ queryKey })));
}

export async function invalidateDocumentRelated(qc: QueryClient, caseId: string): Promise<void> {
  await Promise.all([qc.invalidateQueries({ queryKey: queryKeys.documents.byCase(caseId) }), invalidateCaseRelated(qc, caseId)]);
}

async function invalidateCompanyRelated(qc: QueryClient): Promise<void> {
  await Promise.all([
    qc.invalidateQueries({ queryKey: queryKeys.companies.all }),
    qc.invalidateQueries({ queryKey: queryKeys.cases.all }), // company names are embedded in lists/details
    qc.invalidateQueries({ queryKey: queryKeys.dashboard() }),
    qc.invalidateQueries({ queryKey: queryKeys.reports.all }),
    qc.invalidateQueries({ queryKey: queryKeys.email.all }), // contacts cascade with the company; pending list shows names
  ]);
}

/** After an email contact or template change: contacts/templates lists and the pending list (contact counts). */
export async function invalidateEmailRelated(qc: QueryClient, what: 'contacts' | 'templates'): Promise<void> {
  await Promise.all([
    qc.invalidateQueries({ queryKey: what === 'contacts' ? queryKeys.email.contacts.all : queryKeys.email.templates.all }),
    qc.invalidateQueries({ queryKey: queryKeys.email.jawabdawaPending() }),
  ]);
}

/** After log_email_prepared: the pending list (last reminder), each case's history, and the dashboard. */
export async function invalidateEmailLogged(qc: QueryClient, caseIds: readonly string[]): Promise<void> {
  await Promise.all([
    qc.invalidateQueries({ queryKey: queryKeys.email.jawabdawaPending() }),
    qc.invalidateQueries({ queryKey: queryKeys.dashboard() }),
    ...caseIds.map((id) => qc.invalidateQueries({ queryKey: queryKeys.cases.activity(id) })),
  ]);
}

// ---------------------------------------------------------------- helpers

export type CmsQueryOptions<T> = Omit<UseQueryOptions<T, CmsError, T>, 'queryKey' | 'queryFn'>;
export type CmsMutationOptions<TData, TVars> = Omit<UseMutationOptions<TData, CmsError, TVars>, 'mutationFn'>;

function useCmsQuery<T>(
  queryKey: readonly unknown[],
  fn: (client: CmsClient) => Promise<T>,
  options?: CmsQueryOptions<T>,
): UseQueryResult<T, CmsError> {
  const client = useCmsClient();
  return useQuery<T, CmsError, T>({
    ...options,
    queryKey,
    queryFn: async () => {
      try {
        return await fn(client);
      } catch (e) {
        throw toCmsError(e);
      }
    },
  });
}

function useCmsMutation<TData, TVars>(
  fn: (client: CmsClient, vars: TVars) => Promise<TData>,
  invalidate: ((qc: QueryClient, data: TData, vars: TVars) => Promise<unknown> | void) | null,
  options?: CmsMutationOptions<TData, TVars>,
): UseMutationResult<TData, CmsError, TVars> {
  const client = useCmsClient();
  const qc = useQueryClient();
  return useMutation<TData, CmsError, TVars>({
    ...options,
    mutationFn: async (vars) => {
      try {
        return await fn(client, vars);
      } catch (e) {
        throw toCmsError(e);
      }
    },
    onSuccess: async (...args) => {
      if (invalidate) await invalidate(qc, args[0], args[1]);
      await options?.onSuccess?.(...args);
    },
  });
}

// ---------------------------------------------------------------- auth / pairing / profile

/** Reactive auth state: local 'unlocked'; http 'unknown' | 'unpaired' | 'paired' | 'locked' (401 → 'unpaired'; 401 with
 *  detail 'LOCKED' → 'locked': a remembered laptop waiting for the app PIN, see useUnlock). */
export function useAuthState(): AuthState {
  const client = useCmsClient();
  const subscribe = useCallback((cb: () => void) => client.auth.subscribe(() => cb()), [client]);
  const get = useCallback(() => client.auth.getState(), [client]);
  return useSyncExternalStore(subscribe, get, get);
}

export interface PairVars {
  code: string;
  deviceName?: string;
  /** "Remember this laptop for 30 days" (token in localStorage; locks instead of expiring). */
  remember?: boolean;
}

/** http: pair with the code shown on the phone. Clears the query cache so nothing from a previous pairing lingers. */
export function usePair(options?: CmsMutationOptions<PairResult, PairVars>) {
  return useCmsMutation(
    (c, v: PairVars) => auth.pair(c, v.code, { deviceName: v.deviceName, remember: v.remember }),
    (qc) => {
      qc.clear();
    },
    options,
  );
}

/** http: unpair this browser (revokes the token) and clear the whole query cache. */
export function useLogout(options?: CmsMutationOptions<void, void>) {
  return useCmsMutation(
    (c) => auth.logout(c),
    (qc) => {
      qc.clear();
    },
    options,
  );
}

/** http: unlock a remembered laptop with the phone's app PIN; on success every query is refetched (they may have
 *  failed with AUTH/LOCKED while locked). */
export function useUnlock(options?: CmsMutationOptions<void, { pin: string }>) {
  return useCmsMutation(
    (c, v: { pin: string }) => auth.unlock(c, v.pin),
    (qc) => qc.invalidateQueries(),
    options,
  );
}

/** Alias of useLogout. */
export const useUnpair = useLogout;

export function useProfile(options?: CmsQueryOptions<Profile>) {
  return useCmsQuery(queryKeys.auth.profile(), auth.getProfile, options);
}

export function useUpdateProfile(options?: CmsMutationOptions<Profile, auth.ProfileUpdateInput>) {
  return useCmsMutation(
    (c, patch: auth.ProfileUpdateInput) => auth.updateProfile(c, patch),
    (qc, data) => {
      qc.setQueryData(queryKeys.auth.profile(), data);
    },
    options,
  );
}

export function useChangeVersion(options?: CmsQueryOptions<number>) {
  return useCmsQuery(queryKeys.changes(), auth.getChangeVersion, options);
}

// ---------------------------------------------------------------- dashboard

export function useDashboard(options?: CmsQueryOptions<DashboardData>) {
  return useCmsQuery(queryKeys.dashboard(), getDashboard, options);
}

// ---------------------------------------------------------------- cases

export function useQueue(queue: QueueName, params: cases.CaseListParams = {}, options?: CmsQueryOptions<Paged<CaseListItem>>) {
  return useCmsQuery(queryKeys.cases.list(queue, params), (c) => cases.listQueue(c, queue, params), {
    placeholderData: keepPreviousData,
    ...options,
  });
}

export function useSearchCases(params: cases.SearchCasesParams, options?: CmsQueryOptions<Paged<CaseListItem>>) {
  return useCmsQuery(queryKeys.cases.search(params), (c) => cases.searchCases(c, params), {
    placeholderData: keepPreviousData,
    ...options,
  });
}

export function useCase(id: string | null | undefined, options?: CmsQueryOptions<cases.CaseDetail>) {
  return useCmsQuery(queryKeys.cases.detail(id ?? ''), (c) => cases.getCase(c, id as string), {
    ...options,
    enabled: !!id && (options?.enabled ?? true),
  });
}

export function useCaseActivity(id: string | null | undefined, options?: CmsQueryOptions<CaseActivity[]>) {
  return useCmsQuery(queryKeys.cases.activity(id ?? ''), (c) => cases.getActivity(c, id as string), {
    ...options,
    enabled: !!id && (options?.enabled ?? true),
  });
}

export function useCreateCase(options?: CmsMutationOptions<CreateCaseResult, cases.CreateCaseInput>) {
  return useCmsMutation(
    (c, input: cases.CreateCaseInput) => cases.createCase(c, input),
    async (qc, res) => {
      if (res.status !== 'created') return;
      await Promise.all([invalidateCaseRelated(qc), qc.invalidateQueries({ queryKey: queryKeys.companies.all })]);
    },
    options,
  );
}

export interface UpdateCaseVars {
  caseId: string;
  patch: cases.CaseUpdateInput;
  /** Resubmit after the advocate confirmed a DUPLICATE warning. */
  allowDuplicate?: boolean;
}

export function useUpdateCase(options?: CmsMutationOptions<void, UpdateCaseVars>) {
  return useCmsMutation(
    (c, v: UpdateCaseVars) => cases.updateCase(c, v.caseId, v.patch, { allowDuplicate: v.allowDuplicate }),
    async (qc, _d, v) => {
      await Promise.all([invalidateCaseRelated(qc, v.caseId), qc.invalidateQueries({ queryKey: queryKeys.companies.all })]);
    },
    options,
  );
}

export type CaseActionVars = {
  [A in CaseAction]: { caseId: string; action: A; input?: cases.CaseActionInputMap[A] };
}[CaseAction];

export function useCaseAction(options?: CmsMutationOptions<void, CaseActionVars>) {
  return useCmsMutation(
    (c, v: CaseActionVars) => cases.performAction(c, v.caseId, v.action, v.input as never),
    (qc, _d, v) => invalidateCaseRelated(qc, v.caseId),
    options,
  );
}

// ---------------------------------------------------------------- companies

export function useCompanies(params: companies.CompanyListParams = {}, options?: CmsQueryOptions<Company[]>) {
  return useCmsQuery(queryKeys.companies.list(params), (c) => companies.listCompanies(c, params), options);
}

export function useCompany(id: string | null | undefined, options?: CmsQueryOptions<Company>) {
  return useCmsQuery(queryKeys.companies.detail(id ?? ''), (c) => companies.getCompany(c, id as string), {
    ...options,
    enabled: !!id && (options?.enabled ?? true),
  });
}

export function useCompanyCaseCount(id: string | null | undefined, options?: CmsQueryOptions<number>) {
  return useCmsQuery(queryKeys.companies.caseCount(id ?? ''), (c) => companies.companyCaseCount(c, id as string), {
    ...options,
    enabled: !!id && (options?.enabled ?? true),
  });
}

export function useCreateCompany(options?: CmsMutationOptions<Company, CompanyInput>) {
  return useCmsMutation((c, input: CompanyInput) => companies.createCompany(c, input), invalidateCompanyRelated, options);
}

export function useUpdateCompany(options?: CmsMutationOptions<Company, { id: string; patch: Partial<CompanyInput> }>) {
  return useCmsMutation(
    (c, v: { id: string; patch: Partial<CompanyInput> }) => companies.updateCompany(c, v.id, v.patch),
    invalidateCompanyRelated,
    options,
  );
}

export function useSetCompanyStatus(options?: CmsMutationOptions<Company, { id: string; status: CompanyStatus }>) {
  return useCmsMutation(
    (c, v: { id: string; status: CompanyStatus }) => companies.setCompanyStatus(c, v.id, v.status),
    invalidateCompanyRelated,
    options,
  );
}

export function useDeleteCompany(options?: CmsMutationOptions<void, string>) {
  return useCmsMutation((c, id: string) => companies.deleteCompany(c, id), invalidateCompanyRelated, options);
}

// ---------------------------------------------------------------- documents

export function useDocuments(
  caseId: string | null | undefined,
  params: documents.ListDocumentsParams = {},
  options?: CmsQueryOptions<documents.CaseDocumentWithCategory[]>,
) {
  return useCmsQuery(queryKeys.documents.list(caseId ?? '', params), (c) => documents.listDocuments(c, caseId as string, params), {
    ...options,
    enabled: !!caseId && (options?.enabled ?? true),
  });
}

export function useCategories(options?: CmsQueryOptions<DocumentCategory[]>) {
  return useCmsQuery(queryKeys.documents.categories(), documents.listCategories, { staleTime: 5 * 60_000, ...options });
}

export function useCreateCategory(options?: CmsMutationOptions<DocumentCategory, string>) {
  return useCmsMutation(
    (c, name: string) => documents.createCategory(c, name),
    (qc) => qc.invalidateQueries({ queryKey: queryKeys.documents.categories() }),
    options,
  );
}

export function useUploadDocument(options?: CmsMutationOptions<documents.UploadDocumentResult, documents.UploadDocumentParams>) {
  return useCmsMutation(
    (c, p: documents.UploadDocumentParams) => documents.uploadDocument(c, p),
    (qc, _d, p) => invalidateDocumentRelated(qc, p.caseId),
    options,
  );
}

export interface DocumentVars {
  documentId: string;
  /** Needed to invalidate the right case's caches. */
  caseId: string;
}

export function useUpdateDocument(options?: CmsMutationOptions<void, DocumentVars & documents.UpdateDocumentParams>) {
  return useCmsMutation(
    (c, v: DocumentVars & documents.UpdateDocumentParams) =>
      documents.updateDocument(c, v.documentId, { fileName: v.fileName, categoryId: v.categoryId }),
    (qc, _d, v) => invalidateDocumentRelated(qc, v.caseId),
    options,
  );
}

export function useDeleteDocument(options?: CmsMutationOptions<void, DocumentVars>) {
  return useCmsMutation(
    (c, v: DocumentVars) => documents.softDeleteDocument(c, v.documentId),
    (qc, _d, v) => invalidateDocumentRelated(qc, v.caseId),
    options,
  );
}

export function useRestoreDocument(options?: CmsMutationOptions<void, DocumentVars>) {
  return useCmsMutation(
    (c, v: DocumentVars) => documents.restoreDocument(c, v.documentId),
    (qc, _d, v) => invalidateDocumentRelated(qc, v.caseId),
    options,
  );
}

/**
 * View/download URL as a query. http: a one-time ticket URL (valid 5 min, cached 4 min); local: a file:// URI.
 * Not invalidated by useLiveUpdates, so an open preview does not reload on unrelated changes.
 */
export function useDocumentUrl(documentId: string | null | undefined, opts: DocumentUrlOptions = {}, options?: CmsQueryOptions<string>) {
  const ttl = 240_000;
  return useCmsQuery(queryKeys.documents.url(documentId ?? '', !!opts.download), (c) => documents.getDocumentUrl(c, documentId as string, opts), {
    staleTime: ttl,
    gcTime: ttl,
    ...options,
    enabled: !!documentId && (options?.enabled ?? true),
  });
}

/** @deprecated Use useDocumentUrl(documentId). Now takes a document id; `expiresIn` is ignored. */
export function useSignedUrl(documentId: string | null | undefined, _expiresIn?: number, options?: CmsQueryOptions<string>) {
  return useDocumentUrl(documentId, {}, options);
}

// ---------------------------------------------------------------- notifications

export function useNotifications(params: notifications.NotificationListParams = {}, options?: CmsQueryOptions<Paged<AppNotification>>) {
  return useCmsQuery(queryKeys.notifications.list(params), (c) => notifications.listNotifications(c, params), {
    placeholderData: keepPreviousData,
    ...options,
  });
}

export function useUnreadCount(options?: CmsQueryOptions<number>) {
  return useCmsQuery(queryKeys.notifications.unreadCount(), notifications.unreadNotificationCount, options);
}

async function invalidateNotifications(qc: QueryClient): Promise<void> {
  await Promise.all([
    qc.invalidateQueries({ queryKey: queryKeys.notifications.all }),
    qc.invalidateQueries({ queryKey: queryKeys.dashboard() }),
  ]);
}

export function useMarkRead(options?: CmsMutationOptions<void, string>) {
  return useCmsMutation((c, id: string) => notifications.markNotificationRead(c, id), invalidateNotifications, options);
}

export function useMarkAllRead(options?: CmsMutationOptions<number, void>) {
  return useCmsMutation((c) => notifications.markAllNotificationsRead(c), invalidateNotifications, options);
}

const isDocumentUrlKey = (key: readonly unknown[]) => key[0] === 'cms' && key[1] === 'documents' && key[2] === 'url';

/**
 * Live refresh for both transports: subscribes to `client.subscribeChanges` (phone: engine.onChange; web: long-poll
 * /api/changes) and invalidates every `queryKeys.all` query (except document URLs), debounced by `debounceMs`
 * (default 300). `onChange(version)` is called for each change (e.g. to show a toast). Mount once near the root.
 */
export function useLiveUpdates(onChange?: (version: number) => void, opts: { debounceMs?: number; enabled?: boolean } = {}): void {
  const client = useCmsClient();
  const qc = useQueryClient();
  const cbRef = useRef(onChange);
  cbRef.current = onChange;
  const debounceMs = opts.debounceMs ?? 300;
  const enabled = opts.enabled ?? true;
  useEffect(() => {
    if (!enabled) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const unsubscribe = client.subscribeChanges((version) => {
      qc.setQueryData(queryKeys.changes(), version);
      try {
        cbRef.current?.(version);
      } catch {
        /* ignore subscriber errors */
      }
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        timer = null;
        void qc.invalidateQueries({
          queryKey: queryKeys.all,
          predicate: (q) => !isDocumentUrlKey(q.queryKey) && !(q.queryKey[1] === 'changes'),
        });
      }, debounceMs);
    });
    return () => {
      if (timer) clearTimeout(timer);
      unsubscribe();
    };
  }, [client, qc, debounceMs, enabled]);
}

// ---------------------------------------------------------------- settings

export function useSettings(options?: CmsQueryOptions<AppSettings>) {
  return useCmsQuery(queryKeys.settings(), settings.getSettings, options);
}

export function useUpdateSettings(options?: CmsMutationOptions<AppSettings, settings.SettingsInput>) {
  return useCmsMutation(
    (c, input: settings.SettingsInput) => settings.updateSettings(c, input),
    async (qc, data) => {
      qc.setQueryData(queryKeys.settings(), data);
      // thresholds change is_overdue / days-based figures everywhere
      await invalidateCaseRelated(qc);
    },
    options,
  );
}

// ---------------------------------------------------------------- backup health

/** The phone's last reported backup status (refreshed by useLiveUpdates when it changes, and every 5 minutes). */
export function useBackupStatus(options?: CmsQueryOptions<BackupStatusInfo>) {
  return useCmsQuery(queryKeys.backupStatus(), backup.getBackupStatus, { refetchInterval: 5 * 60_000, ...options });
}

/** Phone only: report backup health to the engine (local transport). */
export function useSetBackupStatus(options?: CmsMutationOptions<BackupStatusInfo, BackupStatusInput>) {
  return useCmsMutation(
    (c, input: BackupStatusInput) => backup.setBackupStatus(c, input),
    (qc, data) => {
      qc.setQueryData(queryKeys.backupStatus(), data);
    },
    options,
  );
}

// ---------------------------------------------------------------- reports

export function useReportData(params: reports.ReportParams | null | undefined, options?: CmsQueryOptions<ReportData>) {
  return useCmsQuery(
    queryKeys.reports.data(params ?? { report: 'total_cases' }),
    (c) => reports.getReportData(c, params as reports.ReportParams),
    { ...options, enabled: !!params && (options?.enabled ?? true) },
  );
}

export function useExportReport(options?: CmsMutationOptions<ExportedFile, ReportRequest>) {
  return useCmsMutation((c, req: ReportRequest) => reports.exportReport(c, req), null, options);
}


// ---------------------------------------------------------------- email reminders

export function useEmailContacts(params: email.EmailContactListParams = {}, options?: CmsQueryOptions<EmailContact[]>) {
  return useCmsQuery(queryKeys.email.contacts.list(params), (c) => email.listEmailContacts(c, params), options);
}

export function useCreateEmailContact(options?: CmsMutationOptions<EmailContact, EmailContactInput>) {
  return useCmsMutation((c, input: EmailContactInput) => email.createEmailContact(c, input), (qc) => invalidateEmailRelated(qc, 'contacts'), options);
}

export function useUpdateEmailContact(options?: CmsMutationOptions<EmailContact, { id: string; patch: Partial<EmailContactInput> }>) {
  return useCmsMutation(
    (c, v: { id: string; patch: Partial<EmailContactInput> }) => email.updateEmailContact(c, v.id, v.patch),
    (qc) => invalidateEmailRelated(qc, 'contacts'),
    options,
  );
}

export function useDeleteEmailContact(options?: CmsMutationOptions<void, string>) {
  return useCmsMutation((c, id: string) => email.deleteEmailContact(c, id), (qc) => invalidateEmailRelated(qc, 'contacts'), options);
}

export function useEmailTemplates(purpose?: EmailTemplatePurpose, options?: CmsQueryOptions<EmailTemplate[]>) {
  return useCmsQuery(queryKeys.email.templates.list(purpose), (c) => email.listEmailTemplates(c, purpose), options);
}

export function useCreateEmailTemplate(options?: CmsMutationOptions<EmailTemplate, EmailTemplateInput>) {
  return useCmsMutation((c, input: EmailTemplateInput) => email.createEmailTemplate(c, input), (qc) => invalidateEmailRelated(qc, 'templates'), options);
}

export function useUpdateEmailTemplate(options?: CmsMutationOptions<EmailTemplate, { id: string; patch: Partial<EmailTemplateInput> }>) {
  return useCmsMutation(
    (c, v: { id: string; patch: Partial<EmailTemplateInput> }) => email.updateEmailTemplate(c, v.id, v.patch),
    (qc) => invalidateEmailRelated(qc, 'templates'),
    options,
  );
}

export function useDeleteEmailTemplate(options?: CmsMutationOptions<void, string>) {
  return useCmsMutation((c, id: string) => email.deleteEmailTemplate(c, id), (qc) => invalidateEmailRelated(qc, 'templates'), options);
}

export function useJawabdawaPendingByCompany(options?: CmsQueryOptions<JawabdawaPendingCompany[]>) {
  return useCmsQuery(queryKeys.email.jawabdawaPending(), (c) => email.listJawabdawaPendingByCompany(c), options);
}

/**
 * Prepares a reminder draft. A mutation on purpose (not a query): every call mints a fresh reference, so a background
 * refetch (window focus after Gmail, live refresh) must never swap the draft the user already opened. Writes nothing.
 */
export function usePrepareJawabdawaReminder(options?: CmsMutationOptions<EmailDraft, email.PrepareReminderParams>) {
  return useCmsMutation((c, p: email.PrepareReminderParams) => email.prepareJawabdawaReminder(c, p), null, options);
}

/** Records "Reminder email prepared" in each case's history. */
export function useLogEmailPrepared(options?: CmsMutationOptions<void, email.LogEmailPreparedParams>) {
  return useCmsMutation(
    (c, p: email.LogEmailPreparedParams) => email.logEmailPrepared(c, p),
    (qc, _d, p) => invalidateEmailLogged(qc, p.caseIds),
    options,
  );
}
