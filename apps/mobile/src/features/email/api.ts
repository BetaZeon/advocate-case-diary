/**
 * Data access for the email-reminder screens: thin wrappers over the @cms/api email hooks, so the screens share one
 * import point and a few call shapes stay short (company id instead of a params object, default purpose).
 */
import { useEmailContacts as useEmailContactsApi, useEmailTemplates as useEmailTemplatesApi } from '@cms/api';
import type { EmailTemplatePurpose } from '@cms/shared';

/** companyId: that company's contacts only; null: only "My contacts" (global). */
export function useEmailContacts(companyId: string | null) {
  return useEmailContactsApi({ companyId });
}

export function useEmailTemplates(purpose: EmailTemplatePurpose = 'jawabdawa_pending') {
  return useEmailTemplatesApi(purpose);
}

export {
  buildMailtoUrl,
  gmailSearchUrl,
  useCreateEmailContact,
  useCreateEmailTemplate,
  useDeleteEmailContact,
  useDeleteEmailTemplate,
  useJawabdawaPendingByCompany,
  useLogEmailPrepared,
  usePrepareJawabdawaReminder,
  useUpdateEmailContact,
  useUpdateEmailTemplate,
} from '@cms/api';
