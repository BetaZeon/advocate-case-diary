import { Ionicons } from '@expo/vector-icons';
import { useInfiniteQuery } from '@tanstack/react-query';
import { router, useNavigation } from 'expo-router';
import { memo, useCallback, useLayoutEffect, useMemo, useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, RefreshControl, StyleSheet, Text, View } from 'react-native';
import { listNotifications, queryKeys, toCmsError, useCmsClient, useMarkAllRead, useMarkRead } from '@cms/api';
import { formatDateTime, type AppNotification } from '@cms/shared';
import { Screen } from '@/components/Screen';
import { SegmentedControl } from '@/components/SegmentedControl';
import { EmptyState, ErrorState, HeaderButton, LoadingView, type IconName } from '@/components/ui';
import { errorMessage } from '@/lib/errors';
import { colors, font, lineHeight, radius, spacing } from '@/theme';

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
      accessibilityLabel={`${unread ? 'New. ' : ''}${n.title}. ${n.body ?? ''} ${formatDateTime(n.created_at)}`}
      style={({ pressed }) => [styles.row, unread && styles.unread, pressed && { opacity: 0.9 }]}
    >
      <View style={[styles.icon, { backgroundColor: overdue ? colors.dangerSoft : colors.primarySoft }]}>
        <Ionicons name={ICONS[n.type] ?? 'notifications-outline'} size={24} color={overdue ? colors.danger : colors.primary} />
      </View>
      <View style={{ flex: 1 }}>
        {unread ? (
          <View style={styles.newTag}>
            <Text style={styles.newText}>New</Text>
          </View>
        ) : null}
        <Text style={[styles.title, unread && { fontWeight: '700' }]} numberOfLines={3}>
          {n.title}
        </Text>
        {n.body ? (
          <Text style={styles.body} numberOfLines={4}>
            {n.body}
          </Text>
        ) : null}
        <Text style={styles.time}>{formatDateTime(n.created_at)}</Text>
      </View>
      {n.case_id ? <Ionicons name="chevron-forward" size={22} color={colors.textMuted} style={{ alignSelf: 'center' }} /> : null}
    </Pressable>
  );
});

export default function NotificationsScreen() {
  const client = useCmsClient();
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
      headerRight: () => <HeaderButton icon="checkmark-done-outline" label="Mark all as read" onPress={() => markAllRead()} loading={markingAll} />,
    });
  }, [navigation, markAllRead, markingAll]);

  const onPress = useCallback(
    (n: AppNotification) => {
      if (!n.read_at) markRead.mutate(n.id);
      if (n.case_id) router.push({ pathname: '/case/[id]', params: { id: n.case_id } });
    },
    [markRead],
  );

  return (
    <Screen>
      <SegmentedControl
        segments={[
          { key: 'all', label: 'All' },
          { key: 'unread', label: 'New only' },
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
            <EmptyState icon="notifications-off-outline" title={filter === 'unread' ? 'No new reminders' : 'No reminders yet'} message={anyUnread ? undefined : 'You have read everything. New reminders about your cases will appear here.'} />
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
    minHeight: 80,
    backgroundColor: colors.surface,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
    alignItems: 'flex-start',
  },
  unread: { backgroundColor: colors.primarySoft, borderLeftWidth: 4, borderLeftColor: colors.primary },
  icon: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  newTag: { alignSelf: 'flex-start', backgroundColor: colors.primary, borderRadius: radius.pill, paddingHorizontal: spacing.sm, paddingVertical: 2, marginBottom: spacing.xs },
  newText: { color: colors.onPrimary, fontSize: font.caption, fontWeight: '700' },
  title: { fontSize: font.bodyLarge, lineHeight: lineHeight.bodyLarge, color: colors.text, fontWeight: '600' },
  body: { fontSize: font.body, lineHeight: lineHeight.body, color: colors.textSecondary, marginTop: 2 },
  time: { fontSize: font.caption, color: colors.textMuted, marginTop: 4 },
});
