import type { AppNotification } from '@cms/shared';
import type { CmsClient } from './client';
import { callRpc, db, pageRange, run, type Paged } from './internal';

export interface NotificationListParams {
  page?: number;
  pageSize?: number;
  unreadOnly?: boolean;
}

/** Newest first. */
export async function listNotifications(client: CmsClient, params: NotificationListParams = {}): Promise<Paged<AppNotification>> {
  const { from, to, page, pageSize } = pageRange(params.page, params.pageSize ?? 20);
  let q = db(client).from('notifications').select('*', { count: 'exact' });
  if (params.unreadOnly) q = q.is('read_at', null);
  const { data, count } = await run<AppNotification[]>(q.order('created_at', { ascending: false }).order('id').range(from, to));
  const total = count ?? 0;
  return { rows: data ?? [], total, page, pageSize, pageCount: Math.max(1, Math.ceil(total / pageSize)) };
}

export async function unreadNotificationCount(client: CmsClient): Promise<number> {
  const { count } = await run<null>(db(client).from('notifications').select('id', { count: 'exact', head: true }).is('read_at', null));
  return count ?? 0;
}

export async function markNotificationRead(client: CmsClient, id: string): Promise<void> {
  await callRpc(client, 'mark_notification_read', { p_id: id });
}

/** Returns the number of notifications marked read. */
export async function markAllNotificationsRead(client: CmsClient): Promise<number> {
  const n = await callRpc(client, 'mark_all_notifications_read', {});
  return typeof n === 'number' ? n : 0;
}

/**
 * Realtime: calls `onInsert` for each new notification row of `userId`.
 * Requires `notifications` to be in the `supabase_realtime` publication (RLS applies).
 * Returns an unsubscribe function.
 */
export function subscribeNotifications(
  client: CmsClient,
  userId: string,
  onInsert: (n: AppNotification) => void,
): () => void {
  const channel = db(client)
    .channel(`notifications:${userId}`)
    .on(
      'postgres_changes',
      { event: 'INSERT', schema: 'public', table: 'notifications', filter: `owner_id=eq.${userId}` },
      (payload: { new: unknown }) => onInsert(payload.new as AppNotification),
    )
    .subscribe();
  return () => {
    void db(client).removeChannel(channel);
  };
}
