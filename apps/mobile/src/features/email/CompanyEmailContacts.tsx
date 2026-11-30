import { Text } from 'react-native';
import { SectionTitle } from '@/components/ui';
import { errorMessage } from '@/lib/errors';
import { colors, font } from '@/theme';
import { useEmailContacts } from './api';
import { ContactsCard } from './ContactSheets';

/** "Email contacts" section on the company page. Changes here are saved straight away. */
export function CompanyEmailContacts({ companyId, companyName }: { companyId: string; companyName: string }) {
  const q = useEmailContacts(companyId);
  return (
    <>
      <SectionTitle title="Email contacts" subtitle="Used for signed WS reminders. Changes here are saved straight away." />
      {q.isPending ? (
        <Text style={{ fontSize: font.body, color: colors.textMuted }}>Loading email contacts…</Text>
      ) : q.isError ? (
        <Text style={{ fontSize: font.body, color: colors.danger }}>{errorMessage(q.error)}</Text>
      ) : (
        <ContactsCard contacts={q.data} companyId={companyId} companyName={companyName} emptyText="No email address saved for this company yet." />
      )}
    </>
  );
}
