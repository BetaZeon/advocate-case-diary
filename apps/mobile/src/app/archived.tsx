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
      <SearchBar value={search} onChange={setSearch} label="Search archived and closed cases" placeholder="Name, case no., claim no., vehicle…" />
      <CaseList queue="archived" params={params} withActions emptyTitle="Nothing archived" emptyMessage="When you archive or close a case, it appears here. You can open it again at any time." />
    </Screen>
  );
}
