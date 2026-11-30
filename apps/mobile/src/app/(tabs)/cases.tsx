import { router } from 'expo-router';
import { useMemo, useState } from 'react';
import type { CaseFilters } from '@cms/shared';
import { CaseFilterSheet, SORT_OPTIONS, countFilters } from '@/components/CaseFilterSheet';
import { CaseList } from '@/components/CaseList';
import { Fab } from '@/components/Fab';
import { Screen } from '@/components/Screen';
import { SearchBar } from '@/components/SearchBar';
import { useDebounced } from '@/lib/useDebounced';

export default function CasesScreen() {
  const [search, setSearch] = useState('');
  const [filters, setFilters] = useState<CaseFilters>({});
  const [sortKey, setSortKey] = useState('updated');
  const [showFilters, setShowFilters] = useState(false);
  const q = useDebounced(search.trim());

  const params = useMemo(
    () => ({
      search: q || undefined,
      filters,
      sort: SORT_OPTIONS.find((s) => s.value === sortKey)?.sort,
    }),
    [q, filters, sortKey],
  );

  return (
    <Screen>
      <SearchBar
        value={search}
        onChange={setSearch}
        label="Search all cases"
        placeholder="Name, case no., claim no., vehicle…"
        onFilterPress={() => setShowFilters(true)}
        filterCount={countFilters(filters)}
      />
      <CaseList
        queue="all"
        params={params}
        emptyTitle={q || countFilters(filters) ? 'No matching cases' : 'No cases yet'}
        emptyMessage={q || countFilters(filters) ? 'Try a different search or clear the filters.' : 'Tap “Add new case” to add your first one.'}
      />
      <Fab label="Add new case" onPress={() => router.push('/case/new')} />
      <CaseFilterSheet
        visible={showFilters}
        onClose={() => setShowFilters(false)}
        filters={filters}
        sortKey={sortKey}
        onApply={(f, s) => {
          setFilters(f);
          setSortKey(s);
          setShowFilters(false);
        }}
      />
    </Screen>
  );
}
