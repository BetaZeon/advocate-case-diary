import type { AppNotification, Paged } from '@cms/shared';
import type { CmsClient } from './client';
import { call, pageRange } from './internal';

export interface NotificationListParams {
  page?: number;
  /** Default 20, max 200. */
  pageSize?: number;
  unreadOnly?: boolean;
}

/** Newest first (engine `list_notifications`). */
export async function listNotifications(client: CmsClient, params: NotificationListParams = {}): Promise<Paged<AppNotification>> {
  const { page, pageSize } = pageRange(params.page, params.pageSize ?? 20);
  return call(client, 'list_notifications', { page, page_size: pageSize, unread_only: params.unreadOnly ? true : undefined });
}

export async function unreadNotificationCount(client: CmsClient): Promise<number> {
  const n = await call(client, 'unread_notification_count', {});
  return typeof n === 'number' ? n : 0;
}

export async function markNotificationRead(client: CmsClient, id: string): Promise<void> {
  await call(client, 'mark_notification_read', { p_id: id });
}

/** Returns the number of notifications marked read. */
export async function markAllNotificationsRead(client: CmsClient): Promise<number> {
  const n = await call(client, 'mark_all_notifications_read', {});
  return typeof n === 'number' ? n : 0;
}
