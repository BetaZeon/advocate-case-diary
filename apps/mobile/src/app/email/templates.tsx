import { router } from 'expo-router';
import { ScrollView, StyleSheet, Text } from 'react-native';
import { Screen } from '@/components/Screen';
import { Button, ErrorState, ListGroup, ListRow, LoadingView } from '@/components/ui';
import { useEmailTemplates } from '@/features/email/api';
import { errorMessage } from '@/lib/errors';
import { colors, font, lineHeight, spacing } from '@/theme';

export default function EmailTemplatesScreen() {
  const q = useEmailTemplates();
  if (q.isPending) return <LoadingView label="Loading templates…" />;
  if (q.isError) return <ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} />;
  return (
    <Screen>
      <ScrollView contentContainerStyle={styles.scroll}>
        <Text style={styles.title} accessibilityRole="header">
          Email templates
        </Text>
        <Text style={styles.lead}>The subject and message used for signed WS reminders. Words in {'{curly brackets}'} are filled in for each email.</Text>
        <ListGroup>
          {q.data.map((t, i) => (
            <ListRow
              key={t.id}
              icon="document-text-outline"
              label={t.name}
              description={t.subject}
              detail={t.is_default ? 'Default' : undefined}
              onPress={() => router.push({ pathname: '/email/template', params: { id: t.id } })}
              last={i === q.data.length - 1}
            />
          ))}
        </ListGroup>
        <Button title="Add template" icon="add-circle-outline" fullWidth onPress={() => router.push('/email/template')} />
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  scroll: { padding: spacing.lg, paddingBottom: spacing.xxxl, gap: spacing.lg },
  title: { fontSize: font.headline, lineHeight: lineHeight.headline, fontWeight: '700', color: colors.text },
  lead: { fontSize: font.body, lineHeight: lineHeight.body, color: colors.textSecondary, marginTop: -spacing.sm },
});
