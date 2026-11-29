import { useMemo } from 'react';
import { useCompanies } from '@cms/api';
import type { SelectOption } from '@/components/fields';

/** Company picker options. `activeOnly` for new cases; include `keepId` (current value) even if inactive. */
export function useCompanyOptions(opts: { activeOnly?: boolean; keepId?: string | null } = {}) {
  const q = useCompanies({}, { staleTime: 60_000 });
  const options = useMemo<SelectOption[]>(
    () =>
      (q.data ?? [])
        .filter((c) => !opts.activeOnly || c.status === 'active' || c.id === opts.keepId)
        .map((c) => ({ value: c.id, label: c.name, description: c.status === 'inactive' ? 'Inactive' : (c.contact_person ?? undefined) })),
    [q.data, opts.activeOnly, opts.keepId],
  );
  return { options, isLoading: q.isPending, error: q.error };
}
