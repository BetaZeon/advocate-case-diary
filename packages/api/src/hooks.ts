'use client';
/**
 * React bindings (TanStack Query v5). Works in Next.js client components and React Native.
 * Wrap your app in <QueryClientProvider> and <CmsClientProvider client={cmsClient}>.
 */
import { createContext, createElement, useContext, useEffect, useState, type ReactNode } from 'react';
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
  CaseAction,
  CaseActivity,
  CaseListItem,
  Company,
  CompanyInput,
  CompanyStatus,
  CreateCaseResult,
  DashboardData,
  DocumentCategory,
  Profile,
  ReportData,
  ReportRequest,
} from '@cms/shared';
import type { Session, User } from '@supabase/supabase-js';
import type { CmsClient } from './client';
import { toCmsError, type CmsError } from './errors';
import type { Paged } from './internal';
import { queryKeys } from './queryKeys';
import * as auth from './auth';
import * as cases from './cases';
import * as companies from './companies';
import * as documents from './documents';
import { getDashboard } from './dashboard';
import * as notifications from './notifications';
import * as settings from './settings';
import * as reports from './reports';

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

// ---------------------------------------------------------------- auth

export interface SessionState {
  session: Session | null;
  user: User | null;
  isLoading: boolean;
}

/** Reactive auth session (subscribes to onAuthStateChange). */
export function useSession(): SessionState {
  const client = useCmsClient();
  const [state, setState] = useState<SessionState>({ session: null, user: null, isLoading: true });
  useEffect(() => {
    let active = true;
    void client.auth.getSession().then(({ data }) => {
      if (active) setState({ session: data.session, user: data.session?.user ?? null, isLoading: false });
    });
    const { data } = client.auth.onAuthStateChange((_event, session) => {
      if (active) setState({ session, user: session?.user ?? null, isLoading: false });
    });
    return () => {
      active = false;
      data.subscription.unsubscribe();
    };
  }, [client]);
  return state;
}

export function useProfile(options?: CmsQueryOptions<Profile | null>) {
  return useCmsQuery(queryKeys.auth.profile(), auth.getProfile, options);
}

export function useSignIn(options?: CmsMutationOptions<Session, { identifier: string; password: string }>) {
  return useCmsMutation(
    (c, v: { identifier: string; password: string }) => auth.signIn(c, v.identifier, v.password),
    (qc) => qc.invalidateQueries({ queryKey: queryKeys.all }),
    options,
  );
}

/** Signs out and clears the whole query cache (no data from the previous session lingers). */
export function useSignOut(options?: CmsMutationOptions<void, void>) {
  return useCmsMutation(
    (c) => auth.signOut(c),
    (qc) => {
      qc.clear();
    },
    options,
  );
}

export function useSendPasswordReset(options?: CmsMutationOptions<void, { email: string; redirectTo?: string }>) {
  return useCmsMutation((c, v: { email: string; redirectTo?: string }) => auth.sendPasswordReset(c, v.email, v.redirectTo), null, options);
}

/** Reset-link (recovery) flow only. Signed-in users: `useChangePassword`. */
export function useUpdatePassword(options?: CmsMutationOptions<void, string>) {
  return useCmsMutation((c, pw: string) => auth.updatePassword(c, pw), null, options);
}

export interface ChangePasswordVars {
  currentPassword: string;
  newPassword: string;
}

/** Re-verifies the current password, then sets the new one. */
export function useChangePassword(options?: CmsMutationOptions<void, ChangePasswordVars>) {
  return useCmsMutation((c, v: ChangePasswordVars) => auth.changePassword(c, v.currentPassword, v.newPassword), null, options);
}

/** rpc set_profile_phone; refreshes the cached profile. Pass null/'' to clear the number. */
export function useSetProfilePhone(options?: CmsMutationOptions<string | null, string | null>) {
  return useCmsMutation(
    (c, phone: string | null) => auth.setProfilePhone(c, phone),
    (qc) => qc.invalidateQueries({ queryKey: queryKeys.auth.profile() }),
    options,
  );
}

// ---------------------------------------------------------------- dashboard

export function useDashboard(options?: CmsQueryOptions<DashboardData>) {
  return useCmsQuery(queryKeys.dashboard(), getDashboard, options);
}

// ---------------------------------------------------------------- cases

export function useQueue(queue: cases.QueueName, params: cases.CaseListParams = {}, options?: CmsQueryOptions<Paged<CaseListItem>>) {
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

/** Signed URL as a query (cached slightly shorter than its expiry). */
export function useSignedUrl(storagePath: string | null | undefined, expiresIn = 300, options?: CmsQueryOptions<string>) {
  return useCmsQuery(['cms', 'documents', 'signedUrl', storagePath ?? '', expiresIn], (c) => documents.getSignedUrl(c, storagePath as string, expiresIn), {
    staleTime: Math.max(0, (expiresIn - 30) * 1000),
    gcTime: Math.max(0, (expiresIn - 30) * 1000),
    ...options,
    enabled: !!storagePath && (options?.enabled ?? true),
  });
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

/**
 * Subscribes to realtime notification inserts for `userId` and refreshes notification + dashboard
 * queries. Optional `onNotification` (e.g. show a toast / local push).
 */
export function useRealtimeNotifications(userId: string | null | undefined, onNotification?: (n: AppNotification) => void): void {
  const client = useCmsClient();
  const qc = useQueryClient();
  useEffect(() => {
    if (!userId) return;
    return notifications.subscribeNotifications(client, userId, (n) => {
      void invalidateNotifications(qc);
      onNotification?.(n);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client, qc, userId]);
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

// ---------------------------------------------------------------- reports

export function useReportData(params: reports.ReportParams | null | undefined, options?: CmsQueryOptions<ReportData>) {
  return useCmsQuery(
    queryKeys.reports.data(params ?? { report: 'total_cases' }),
    (c) => reports.getReportData(c, params as reports.ReportParams),
    { ...options, enabled: !!params && (options?.enabled ?? true) },
  );
}

export function useExportReport(options?: CmsMutationOptions<reports.ExportedFile, ReportRequest>) {
  return useCmsMutation((c, req: ReportRequest) => reports.exportReport(c, req), null, options);
}

