'use client';
import { useMemo, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { ArrowDown, ArrowUp, ArrowUpDown, Filter, Search } from 'lucide-react';
import { flexRender, getCoreRowModel, useReactTable, type ColumnDef, type SortingState } from '@tanstack/react-table';
import { formatDate, formatDateTime, type CaseFilters, type CaseListItem, type QueueKey } from '@cms/shared';
import { useQueue, type CaseSortColumn, type QueueName } from '@cms/api';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Card } from '@/components/ui/card';
import { cn } from '@/lib/utils';
import { useUrlState } from '@/lib/use-url-state';
import { JawabdawaBadge, LifecycleBadge, RegistrationBadge, VakalatnamaBadge } from './status-badges';
import { RowActions } from './case-actions';
import { CaseFilterPanel, activeFilterCount, filtersFromParams } from './case-filters';
import { EmptyState, ErrorState, LoadingBlock } from './states';
import { Pagination } from './pagination';
import { caseHref } from '@/lib/routes';

/** Low-value columns are dropped on narrower screens (their data moves into another cell or stays on the case page). */
const COL_CLASS: Record<string, string> = {
  company_name: 'hidden xl:table-cell',
  appointment_date: 'hidden 2xl:table-cell',
  last_updated_at: 'hidden 2xl:table-cell',
};

const AGEING_QUEUES = new Set<QueueName>(['vakalatnama_pending', 'jawabdawa_to_send', 'jawabdawa_pending', 'registration_pending']);
const SORTABLE = new Set<string>([
  'case_code',
  'case_number',
  'case_title',
  'company_name',
  'appointment_date',
  'vakalatnama_status',
  'jawabdawa_stage',
  'registration_status',
  'last_updated_at',
  'days_pending',
  'lifecycle',
  'jawabdawa_sent_at',
  'registration_sent_at',
]);

