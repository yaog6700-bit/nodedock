import { useQueryClient } from '@tanstack/react-query';
import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import type { LegendListRef } from '@legendapp/list/react-native';
import React, { useCallback, useEffect, useMemo, useRef } from 'react';
import { StyleSheet } from 'react-native';
import { useCurrentTabScrollY, useIsTabFocused } from 'react-native-collapsible-tab';
import { TabLegendList } from 'react-native-collapsible-tab/legend-list';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useTopicsFeed, queryKeys, type TopicSummary } from '@/api';
import { AdjacentFeedPrefetch } from '@/components/AdjacentFeedPrefetch';
import { EmptyState } from '@/components/EmptyState';
import { renderFeedScrollView } from '@/components/FeedScrollView';
import { FeedUpdatesBanner } from '@/components/FeedUpdatesBanner';
import { ListFooter } from '@/components/ListFooter';
import { RefreshFeedbackPill } from '@/components/RefreshFeedbackPill';
import { SwipeableTopicCard } from '@/components/SwipeableTopicCard';
import { TopicListSkeleton } from '@/components/TopicListSkeleton';
import { useFeedUpdateCheck } from '@/hooks/useFeedUpdateCheck';
import { useFillEmptyFilteredList } from '@/hooks/useFillEmptyFilteredList';
import { useOpenTopic } from '@/hooks/useOpenTopic';
import { usePullToRefresh } from '@/hooks/usePullToRefresh';
import { useDevicePrefs } from '@/store/devicePrefs';
import { useModeration } from '@/store/ModerationProvider';
import { filterTopicList } from '@/utils/topicListFilter';
import { isChallengeRequiredError, openChallengeVerificationPage } from '@/utils/challengeRecovery';
import { useAppTheme } from '@/theme/ThemeProvider';
import { spacing } from '@/theme/tokens';
import { subscribeHomeTabRetap } from '@/utils/homeTabRetapBus';
import { extractQueryDataIds } from '@/utils/refreshResult';
import { ensureTabBarScrollViewBound } from '@/utils/tabBarScrollSync';

/** 非热门 Tab 下拉刷新时，联动刷新顶部「今日热议」的最小冷却间隔，避免连续下拉触发限流 */
const HOT_PULL_REFRESH_COOLDOWN_MS = 30 * 1000;

const topicKeyExtractor = (item: TopicSummary) => String(item.id);

interface FeedUpdatesHostProps {
  feedKey: string;
  firstPage: readonly TopicSummary[] | undefined;
  dataUpdatedAt: number;
  enabled: boolean;
  onPressRefresh: () => void;
}

/**
 * 独立承载 useFeedUpdateCheck 与顶部「有新内容」胶囊，
 * 将轮询状态与 5s 自动收起重渲染隔离在主列表之外，切换板块时避免重建整张列表。
 */
const FeedUpdatesHost = React.memo(function FeedUpdatesHost({
  feedKey,
  firstPage,
  dataUpdatedAt,
  enabled,
  onPressRefresh,
}: FeedUpdatesHostProps) {
  const feedUpdates = useFeedUpdateCheck(feedKey, firstPage, dataUpdatedAt, enabled);
  if (!feedUpdates) return null;
  return (
    <FeedUpdatesBanner
      count={feedUpdates.count}
      updateKey={feedUpdates.fetchedAt}
      onPress={onPressRefresh}
      onDismiss={feedUpdates.dismiss}
    />
  );
});

interface FeedTabPanelProps {
  feedKey: string;
  selectedTopicId?: number | null;
  onSelectTopic?: (topic: TopicSummary) => void;
}

