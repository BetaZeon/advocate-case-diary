import { router, Stack, useLocalSearchParams } from 'expo-router';
import { StyleSheet, Text, View } from 'react-native';
import { showDialog } from '@/components/Dialog';
import { useCompany, useCompanyCaseCount, useDeleteCompany, useSetCompanyStatus } from '@cms/api';
import { Screen } from '@/components/Screen';
import { Button, Chip, ErrorState, LoadingView } from '@/components/ui';
import { CompanyForm } from '@/features/companies/CompanyForm';
import { CompanyEmailContacts } from '@/features/email/CompanyEmailContacts';
import { errorMessage } from '@/lib/errors';
import { colors, font, spacing } from '@/theme';

export default function CompanyScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const company = useCompany(id);
  const count = useCompanyCaseCount(id);
  const setStatus = useSetCompanyStatus();
  const del = useDeleteCompany();

  if (company.isPending) return <LoadingView />;
  if (company.isError || !company.data) return <ErrorState message={errorMessage(company.error)} onRetry={() => void company.refetch()} />;
  const c = company.data;
  const active = c.status === 'active';
  const cases = count.data ?? 0;

  const toggle = () =>
    showDialog(
      active ? `Stop using ${c.name}?` : `Start using ${c.name} again?`,
      active
        ? 'It will no longer be offered when you add a new case. Its existing cases stay as they are.'
        : 'It will be offered again when you add a new case.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: active ? 'Stop using company' : 'Start using company',
          onPress: () =>
            setStatus.mutate(
              { id: c.id, status: active ? 'inactive' : 'active' },
              { onError: (e) => showDialog('Could not change the company', errorMessage(e)) },
            ),
        },
      ],
    );

  const remove = () =>
    showDialog(`Delete ${c.name}?`, 'The company is removed for good. This cannot be undone.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete company',
        style: 'destructive',
        onPress: () => del.mutate(c.id, { onSuccess: () => router.back(), onError: (e) => showDialog('Could not delete the company', errorMessage(e)) }),
      },
    ]);

  return (
    <Screen>
      <Stack.Screen options={{ title: c.name }} />
      <View style={styles.bar}>
        <View style={styles.statusLine}>
          <Chip label={active ? 'In use' : 'Not in use'} tone={active ? 'success' : 'neutral'} icon={active ? 'checkmark-circle' : 'pause-circle-outline'} />
          <Text style={styles.meta}>{count.isPending ? 'Counting cases…' : `${cases} case${cases === 1 ? '' : 's'} from this company`}</Text>
        </View>
        <View style={styles.actions}>
          <Button
            title={active ? 'Stop using' : 'Start using again'}
            icon={active ? 'pause-circle-outline' : 'play-circle-outline'}
            compact
            variant="secondary"
            onPress={toggle}
            loading={setStatus.isPending}
            style={{ flexGrow: 1 }}
          />
          {cases === 0 && !count.isPending ? (
            <Button title="Delete" icon="trash-outline" compact variant="secondary" destructive onPress={remove} loading={del.isPending} style={{ flexGrow: 1 }} />
          ) : null}
        </View>
      </View>
      <CompanyForm company={c} extra={<CompanyEmailContacts companyId={c.id} companyName={c.name} />} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  bar: { gap: spacing.md, paddingHorizontal: spacing.lg, paddingVertical: spacing.md, backgroundColor: colors.surface, borderBottomWidth: 1, borderBottomColor: colors.border },
  statusLine: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: spacing.md },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  meta: { color: colors.textSecondary, fontSize: font.body },
});
