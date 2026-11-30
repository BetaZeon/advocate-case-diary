import type { EmailTemplatePurpose, QueueName } from '@cms/shared';
import type { CaseListParams, SearchCasesParams } from './cases';
import type { CompanyListParams } from './companies';
import type { ListDocumentsParams } from './documents';
import type { EmailContactListParams } from './email';
import type { NotificationListParams } from './notifications';
import type { ReportParams } from './reports';

/**
 * Single hierarchical TanStack Query key factory. Every key starts with 'cms', so
 * `queryClient.invalidateQueries({ queryKey: queryKeys.all })` refreshes everything.
 * Prefix keys (`.all`, `.lists()`) are for invalidation; leaf keys for useQuery.
 */
export const queryKeys = {
  all: ['cms'] as const,

  auth: {
    all: ['cms', 'auth'] as const,
    /** @deprecated kept for key stability; the phone-server edition has no Supabase session. */
    session: () => ['cms', 'auth', 'session'] as const,
    profile: () => ['cms', 'auth', 'profile'] as const,
  },

  /** Engine change_version (bumped on every committed write). */
  changes: () => ['cms', 'changes'] as const,

  dashboard: () => ['cms', 'dashboard'] as const,

  cases: {
    all: ['cms', 'cases'] as const,
    lists: () => ['cms', 'cases', 'list'] as const,
    queue: (queue: QueueName) => ['cms', 'cases', 'list', queue] as const,
    list: (queue: QueueName, params: CaseListParams = {}) => ['cms', 'cases', 'list', queue, params] as const,
    searches: () => ['cms', 'cases', 'search'] as const,
    search: (params: SearchCasesParams = {}) => ['cms', 'cases', 'search', params] as const,
    details: () => ['cms', 'cases', 'detail'] as const,
    detail: (id: string) => ['cms', 'cases', 'detail', id] as const,
    activity: (id: string) => ['cms', 'cases', 'activity', id] as const,
  },

  companies: {
    all: ['cms', 'companies'] as const,
    lists: () => ['cms', 'companies', 'list'] as const,
    list: (params: CompanyListParams = {}) => ['cms', 'companies', 'list', params] as const,
    detail: (id: string) => ['cms', 'companies', 'detail', id] as const,
    caseCount: (id: string) => ['cms', 'companies', 'caseCount', id] as const,
  },

  documents: {
    all: ['cms', 'documents'] as const,
    byCase: (caseId: string) => ['cms', 'documents', 'list', caseId] as const,
    list: (caseId: string, params: ListDocumentsParams = {}) => ['cms', 'documents', 'list', caseId, params] as const,
    categories: () => ['cms', 'documents', 'categories'] as const,
    /** View/download URL of a document (http: short-lived ticket). Excluded from live-update invalidation. */
    url: (documentId: string, download = false) => ['cms', 'documents', 'url', documentId, download] as const,
  },

  notifications: {
    all: ['cms', 'notifications'] as const,
    lists: () => ['cms', 'notifications', 'list'] as const,
    list: (params: NotificationListParams = {}) => ['cms', 'notifications', 'list', params] as const,
    unreadCount: () => ['cms', 'notifications', 'unreadCount'] as const,
  },

  settings: () => ['cms', 'settings'] as const,

  /** Backup health the phone reported (engine get_backup_status). */
  backupStatus: () => ['cms', 'backupStatus'] as const,

  email: {
    all: ['cms', 'email'] as const,
    contacts: {
      all: ['cms', 'email', 'contacts'] as const,
      list: (params: EmailContactListParams = {}) => ['cms', 'email', 'contacts', params] as const,
    },
    templates: {
      all: ['cms', 'email', 'templates'] as const,
      list: (purpose?: EmailTemplatePurpose) => ['cms', 'email', 'templates', purpose ?? 'all'] as const,
    },
    /** Companies with Jawabdawa Pending cases (+ last reminder). */
    jawabdawaPending: () => ['cms', 'email', 'jawabdawaPending'] as const,
  },

  reports: {
    all: ['cms', 'reports'] as const,
    data: (params: ReportParams) => ['cms', 'reports', 'data', params] as const,
  },
} as const;