export const FeedTabPanel = React.memo(function FeedTabPanel({
  feedKey,
  selectedTopicId = null,
  onSelectTopic,
}: FeedTabPanelProps) {
  const { colors, viewMode } = useAppTheme();
  const { isUserBlocked, isTopicHidden, isTitleBlocked } = useModeration();
  const { showPinnedTopics, autoMinimizeTabBar } = useDevicePrefs();
  const insets = useSafeAreaInsets();
  const queryClient = useQueryClient();
  const isTabFocused = useIsTabFocused(feedKey);
  const currentTabScrollY = useCurrentTabScrollY();

  const listRef = useRef<LegendListRef>(null);
  const {
    data,
    dataUpdatedAt,
    isLoading,
    isFetching,
    isRefetching,
    isFetchingNextPage,
    hasNextPage,
    error,
    refetch,
    fetchNextPage,
  } = useTopicsFeed(feedKey);

  const ready = Boolean(data) && !error && !isFetching;

  const handleRefresh = useCallback(async () => {
    const tasks: Promise<unknown>[] = [refetch()];

    const trendingKey = queryKeys.trending(10);
    const trendingState = queryClient.getQueryState(trendingKey);
    const isFetching = trendingState?.fetchStatus === 'fetching';
    const isCoolingDown =
      trendingState?.status === 'success' &&
      Date.now() - trendingState.dataUpdatedAt < HOT_PULL_REFRESH_COOLDOWN_MS;

    if (!isFetching && !isCoolingDown) {
      tasks.push(queryClient.refetchQueries({ queryKey: trendingKey, type: 'active' }));
    }

    const [feedResult] = await Promise.allSettled(tasks);
    return feedResult;
  }, [queryClient, refetch]);

  const { refreshControl, refreshing, feedback, clearFeedback, triggerRefresh } = usePullToRefresh({
    onRefresh: handleRefresh,
    getItemIds: () => extractQueryDataIds(data),
  });

  const topics = useMemo<TopicSummary[]>(() => {
    const all = data?.pages.flatMap((p) => p.items) ?? [];
    return filterTopicList(all, {
      isTopicHidden,
      isUserBlocked,
      isTitleBlocked,
      showPinnedTopics,
    });
  }, [data, isTopicHidden, isUserBlocked, isTitleBlocked, showPinnedTopics]);

  const loadedCount = data?.pages.reduce((sum, p) => sum + p.items.length, 0) ?? 0;
  const emptyFill = useFillEmptyFilteredList(
    {
      visibleCount: topics.length,
      loadedCount,
      pageCount: data?.pages.length ?? 0,
      hasNextPage: Boolean(hasNextPage),
      isFetching: isFetchingNextPage || isRefetching || isLoading,
      hasError: Boolean(error),
    },
    () => fetchNextPage({ cancelRefetch: false }),
  );
  const fillingEmptyList =
    topics.length === 0 &&
    loadedCount > 0 &&
    Boolean(hasNextPage) &&
    !isRefetching &&
    !error &&
    !emptyFill.capped;

  const handleShowFeedUpdates = useCallback(() => {
    listRef.current?.scrollToOffset({ offset: 0, animated: true });
    void refetch();
  }, [refetch]);

  const hasTopics = topics.length > 0;
  useEffect(() => {
    if (!isTabFocused || !hasTopics || !autoMinimizeTabBar) return;
    ensureTabBarScrollViewBound();
  }, [autoMinimizeTabBar, hasTopics, isTabFocused]);

  useEffect(() => {
    if (!isTabFocused) return;
    return subscribeHomeTabRetap(() => {
      const y = currentTabScrollY.value;
      if (y > 12) {
        void Haptics.selectionAsync();
        listRef.current?.scrollToOffset({ offset: 0, animated: true });
      } else {
        listRef.current?.scrollToOffset({ offset: 0, animated: false });
        triggerRefresh();
      }
    });
  }, [currentTabScrollY, isTabFocused, triggerRefresh]);

  const handleOpenTopic = useOpenTopic(onSelectTopic);

  const handleOpenNode = useCallback((nodeName: string) => {
    router.push({ pathname: '/node/[name]', params: { name: nodeName } });
  }, []);

  const handleOpenMember = useCallback((username: string) => {
    router.push({ pathname: '/member/[username]', params: { username } });
  }, []);

  const listStyle = useMemo(() => ({ backgroundColor: colors.canvas }), [colors.canvas]);

  const listContentContainerStyle = useMemo(
    () => [
      viewMode === 'card' ? styles.cardListContent : styles.classicListContent,
      { paddingBottom: insets.bottom + spacing.lg },
    ],
    [insets.bottom, viewMode],
  );

  const handleScrollBeginDrag = useCallback(() => {
    if (autoMinimizeTabBar) {
      ensureTabBarScrollViewBound();
    }
  }, [autoMinimizeTabBar]);

  const renderTopicItem = useCallback(
    ({ item }: { item: TopicSummary }) => (
      <SwipeableTopicCard
        topic={item}
        selected={selectedTopicId === item.id}
        onPress={handleOpenTopic}
        onPressNode={handleOpenNode}
        onPressMember={handleOpenMember}
      />
    ),
    [handleOpenMember, handleOpenNode, handleOpenTopic, selectedTopicId],
  );

  const handleEndReached = useCallback(() => {
    if (hasNextPage && !isFetchingNextPage && !isRefetching && !error) {
      void fetchNextPage({ cancelRefetch: false });
    }
  }, [error, fetchNextPage, hasNextPage, isFetchingNextPage, isRefetching]);

  const list = (
    <TabLegendList
      ref={listRef}
      renderScrollComponent={renderFeedScrollView}
      data={topics}
      extraData={selectedTopicId}
      keyExtractor={topicKeyExtractor}
      recycleItems
      estimatedItemSize={viewMode === 'card' ? 116 : 84}
      style={listStyle}
      contentContainerStyle={listContentContainerStyle}
      refreshControl={refreshControl}
      onScrollBeginDrag={handleScrollBeginDrag}
      renderItem={renderTopicItem}
      onEndReached={handleEndReached}
      onEndReachedThreshold={1.2}
      ListEmptyComponent={
        isLoading ||
        isRefetching ||
        fillingEmptyList ||
        (topics.length === 0 && isFetchingNextPage) ? (
          <TopicListSkeleton count={6} />
        ) : error ? (
          <EmptyState
            icon="cloud-offline-outline"
            title="加载失败"
            description={error instanceof Error ? error.message : '请检查网络后重试'}
            actionLabel={isChallengeRequiredError(error) ? '打开网页完成验证' : '重新加载'}
            onAction={
              isChallengeRequiredError(error)
                ? () => openChallengeVerificationPage('/')
                : () => void refetch()
            }
            secondaryActionLabel={isChallengeRequiredError(error) ? '重试' : undefined}
            onSecondaryAction={isChallengeRequiredError(error) ? () => void refetch() : undefined}
          />
        ) : emptyFill.capped ? (
          <EmptyState
            icon="funnel-outline"
            title="已过滤掉较多内容"
            description="最近几页的主题都被置顶设置或屏蔽规则过滤了"
            actionLabel="继续加载"
            onAction={emptyFill.resume}
          />
        ) : (
          <EmptyState icon="newspaper-outline" title="暂无主题" description="稍后下拉刷新试试" />
        )
      }
      ListFooterComponent={
        <ListFooter
          isLoadingMore={isFetchingNextPage}
          hasMore={Boolean(hasNextPage) && !error}
          hasItems={topics.length > 0}
          actionLabel={error ? '加载失败，点击刷新' : undefined}
          onAction={error ? () => void refetch() : undefined}
        />
      }
    />
  );

  return (
    <>
      {list}
      <RefreshFeedbackPill
        refreshing={refreshing}
        feedback={feedback}
        onHidden={clearFeedback}
        followCollapsibleHeader
      />
      <FeedUpdatesHost
        feedKey={feedKey}
        firstPage={data?.pages[0]?.items}
        dataUpdatedAt={dataUpdatedAt}
        enabled={ready && !onSelectTopic}
        onPressRefresh={handleShowFeedUpdates}
      />
      {ready && <AdjacentFeedPrefetch feedKey={feedKey} />}
    </>
  );
});

const styles = StyleSheet.create({
  cardListContent: {
    paddingVertical: spacing.sm,
  },
  classicListContent: {
    paddingBottom: spacing.lg,
  },
  footerLoading: {
    paddingVertical: spacing.lg,
    alignItems: 'center',
  },
});
