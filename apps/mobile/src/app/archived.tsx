import { useMemo, useState } from 'react';
import { CaseList } from '@/components/CaseList';
import { Screen } from '@/components/Screen';
import { SearchBar } from '@/components/SearchBar';
import { useDebounced } from '@/lib/useDebounced';

export default function ArchivedScreen() {
  const [search, setSearch] = useState('');
  const q = useDebounced(search.trim());
  const params = useMemo(() => ({ search: q || undefined }), [q]);
  return (
    <Screen>
      <SearchBar value={search} onChange={setSearch} placeholder="Search archived / closed cases" />
      <CaseList queue="archived" params={params} withActions emptyTitle="Nothing archived" emptyMessage="Archived and closed cases appear here." />
    </Screen>
  );
}
