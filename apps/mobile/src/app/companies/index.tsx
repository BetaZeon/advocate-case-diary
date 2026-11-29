import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { memo, useCallback, useState } from 'react';
import { Alert, FlatList, Pressable, RefreshControl, StyleSheet, Text, View } from 'react-native';
import { useCompanies, useSetCompanyStatus } from '@cms/api';
import type { Company, CompanyStatus } from '@cms/shared';
import { Fab } from '@/components/Fab';
import { Screen } from '@/components/Screen';
import { SearchBar } from '@/components/SearchBar';
import { SegmentedControl } from '@/components/SegmentedControl';
import { Chip, EmptyState, ErrorState, LoadingView } from '@/components/ui';
import { errorMessage } from '@/lib/errors';
import { useDebounced } from '@/lib/useDebounced';
import { useIsOnline } from '@/providers/NetworkProvider';
import { colors, font, spacing } from '@/theme';

const ROW_HEIGHT = 76;

const Row = memo(function Row({ c, onToggle, disabled }: { c: Company; onToggle: (c: Company) => void; disabled: boolean }) {
  return (
    <Pressable onPress={() => router.push({ pathname: '/companies/[id]', params: { id: c.id } })} style={({ pressed }) => [styles.row, pressed && { backgroundColor: colors.neutralBg }]} accessibilityRole="button">
      <Ionicons name="business" size={22} color={c.status === 'active' ? colors.primary : colors.textFaint} />
      <View style={{ flex: 1 }}>
        <Text style={styles.name} numberOfLines={1}>
          {c.name}
        </Text>
        <Text style={styles.meta} numberOfLines={1}>
          {[c.contact_person, c.contact_number].filter(Boolean).join(' · ') || c.email || '—'}
        </Text>
      </View>
      <Pressable onPress={() => onToggle(c)} disabled={disabled} hitSlop={8} accessibilityRole="button" accessibilityLabel={c.status === 'active' ? `Deactivate ${c.name}` : `Activate ${c.name}`}>
        <Chip label={c.status === 'active' ? 'Active' : 'Inactive'} tone={c.status === 'active' ? 'success' : 'neutral'} />
      </Pressable>
    </Pressable>
  );
});

export default function CompaniesScreen() {
  const online = useIsOnline();
  const [status, setStatus] = useState<'all' | CompanyStatus>('all');
  const [search, setSearch] = useState('');
  const q = useDebounced(search.trim());
  const list = useCompanies({ status: status === 'all' ? undefined : status, search: q || undefined });
  const setCompanyStatus = useSetCompanyStatus();

  const onToggle = useCallback(
    (c: Company) => {
      const next: CompanyStatus = c.status === 'active' ? 'inactive' : 'active';
      Alert.alert(
        next === 'inactive' ? `Deactivate ${c.name}?` : `Activate ${c.name}?`,
        next === 'inactive' ? 'Inactive companies cannot be chosen for new cases. Existing cases are not affected.' : 'The company can be chosen for new cases again.',
        [
          { text: 'Cancel', style: 'cancel' },
          { text: next === 'inactive' ? 'Deactivate' : 'Activate', onPress: () => setCompanyStatus.mutate({ id: c.id, status: next }, { onError: (e) => Alert.alert('Failed', errorMessage(e)) }) },
        ],
      );
    },
    [setCompanyStatus],
  );

  return (
    <Screen>
      <SegmentedControl
        segments={[
          { key: 'all', label: 'All' },
          { key: 'active', label: 'Active' },
          { key: 'inactive', label: 'Inactive' },
        ]}
        value={status}
        onChange={setStatus}
      />
      <SearchBar value={search} onChange={setSearch} placeholder="Search companies" />
      {list.isPending ? (
        <LoadingView />
      ) : list.isError ? (
        <ErrorState message={errorMessage(list.error)} onRetry={() => void list.refetch()} />
      ) : (
        <FlatList
          data={list.data}
          keyExtractor={(c) => c.id}
          renderItem={({ item }) => <Row c={item} onToggle={onToggle} disabled={!online} />}
          getItemLayout={(_, index) => ({ length: ROW_HEIGHT, offset: ROW_HEIGHT * index, index })}
          contentContainerStyle={{ paddingTop: spacing.md, paddingBottom: 96, flexGrow: 1 }}
          refreshControl={<RefreshControl refreshing={list.isRefetching} onRefresh={() => void list.refetch()} colors={[colors.primary]} />}
          ListEmptyComponent={<EmptyState icon="business-outline" title="No companies" message="Add the insurance companies that assign you cases." />}
        />
      )}
      <Fab label="Add company" onPress={() => router.push('/companies/new')} disabled={!online} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  row: { height: ROW_HEIGHT, flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingHorizontal: spacing.lg, backgroundColor: colors.surface, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border },
  name: { fontSize: font.md, fontWeight: '700', color: colors.text },
  meta: { fontSize: font.sm, color: colors.textMuted, marginTop: 2 },
});
