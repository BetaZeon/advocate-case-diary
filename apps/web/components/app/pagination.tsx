'use client';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { NativeSelect } from '@/components/ui/input';

export function Pagination({
  page,
  pageCount,
  total,
  pageSize,
  onPage,
  onPageSize,
}: {
  page: number;
  pageCount: number;
  total: number;
  pageSize: number;
  onPage: (p: number) => void;
  onPageSize?: (s: number) => void;
}) {
  const from = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const to = Math.min(total, page * pageSize);
  return (
    <nav className="flex flex-col items-center justify-between gap-3 border-t px-4 py-3 text-base sm:flex-row" aria-label="Pagination">
      <p className="text-muted-foreground" aria-live="polite">
        {total === 0 ? 'No records' : `Showing ${from}–${to} of ${total}`}
      </p>
      <div className="flex flex-wrap items-center justify-center gap-3">
        {onPageSize ? (
          <label className="flex items-center gap-2 text-muted-foreground">
            <span className="sr-only sm:not-sr-only">Rows per page</span>
            <NativeSelect value={pageSize} onChange={(e) => onPageSize(Number(e.target.value))} className="min-h-11 w-24" aria-label="Rows per page">
              {[10, 25, 50, 100].map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </NativeSelect>
          </label>
        ) : null}
        <Button variant="outline" className="min-h-11 px-3" onClick={() => onPage(page - 1)} disabled={page <= 1} aria-label="Previous page">
          <ChevronLeft aria-hidden /> <span className="hidden sm:inline">Previous</span>
        </Button>
        <span className="font-semibold tabular-nums text-foreground">
          Page {page} of {pageCount}
        </span>
        <Button variant="outline" className="min-h-11 px-3" onClick={() => onPage(page + 1)} disabled={page >= pageCount} aria-label="Next page">
          <span className="hidden sm:inline">Next</span> <ChevronRight aria-hidden />
        </Button>
      </div>
    </nav>
  );
}
