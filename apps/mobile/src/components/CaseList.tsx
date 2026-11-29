import { router } from 'expo-router';
import { useCallback, useState, type ReactElement } from 'react';
import { ActivityIndicator, FlatList, RefreshControl, StyleSheet, Text, View } from 'react-native';
import type { CaseListParams, QueueName } from '@cms/api';
import type { CaseAction, CaseListItem } from '@cms/shared';
import { ActionFormSheet } from '@/features/actions/ActionFormSheet';
import { primaryActionFor } from '@/features/actions/actionForm';
import { errorMessage } from '@/lib/errors';
import { useInfiniteCases } from '@/lib/useInfiniteCases';
import { useIsOnline } from '@/providers/NetworkProvider';
import { colors, font, spacing } from '@/theme';
import { CASE_ROW_HEIGHT, CASE_ROW_WITH_ACTION_HEIGHT, CaseListRow } from './CaseListRow';
import { EmptyState, ErrorState, LoadingView } from './ui';

export interface CaseListProps {
  queue: QueueName;
  params?: Omit<CaseListParams, 'page' | 'pageSize'>;
  /** Show one-tap primary actions (queue screens). */
  withActions?: boolean;
  showDays?: boolean;
  emptyTitle?: string;
  emptyMessage?: string;
  header?: ReactElement | null;
}

const keyExtractor = (item: CaseListItem) => item.id;

/** Infinite-scrolling, pull-to-refresh case list with optional one-tap queue actions. */
export function CaseList({ queue, params = {}, withActions, showDays, emptyTitle = 'No cases', emptyMessage, header }: CaseListProps) {
  const online = useIsOnline();
  const q = useInfiniteCases(queue, params);
  const [target, setTarget] = useState<{ item: CaseListItem; action: CaseAction } | null>(null);
  const rowHeight = withActions ? CASE_ROW_WITH_ACTION_HEIGHT : CASE_ROW_HEIGHT;

  const onPress = useCallback((item: CaseListItem) => router.push({ pathname: '/case/[id]', params: { id: item.id } }), []);
  const onAction = useCallback((item: CaseListItem, action: CaseAction) => setTarget({ item, action }), []);

  const renderItem = useCallback(
    ({ item }: { item: CaseListItem }) => {
      const action = withActions ? primaryActionFor(queue, item) : null;
      return (
        <View style={{ height: rowHeight }}>
          <CaseListRow
            item={item}
            onPress={onPress}
            primaryAction={action}
            onAction={withActions ? onAction : undefined}
            actionDisabled={!online}
            showDays={showDays}
          />
        </View>
      );
    },
    [withActions, queue, onPress, onAction, online, showDays, rowHeight],
  );

  const getItemLayout = useCallback((_: unknown, index: number) => ({ length: rowHeight, offset: rowHeight * index, index }), [rowHeight]);

  const onEndReached = useCallback(() => {
    if (q.hasNextPage && !q.isFetchingNextPage) void q.fetchNextPage();
  }, [q]);

  if (q.isPending) return <LoadingView />;
  if (q.isError && q.rows.length === 0) return <ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} />;

  return (
    <>
      {header}
      <Text style={styles.count}>
        {q.total} case{q.total === 1 ? '' : 's'}
        {q.isFetching && !q.isRefetching ? ' · updating…' : ''}
      </Text>
      <FlatList
        data={q.rows}
        keyExtractor={keyExtractor}
        renderItem={renderItem}
        getItemLayout={getItemLayout}
        onEndReached={onEndReached}
        onEndReachedThreshold={0.5}
        initialNumToRender={8}
        maxToRenderPerBatch={10}
        windowSize={9}
        removeClippedSubviews
        contentContainerStyle={{ paddingBottom: spacing.xxl, flexGrow: 1 }}
        refreshControl={<RefreshControl refreshing={q.isRefetching && !q.isFetchingNextPage} onRefresh={() => void q.refetch()} colors={[colors.primary]} />}
        ListEmptyComponent={<EmptyState title={emptyTitle} message={emptyMessage} icon="folder-open-outline" />}
        ListFooterComponent={q.isFetchingNextPage ? <ActivityIndicator style={{ margin: spacing.lg }} color={colors.primary} /> : undefined}
      />
      <ActionFormSheet
        target={target ? { id: target.item.id, case_code: target.item.case_code, case_title: target.item.case_title } : null}
        action={target?.action ?? null}
        onClose={() => setTarget(null)}
      />
    </>
  );
}

const styles = StyleSheet.create({
  count: { paddingHorizontal: spacing.lg, paddingVertical: spacing.sm, color: colors.textMuted, fontSize: font.sm },
});
