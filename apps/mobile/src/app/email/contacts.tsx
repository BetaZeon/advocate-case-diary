import { ScrollView, StyleSheet, Text } from 'react-native';
import { Screen } from '@/components/Screen';
import { ErrorState, LoadingView } from '@/components/ui';
import { useEmailContacts } from '@/features/email/api';
import { ContactsCard } from '@/features/email/ContactSheets';
import { errorMessage } from '@/lib/errors';
import { colors, font, lineHeight, spacing } from '@/theme';

/** "My contacts": the advocate's own regular addresses (company_id null), offered for every company. */
export default function MyContactsScreen() {
  const q = useEmailContacts(null);
  if (q.isPending) return <LoadingView label="Loading contacts…" />;
  if (q.isError) return <ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} />;
  return (
    <Screen>
      <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
        <Text style={styles.title} accessibilityRole="header">
          My contacts
        </Text>
        <Text style={styles.lead}>Addresses you use for every company, like your office or a colleague. Each company’s own addresses are on that company’s page.</Text>
        <ContactsCard contacts={q.data} companyId={null} emptyText="No addresses saved yet." />
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  scroll: { padding: spacing.lg, paddingBottom: spacing.xxxl, gap: spacing.lg },
  title: { fontSize: font.headline, lineHeight: lineHeight.headline, fontWeight: '700', color: colors.text },
  lead: { fontSize: font.body, lineHeight: lineHeight.body, color: colors.textSecondary, marginTop: -spacing.sm },
});
