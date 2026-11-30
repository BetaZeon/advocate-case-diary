import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { memo, useState } from 'react';
import { FlatList, Pressable, RefreshControl, StyleSheet, Text, View } from 'react-native';
import { useCompanies } from '@cms/api';
import type { Company, CompanyStatus } from '@cms/shared';
import { Fab } from '@/components/Fab';
import { Screen } from '@/components/Screen';
import { SearchBar } from '@/components/SearchBar';
import { SegmentedControl } from '@/components/SegmentedControl';
import { Chip, EmptyState, ErrorState, LoadingView } from '@/components/ui';
import { errorMessage } from '@/lib/errors';
import { useDebounced } from '@/lib/useDebounced';
import { colors, font, lineHeight, spacing, touch } from '@/theme';

const Row = memo(function Row({ c }: { c: Company }) {
  const active = c.status === 'active';
  const meta = [c.contact_person, c.contact_number].filter(Boolean).join(' · ') || c.email || 'No contact details added';
  return (
    <Pressable
      onPress={() => router.push({ pathname: '/companies/[id]', params: { id: c.id } })}
      android_ripple={{ color: 'rgba(15,23,42,0.06)' }}
      style={({ pressed }) => [styles.row, pressed && { backgroundColor: colors.neutralBg }]}
      accessibilityRole="button"
      accessibilityLabel={`${c.name}, ${active ? 'in use' : 'not in use'}. ${meta}`}
      accessibilityHint="Opens the company details"
    >
      <View style={[styles.icon, { backgroundColor: active ? colors.primarySoft : colors.neutralBg }]}>
        <Ionicons name="business-outline" size={24} color={active ? colors.primary : colors.textMuted} />
      </View>
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={styles.name} numberOfLines={2}>
          {c.name}
        </Text>
        <Text style={styles.meta} numberOfLines={2}>
          {meta}
        </Text>
        <Chip label={active ? 'In use' : 'Not in use'} tone={active ? 'success' : 'neutral'} icon={active ? 'checkmark-circle' : 'pause-circle-outline'} style={{ marginTop: spacing.xs, alignSelf: 'flex-start' }} />
      </View>
      <Ionicons name="chevron-forward" size={22} color={colors.textMuted} />
    </Pressable>
  );
});

export default function CompaniesScreen() {
  const [status, setStatus] = useState<'all' | CompanyStatus>('all');
  const [search, setSearch] = useState('');
  const q = useDebounced(search.trim());
  const list = useCompanies({ status: status === 'all' ? undefined : status, search: q || undefined });

  return (
    <Screen>
      <SegmentedControl
        segments={[
          { key: 'all', label: 'All' },
          { key: 'active', label: 'In use' },
          { key: 'inactive', label: 'Not in use' },
        ]}
        value={status}
        onChange={setStatus}
      />
      <SearchBar value={search} onChange={setSearch} label="Search companies" placeholder="Company name or contact" />
      {list.isPending ? (
        <LoadingView />
      ) : list.isError ? (
        <ErrorState message={errorMessage(list.error)} onRetry={() => void list.refetch()} />
      ) : (
        <FlatList
          data={list.data}
          keyExtractor={(c) => c.id}
          renderItem={({ item }) => <Row c={item} />}
          contentContainerStyle={{ paddingTop: spacing.md, paddingBottom: 120, flexGrow: 1 }}
          refreshControl={<RefreshControl refreshing={list.isRefetching} onRefresh={() => void list.refetch()} colors={[colors.primary]} />}
          ListEmptyComponent={<EmptyState
              icon="business-outline"
              title={q ? 'No matching companies' : 'No companies yet'}
              message={q ? 'Try a different name.' : 'Add the insurance companies that give you cases. Tap “Add company” below.'}
            />}
        />
      )}
      <Fab label="Add company" onPress={() => router.push('/companies/new')} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  row: { minHeight: touch.row, flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingHorizontal: spacing.lg, paddingVertical: spacing.md, backgroundColor: colors.surface, borderBottomWidth: 1, borderBottomColor: colors.border },
  icon: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  name: { fontSize: font.bodyLarge, lineHeight: lineHeight.bodyLarge, fontWeight: '600', color: colors.text },
  meta: { fontSize: font.caption, color: colors.textMuted },
});
