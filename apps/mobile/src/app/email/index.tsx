import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import type { JawabdawaPendingCompany } from '@cms/shared';
import { Screen } from '@/components/Screen';
import { Chip, EmptyState, ErrorState, ListGroup, ListRow, LoadingView, SectionTitle } from '@/components/ui';
import { useJawabdawaPendingByCompany } from '@/features/email/api';
import { lastReminderLine, pendingSummary } from '@/features/email/recipients';
import { errorMessage } from '@/lib/errors';
import { colors, font, lineHeight, radius, spacing, touch } from '@/theme';

function CompanyRow({ c }: { c: JawabdawaPendingCompany }) {
  const summary = pendingSummary(c);
  const last = lastReminderLine(c.last_reminder_at);
  const noContacts = c.contact_count === 0;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${c.company_name}. ${summary}. ${last}.${noContacts ? ' No email address saved.' : ''} Write reminder`}
      onPress={() => router.push({ pathname: '/email/compose', params: { company_id: c.company_id } })}
      android_ripple={{ color: 'rgba(15,23,42,0.06)' }}
      style={({ pressed }) => [styles.row, pressed && { backgroundColor: colors.neutralBg }]}
    >
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={styles.name}>{c.company_name}</Text>
        <Text style={styles.summary}>{summary}</Text>
        <Text style={styles.meta}>{last}</Text>
        {noContacts ? <Chip label="No email address saved yet" tone="warning" icon="warning-outline" style={{ marginTop: spacing.xs }} /> : null}
      </View>
      <View style={styles.go}>
        <Ionicons name="mail-outline" size={22} color={colors.primary} />
        <Text style={styles.goText}>Write</Text>
      </View>
    </Pressable>
  );
}

export default function EmailRemindersScreen() {
  const q = useJawabdawaPendingByCompany();

  if (q.isPending) return <LoadingView label="Loading companies…" />;
  if (q.isError) return <ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} />;

  return (
    <Screen>
      <ScrollView
        contentContainerStyle={styles.scroll}
        refreshControl={<RefreshControl refreshing={q.isRefetching} onRefresh={() => void q.refetch()} colors={[colors.primary]} />}
      >
        <Text style={styles.title} accessibilityRole="header">
          Signed WS reminders
        </Text>
        <Text style={styles.lead}>Remind each insurance company to sign and send back the written statements (WS) you sent them.</Text>

        {q.data.length === 0 ? (
          <View style={styles.emptyCard}>
            <EmptyState icon="checkmark-done-outline" title="Nothing to remind" message="No company has a Jawabdawa waiting for the signed copy." />
          </View>
        ) : (
          <View style={{ gap: spacing.md, marginTop: spacing.lg }}>
            {q.data.map((c) => (
              <CompanyRow key={c.company_id} c={c} />
            ))}
          </View>
        )}

        <SectionTitle title="Addresses and wording" />
        <ListGroup>
          <ListRow icon="people-outline" label="My contacts" description="Your own regular addresses, offered for every company." onPress={() => router.push('/email/contacts')} />
          <ListRow icon="document-text-outline" label="Email templates" description="The subject and message used for reminders." onPress={() => router.push('/email/templates')} last />
        </ListGroup>
        <Text style={styles.foot}>Company addresses are kept on each company’s page (More → Companies).</Text>
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  scroll: { padding: spacing.lg, paddingBottom: spacing.xxxl },
  title: { fontSize: font.headline, lineHeight: lineHeight.headline, fontWeight: '700', color: colors.text },
  lead: { fontSize: font.body, lineHeight: lineHeight.body, color: colors.textSecondary, marginTop: spacing.xs },
  row: {
    minHeight: touch.row,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    padding: spacing.lg,
    backgroundColor: colors.surface,
    borderRadius: radius.card,
    borderWidth: 1,
    borderColor: colors.border,
  },
  name: { fontSize: font.bodyLarge, lineHeight: lineHeight.bodyLarge, fontWeight: '600', color: colors.text },
  summary: { fontSize: font.body, color: colors.textSecondary, fontVariant: ['tabular-nums'] },
  meta: { fontSize: font.caption, color: colors.textMuted, fontVariant: ['tabular-nums'] },
  go: { alignItems: 'center', gap: 2, minWidth: 56 },
  goText: { fontSize: font.caption, fontWeight: '600', color: colors.primary },
  emptyCard: { marginTop: spacing.lg, backgroundColor: colors.surface, borderRadius: radius.card, borderWidth: 1, borderColor: colors.border },
  foot: { fontSize: font.caption, lineHeight: lineHeight.caption, color: colors.textMuted, marginTop: spacing.md },
});
