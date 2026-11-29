import { keepPreviousData, useInfiniteQuery } from '@tanstack/react-query';
import { useMemo } from 'react';
import { listQueue, queryKeys, toCmsError, useCmsClient, type CaseListParams, type CmsError, type QueueName } from '@cms/api';
import type { CaseListItem } from '@cms/shared';

export const PAGE_SIZE = 25;

/**
 * Infinite-scroll pages of a queue view (or 'all'). Keyed under queryKeys.cases.list(...) so the
 * api package's invalidateCaseRelated() refreshes it after every mutation.
 */
export function useInfiniteCases(queue: QueueName, params: Omit<CaseListParams, 'page' | 'pageSize'> = {}) {
  const client = useCmsClient();
  const query = useInfiniteQuery({
    queryKey: [...queryKeys.cases.list(queue, params), 'infinite'],
    initialPageParam: 1,
    queryFn: async ({ pageParam }) => {
      try {
        return await listQueue(client, queue, { ...params, page: pageParam, pageSize: PAGE_SIZE });
      } catch (e) {
        throw toCmsError(e);
      }
    },
    getNextPageParam: (last) => (last.page < last.pageCount ? last.page + 1 : undefined),
    placeholderData: keepPreviousData,
  });
  const rows = useMemo<CaseListItem[]>(() => {
    const seen = new Set<string>();
    const out: CaseListItem[] = [];
    for (const p of query.data?.pages ?? []) {
      for (const r of p.rows) {
        if (seen.has(r.id)) continue;
        seen.add(r.id);
        out.push(r);
      }
    }
    return out;
  }, [query.data]);
  const total = query.data?.pages[0]?.total ?? 0;
  return { ...query, rows, total, error: query.error as CmsError | null };
}