export function CaseTable({
  queue,
  emptyTitle = 'No cases found',
  emptyDescription,
  showLifecycleFilter = true,
  defaultFiltersOpen = false,
  fixedFilters,
}: {
  queue: QueueName;
  emptyTitle?: string;
  emptyDescription?: string;
  showLifecycleFilter?: boolean;
  defaultFiltersOpen?: boolean;
  /** Filters always applied (e.g. company detail page); not shown in the URL. */
  fixedFilters?: CaseFilters;
}) {
  const { params, set } = useUrlState();
  const page = Math.max(1, Number(params.get('page')) || 1);
  const pageSize = [10, 25, 50, 100].includes(Number(params.get('size'))) ? Number(params.get('size')) : 25;
  const ageing = AGEING_QUEUES.has(queue);
  const defaultSort = ageing ? 'days_pending' : 'last_updated_at';
  const sortCol = (params.get('sort') && SORTABLE.has(params.get('sort')!) ? params.get('sort')! : defaultSort) as CaseSortColumn;
  const ascending = params.get('dir') === 'asc';
  const q = params.get('q') ?? '';
  const filters = useMemo(() => ({ ...filtersFromParams(params), ...fixedFilters }), [params, fixedFilters]);
  const nFilters = activeFilterCount(params);
  const [showFilters, setShowFilters] = useState(defaultFiltersOpen || nFilters > 0);
  const [searchDraft, setSearchDraft] = useState(q);
  const [lastQ, setLastQ] = useState(q);
  if (q !== lastQ) {
    setLastQ(q);
    setSearchDraft(q);
  }

  const query = useQueue(queue, {
    page,
    pageSize,
    sort: { column: sortCol, ascending },
    filters,
    search: q || undefined,
  });

  const columns = useMemo<ColumnDef<CaseListItem>[]>(() => {
    const cols: ColumnDef<CaseListItem>[] = [
      {
        // Case ID + Case No. merged into one cell (keeps the table within 1280 px without sideways scrolling)
        id: 'case_code',
        header: 'Case',
        cell: ({ row }) => (
          <div className="flex flex-col">
            <Link href={caseHref(row.original.id)} className="whitespace-nowrap font-mono text-base font-semibold text-primary hover:underline">
              {row.original.case_code}
            </Link>
            {row.original.case_number ? <span className="whitespace-nowrap text-sm text-muted-foreground">No. {row.original.case_number}</span> : null}
          </div>
        ),
      },
      {
        id: 'case_title',
        header: 'Title',
        cell: ({ row }) => (
          <div className="min-w-44 max-w-80">
            <Link href={caseHref(row.original.id)} className="line-clamp-2 text-base font-semibold text-foreground hover:underline">
              {row.original.case_title}
            </Link>
            <span className="block truncate text-sm text-muted-foreground">Claimant: {row.original.claimant_name}</span>
            {/* the Company column is hidden below xl, so show it here instead */}
            <span className="block truncate text-sm text-muted-foreground xl:hidden">{row.original.company_name}</span>
          </div>
        ),
      },
      { id: 'company_name', header: 'Company', cell: ({ row }) => <span className="line-clamp-2 min-w-32 max-w-44 text-sm">{row.original.company_name}</span> },
      { id: 'appointment_date', header: 'Appointment', cell: ({ row }) => <span className="whitespace-nowrap tabular-nums">{formatDate(row.original.appointment_date)}</span> },
    ];
    if (queue === 'jawabdawa_pending') {
      cols.push({
        id: 'jawabdawa_sent_at',
        header: 'Sent to Company On',
        cell: ({ row }) => <span className="whitespace-nowrap">{formatDate(row.original.jawabdawa_sent_at)}</span>,
      });
    }
    if (queue === 'registration_pending') {
      cols.push({
        id: 'registration_sent_at',
        header: 'Date Sent',
        cell: ({ row }) => <span className="whitespace-nowrap">{formatDate(row.original.registration_sent_at)}</span>,
      });
    }
    if (ageing) {
      cols.push({
        id: 'days_pending',
        header: 'Days Pending',
        cell: ({ row }) => (
          <span className="flex items-center gap-1.5 whitespace-nowrap">
            <span className={cn('tabular-nums font-semibold', row.original.is_overdue ? 'text-red-700' : 'text-text-secondary')}>
              {row.original.days_pending ?? '—'}
            </span>
            {row.original.is_overdue ? <Badge variant="danger">Overdue</Badge> : null}
          </span>
        ),
      });
    }
    if (queue === 'all' || queue === 'archived') {
      cols.push({ id: 'lifecycle', header: 'Status', cell: ({ row }) => <LifecycleBadge value={row.original.lifecycle} /> });
    }
    cols.push(
      {
        // Vakalatnama / Jawabdawa / Registration merged into one stacked "Progress" cell
        id: 'progress',
        header: 'Progress',
        cell: ({ row }) => (
          <dl className="grid grid-cols-[auto_auto] items-center justify-start gap-x-2 gap-y-1 text-sm">
            <dt className="text-muted-foreground">Vakalatnama</dt>
            <dd>
              <VakalatnamaBadge value={row.original.vakalatnama_status} />
            </dd>
            <dt className="text-muted-foreground">Jawabdawa</dt>
            <dd>
              <JawabdawaBadge value={row.original.jawabdawa_stage} />
            </dd>
            {row.original.registration_status !== 'not_sent' ? (
              <>
                <dt className="text-muted-foreground">Registration</dt>
                <dd>
                  <RegistrationBadge value={row.original.registration_status} />
                </dd>
              </>
            ) : null}
          </dl>
        ),
      },
      {
        id: 'last_updated_at',
        header: 'Last Updated',
        cell: ({ row }) => <span className="whitespace-nowrap text-sm tabular-nums text-muted-foreground">{formatDateTime(row.original.last_updated_at)}</span>,
      },
    );
    cols.push({
      id: 'actions',
      header: () => <span className="sr-only">Actions</span>,
      cell: ({ row }) => (
        <RowActions
          caseId={row.original.id}
          caseLabel={`${row.original.case_code} – ${row.original.case_title}`}
          snapshot={row.original}
          queue={queue as QueueKey | 'all'}
        />
      ),
    });
    return cols;
  }, [queue, ageing]);

  const sorting: SortingState = [{ id: sortCol, desc: !ascending }];
  // eslint-disable-next-line react-hooks/incompatible-library
  const table = useReactTable({
    data: query.data?.rows ?? [],
    columns,
    getCoreRowModel: getCoreRowModel(),
    manualPagination: true,
    manualSorting: true,
    pageCount: query.data?.pageCount ?? -1,
    state: { sorting },
    getRowId: (r) => r.id,
  });

  const toggleSort = (id: string) => {
    if (!SORTABLE.has(id)) return;
    if (id === sortCol) set({ sort: id, dir: ascending ? 'desc' : 'asc' }, { resetPage: true });
    else set({ sort: id, dir: id === 'case_title' || id === 'company_name' || id === 'case_code' ? 'asc' : 'desc' }, { resetPage: true });
  };

  const submitSearch = (e: FormEvent) => {
    e.preventDefault();
    set({ q: searchDraft.trim() || null }, { resetPage: true });
  };

  return (
    <Card className="overflow-hidden">
      <div className="flex flex-col gap-3 border-b p-4 sm:flex-row sm:items-center">
        <form onSubmit={submitSearch} className="relative flex-1" role="search">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 size-5 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <Input
            type="search"
            value={searchDraft}
            onChange={(e) => setSearchDraft(e.target.value)}
            placeholder="Filter by case ID, number, title, claimant, company, claim no., vehicle…"
            aria-label="Search in this list"
            className="pl-11"
          />
        </form>
        <Button variant="outline" onClick={() => setShowFilters((s) => !s)} aria-expanded={showFilters}>
          <Filter /> Filters{nFilters ? ` (${nFilters})` : ''}
        </Button>
      </div>
      {showFilters ? <CaseFilterPanel key={params.toString()} params={params} onApply={(patch) => set(patch, { resetPage: true })} showLifecycle={showLifecycleFilter} /> : null}

      {query.isLoading ? (
        <LoadingBlock rows={8} />
      ) : query.isError ? (
        <ErrorState error={query.error} onRetry={() => void query.refetch()} />
      ) : (query.data?.rows.length ?? 0) === 0 ? (
        <EmptyState
          title={q || nFilters ? 'No cases match your search' : emptyTitle}
          description={q || nFilters ? 'Try a different search term or clear the filters.' : emptyDescription}
        />
      ) : (
        <div className={cn('transition-opacity', query.isFetching && query.isPlaceholderData && 'opacity-60')}>
          <Table aria-label="Cases" aria-busy={query.isFetching}>
            <TableHeader>
              {table.getHeaderGroups().map((hg) => (
                <TableRow key={hg.id} className="hover:bg-transparent">
                  {hg.headers.map((h) => {
                    const sortable = SORTABLE.has(h.column.id);
                    const active = h.column.id === sortCol;
                    return (
                      <TableHead
                        key={h.id}
                        aria-sort={active ? (ascending ? 'ascending' : 'descending') : undefined}
                        className={cn('px-3', COL_CLASS[h.column.id], h.column.id === 'actions' && 'sticky right-0 bg-slate-50')}
                      >
                        {sortable ? (
                          <button
                            type="button"
                            onClick={() => toggleSort(h.column.id)}
                            className="inline-flex min-h-11 items-center gap-1 hover:text-foreground"
                          >
                            {flexRender(h.column.columnDef.header, h.getContext())}
                            {active ? ascending ? <ArrowUp className="size-3" /> : <ArrowDown className="size-3" /> : <ArrowUpDown className="size-3 opacity-40" />}
                          </button>
                        ) : (
                          flexRender(h.column.columnDef.header, h.getContext())
                        )}
                      </TableHead>
                    );
                  })}
                </TableRow>
              ))}
            </TableHeader>
            <TableBody>
              {table.getRowModel().rows.map((row) => (
                <TableRow
                  key={row.id}
                  data-case-code={row.original.case_code}
                  data-overdue={row.original.is_overdue || undefined}
                  className={cn(row.original.is_overdue && 'bg-red-50/60 hover:bg-red-50')}
                >
                  {row.getVisibleCells().map((cell) => (
                    <TableCell
                      key={cell.id}
                      className={cn(
                        'px-3',
                        COL_CLASS[cell.column.id],
                        cell.column.id === 'actions' &&
                          'sticky right-0 bg-white shadow-[-8px_0_8px_-8px_rgba(15,23,42,0.15)]',
                        cell.column.id === 'actions' && row.original.is_overdue && 'bg-red-50',
                      )}
                    >
                      {flexRender(cell.column.columnDef.cell, cell.getContext())}
                    </TableCell>
                  ))}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
      {query.data && query.data.total > 0 ? (
        <Pagination
          page={query.data.page}
          pageCount={query.data.pageCount}
          total={query.data.total}
          pageSize={query.data.pageSize}
          onPage={(p) => set({ page: p > 1 ? p : null })}
          onPageSize={(s) => set({ size: s === 25 ? null : s }, { resetPage: true })}
        />
      ) : null}
    </Card>
  );
}
