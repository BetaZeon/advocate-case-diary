import { Ionicons } from '@expo/vector-icons';
import { useInfiniteQuery } from '@tanstack/react-query';
import { router, useNavigation } from 'expo-router';
import { memo, useCallback, useLayoutEffect, useMemo, useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, RefreshControl, StyleSheet, Text, View } from 'react-native';
import { listNotifications, queryKeys, toCmsError, useCmsClient, useMarkAllRead, useMarkRead } from '@cms/api';
import { formatDateTime, type AppNotification } from '@cms/shared';
import { Screen } from '@/components/Screen';
import { SegmentedControl } from '@/components/SegmentedControl';
import { EmptyState, ErrorState, LoadingView, type IconName } from '@/components/ui';
import { errorMessage } from '@/lib/errors';
import { useIsOnline } from '@/providers/NetworkProvider';
import { colors, font, spacing } from '@/theme';

const ICONS: Partial<Record<AppNotification['type'], IconName>> = {
  case_added: 'add-circle-outline',
  vakalatnama_received: 'document-text-outline',
  jawabdawa_sent: 'paper-plane-outline',
  jawabdawa_received: 'checkmark-done-outline',
  registration_sent: 'git-branch-outline',
  registration_received: 'download-outline',
  transferred_to_allocated: 'swap-horizontal-outline',
  case_archived: 'archive-outline',
  overdue_vakalatnama: 'alert-circle-outline',
  overdue_jawabdawa: 'alert-circle-outline',
  overdue_registration: 'alert-circle-outline',
};

const Row = memo(function Row({ n, onPress }: { n: AppNotification; onPress: (n: AppNotification) => void }) {
  const unread = !n.read_at;
  const overdue = n.type.startsWith('overdue_');
  return (
    <Pressable
      onPress={() => onPress(n)}
      accessibilityRole="button"
      accessibilityLabel={`${unread ? 'Unread. ' : ''}${n.title}`}
      style={({ pressed }) => [styles.row, unread && styles.unread, pressed && { opacity: 0.9 }]}
    >
      <Ionicons name={ICONS[n.type] ?? 'notifications-outline'} size={22} color={overdue ? colors.danger : colors.primary} />
      <View style={{ flex: 1 }}>
        <Text style={[styles.title, unread && { fontWeight: '700' }]} numberOfLines={2}>
          {n.title}
        </Text>
        {n.body ? (
          <Text style={styles.body} numberOfLines={3}>
            {n.body}
          </Text>
        ) : null}
        <Text style={styles.time}>{formatDateTime(n.created_at)}</Text>
      </View>
      {unread ? <View style={styles.dot} /> : null}
    </Pressable>
  );
});

export default function NotificationsScreen() {
  const client = useCmsClient();
  const online = useIsOnline();
  const navigation = useNavigation();
  const [filter, setFilter] = useState<'all' | 'unread'>('all');
  const markRead = useMarkRead();
  const { mutate: markAllRead, isPending: markingAll } = useMarkAllRead();

  const q = useInfiniteQuery({
    queryKey: [...queryKeys.notifications.list({ unreadOnly: filter === 'unread' }), 'infinite'],
    initialPageParam: 1,
    queryFn: async ({ pageParam }) => {
      try {
        return await listNotifications(client, { page: pageParam, pageSize: 25, unreadOnly: filter === 'unread' });
      } catch (e) {
        throw toCmsError(e);
      }
    },
    getNextPageParam: (last) => (last.page < last.pageCount ? last.page + 1 : undefined),
  });
  const rows = useMemo(() => q.data?.pages.flatMap((p) => p.rows) ?? [], [q.data]);
  const anyUnread = rows.some((r) => !r.read_at);

  useLayoutEffect(() => {
    navigation.setOptions({
      headerRight: () => (
        <Pressable
          onPress={() => markAllRead()}
          disabled={!online || markingAll}
          style={{ paddingHorizontal: spacing.lg, minHeight: 44, justifyContent: 'center', opacity: online ? 1 : 0.5 }}
          accessibilityRole="button"
          accessibilityLabel="Mark all as read"
        >
          {markingAll ? <ActivityIndicator color={colors.onPrimary} /> : <Text style={{ color: colors.onPrimary, fontWeight: '600' }}>Mark all read</Text>}
        </Pressable>
      ),
    });
  }, [navigation, markAllRead, markingAll, online]);

  const onPress = useCallback(
    (n: AppNotification) => {
      if (!n.read_at && online) markRead.mutate(n.id);
      if (n.case_id) router.push({ pathname: '/case/[id]', params: { id: n.case_id } });
    },
    [markRead, online],
  );

  return (
    <Screen>
      <SegmentedControl
        segments={[
          { key: 'all', label: 'All' },
          { key: 'unread', label: 'Unread' },
        ]}
        value={filter}
        onChange={setFilter}
      />
      {q.isPending ? (
        <LoadingView />
      ) : q.isError && rows.length === 0 ? (
        <ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} />
      ) : (
        <FlatList
          data={rows}
          keyExtractor={(n) => n.id}
          renderItem={({ item }) => <Row n={item} onPress={onPress} />}
          onEndReached={() => q.hasNextPage && !q.isFetchingNextPage && void q.fetchNextPage()}
          onEndReachedThreshold={0.5}
          refreshControl={<RefreshControl refreshing={q.isRefetching && !q.isFetchingNextPage} onRefresh={() => void q.refetch()} colors={[colors.primary]} />}
          contentContainerStyle={{ flexGrow: 1, paddingBottom: spacing.xxl }}
          ListEmptyComponent={
            <EmptyState icon="notifications-off-outline" title={filter === 'unread' ? 'No unread notifications' : 'No notifications'} message={anyUnread ? undefined : "You're all caught up."} />
          }
          ListFooterComponent={q.isFetchingNextPage ? <ActivityIndicator style={{ margin: spacing.lg }} color={colors.primary} /> : undefined}
        />
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    gap: spacing.md,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    minHeight: 64,
    backgroundColor: colors.surface,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
    alignItems: 'flex-start',
  },
  unread: { backgroundColor: colors.primaryLight },
  title: { fontSize: font.md, color: colors.text },
  body: { fontSize: font.sm, color: colors.textMuted, marginTop: 2 },
  time: { fontSize: font.xs, color: colors.textFaint, marginTop: 4 },
  dot: { width: 10, height: 10, borderRadius: 5, backgroundColor: colors.info, marginTop: 6 },
});
