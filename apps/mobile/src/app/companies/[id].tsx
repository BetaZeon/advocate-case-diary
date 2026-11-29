import { router, Stack, useLocalSearchParams } from 'expo-router';
import { Alert, StyleSheet, Text, View } from 'react-native';
import { useCompany, useCompanyCaseCount, useDeleteCompany, useSetCompanyStatus } from '@cms/api';
import { Screen } from '@/components/Screen';
import { Button, Chip, ErrorState, LoadingView } from '@/components/ui';
import { CompanyForm } from '@/features/companies/CompanyForm';
import { errorMessage } from '@/lib/errors';
import { useIsOnline } from '@/providers/NetworkProvider';
import { colors, font, spacing } from '@/theme';

export default function CompanyScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const online = useIsOnline();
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
    setStatus.mutate({ id: c.id, status: active ? 'inactive' : 'active' }, { onError: (e) => Alert.alert('Failed', errorMessage(e)) });

  const remove = () =>
    Alert.alert(`Delete ${c.name}?`, 'This cannot be undone.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Delete', style: 'destructive', onPress: () => del.mutate(c.id, { onSuccess: () => router.back(), onError: (e) => Alert.alert('Cannot delete', errorMessage(e)) }) },
    ]);

  return (
    <Screen>
      <Stack.Screen options={{ title: c.name }} />
      <View style={styles.bar}>
        <Chip label={active ? 'Active' : 'Inactive'} tone={active ? 'success' : 'neutral'} />
        <Text style={styles.meta}>{count.isPending ? '…' : `${cases} case${cases === 1 ? '' : 's'}`}</Text>
        <View style={{ flex: 1 }} />
        <Button title={active ? 'Deactivate' : 'Activate'} compact variant="secondary" onPress={toggle} loading={setStatus.isPending} disabled={!online} />
        {cases === 0 && !count.isPending ? <Button title="Delete" compact variant="danger" onPress={remove} loading={del.isPending} disabled={!online} /> : null}
      </View>
      <CompanyForm company={c} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  bar: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingHorizontal: spacing.lg, paddingVertical: spacing.sm, backgroundColor: colors.surface, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border },
  meta: { color: colors.textMuted, fontSize: font.sm },
});
