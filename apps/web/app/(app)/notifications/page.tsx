'use client';
import { Suspense } from 'react';
import { useRouter } from 'next/navigation';
import { CheckCheck, Check } from 'lucide-react';
import { toast } from 'sonner';
import { formatDateTime } from '@cms/shared';
import { useMarkAllRead, useMarkRead, useNotifications, useUnreadCount } from '@cms/api';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { EmptyState, ErrorState, LoadingBlock, PageHeader } from '@/components/app/states';
import { Pagination } from '@/components/app/pagination';
import { useUrlState } from '@/lib/use-url-state';
import { cn } from '@/lib/utils';
import { caseHref } from '@/lib/routes';

function NotificationsInner() {
  const router = useRouter();
  const { params, set } = useUrlState();
  const page = Math.max(1, Number(params.get('page')) || 1);
  const unreadOnly = params.get('unread') === '1';
  const q = useNotifications({ page, pageSize: 20, unreadOnly });
  const unread = useUnreadCount();
  const markRead = useMarkRead();
  const markAll = useMarkAllRead({
    onSuccess: (n) => toast.success(`${n} reminder${n === 1 ? '' : 's'} marked as read`),
    onError: (e) => toast.error(e.message),
  });

  return (
    <>
      <PageHeader
        title="Reminders"
        description={
          <>
            Messages about cases that need your attention, newest first.
            {unread.data !== undefined ? (
              <span className="ml-1 font-semibold text-foreground">
                {unread.data === 0 ? 'You have read them all.' : `${unread.data} not read yet.`}
              </span>
            ) : null}
          </>
        }
        actions={
          <Button onClick={() => markAll.mutate()} disabled={markAll.isPending || !unread.data}>
            <CheckCheck /> Mark all as read
          </Button>
        }
      />
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <span className="text-base font-semibold text-text-secondary" id="reminder-filter-label">
          Show:
        </span>
        <div role="group" aria-labelledby="reminder-filter-label" className="flex gap-2">
          <Button variant={unreadOnly ? 'outline' : 'default'} aria-pressed={!unreadOnly} onClick={() => set({ unread: null }, { resetPage: true })}>
            All reminders
          </Button>
          <Button variant={unreadOnly ? 'default' : 'outline'} aria-pressed={unreadOnly} onClick={() => set({ unread: '1' }, { resetPage: true })}>
            Not read yet
          </Button>
        </div>
      </div>
      <Card className="overflow-hidden">
        {q.isLoading ? (
          <LoadingBlock rows={6} />
        ) : q.isError ? (
          <ErrorState error={q.error} onRetry={() => void q.refetch()} />
        ) : (q.data?.rows.length ?? 0) === 0 ? (
          <EmptyState
            title={unreadOnly ? 'No unread reminders' : 'No reminders yet'}
            description={unreadOnly ? 'You have read every reminder.' : 'Reminders appear here when a case needs your attention.'}
          />
        ) : (
          <ul className="divide-y" aria-label="Reminders">
            {q.data?.rows.map((n) => (
              <li
                key={n.id}
                className={cn('flex min-h-[4.5rem] flex-wrap items-center gap-x-4 gap-y-2 px-5 py-4', !n.read_at && 'border-l-4 border-l-primary bg-primary-soft')}
              >
                <button
                  type="button"
                  className="min-w-0 flex-1 text-left disabled:cursor-default"
                  disabled={!n.case_id}
                  onClick={() => {
                    if (!n.read_at) markRead.mutate(n.id);
                    if (n.case_id) router.push(caseHref(n.case_id));
                  }}
                >
                  <span className="flex flex-wrap items-center gap-2">
                    {!n.read_at ? (
                      <span className="inline-flex items-center rounded-full bg-primary px-2.5 py-0.5 text-sm font-semibold text-primary-foreground">New</span>
                    ) : null}
                    <span className={cn('text-lg', !n.read_at ? 'font-bold text-foreground' : 'font-medium text-text-secondary')}>{n.title}</span>
                  </span>
                  {n.body ? <span className="mt-0.5 block text-base text-text-secondary">{n.body}</span> : null}
                  <span className="mt-0.5 block text-sm text-muted-foreground">
                    {formatDateTime(n.created_at)}
                    {n.read_at ? ' · Read' : ''}
                    {n.case_id ? ' · Click to open the case' : ''}
                  </span>
                </button>
                {!n.read_at ? (
                  <Button variant="outline" onClick={() => markRead.mutate(n.id)} aria-label={`Mark “${n.title}” as read`}>
                    <Check /> Mark as read
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
        )}
        {q.data && q.data.total > 0 ? (
          <Pagination page={q.data.page} pageCount={q.data.pageCount} total={q.data.total} pageSize={q.data.pageSize} onPage={(p) => set({ page: p > 1 ? p : null })} />
        ) : null}
      </Card>
    </>
  );
}

export default function NotificationsPage() {
  return (
    <Suspense fallback={<LoadingBlock rows={6} />}>
      <NotificationsInner />
    </Suspense>
  );
}
