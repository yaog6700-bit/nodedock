import Ionicons from '@react-native-vector-icons/ionicons';
import { LegendList, type LegendListRef } from '@legendapp/list/react-native';
import * as Haptics from 'expo-haptics';
import { Image } from 'expo-image';
import { router, Stack } from 'expo-router';
import React, { useCallback, useEffect, useMemo, useRef } from 'react';
import { Platform, Pressable, StyleSheet, Text, View } from 'react-native';

import { useNodeDetail, useNodeTopics, type TopicSummary } from '@/api';
import { EmptyState } from '@/components/EmptyState';
import { ListFooter } from '@/components/ListFooter';
import { RefreshFeedbackPill } from '@/components/RefreshFeedbackPill';
import { SafeScreen } from '@/components/SafeScreen';
import { SwipeableTopicCard } from '@/components/SwipeableTopicCard';
import { TopicListSkeleton } from '@/components/TopicListSkeleton';
import { useFillEmptyFilteredList } from '@/hooks/useFillEmptyFilteredList';
import { useOpenTopic } from '@/hooks/useOpenTopic';
import { usePullToRefresh } from '@/hooks/usePullToRefresh';
import { useDevicePrefs } from '@/store/devicePrefs';
import { useModeration } from '@/store/ModerationProvider';
import { useNodeHistoryActions } from '@/store/NodeHistoryProvider';
import {
  setNodeSortMode,
  supportsNodeSortToggle,
  useNodeSortMode,
  type NodeSortMode,
} from '@/store/nodeSortPrefs';
import { filterTopicList } from '@/utils/topicListFilter';
import { useAppTheme } from '@/theme/ThemeProvider';
import { spacing, typography } from '@/theme/tokens';
import { formatCount } from '@/utils/format';
import { extractQueryDataIds } from '@/utils/refreshResult';
import { markWidgetPriorityNode, updateWidgetNodeTitle } from '@/widgets';

export interface NodeDetailContentProps {
  nodeName: string;
  widgetSync?: string;
  /** Render inside the right pane of iPhone Duo split view (no Stack.Screen / outer SafeScreen). */
  embedded?: boolean;
  /** Optional handler to open a topic inline inside the right split pane. */
  onOpenTopic?: (topic: TopicSummary, nodeTitle: string) => void;
  selectedTopicId?: number | null;
  /** 作为双栏左栏使用（节点页 /node/[name] 在 Duo 展开时）：保留标题栏，不再套一层 SafeScreen。 */
  inSplitPane?: boolean;
  /** 自定义打开帖子的方式（双栏里在右栏打开）；不传则照旧推入帖子页。 */
  openTopic?: (topic: TopicSummary) => void;
}

export function NodeDetailContent({
  nodeName,
  widgetSync,
  embedded = false,
  onOpenTopic,
  selectedTopicId = null,
  inSplitPane = false,
  openTopic,
}: NodeDetailContentProps) {
  const { colors, viewMode } = useAppTheme();
  const { isUserBlocked, isTopicHidden, isTitleBlocked } = useModeration();
  const { showPinnedTopics } = useDevicePrefs();
  const { recordNodeVisit, enrichNodeVisit } = useNodeHistoryActions();
  const sortMode = useNodeSortMode(nodeName);
  const canToggleSort = supportsNodeSortToggle(nodeName);
  const listRef = useRef<LegendListRef>(null);
  const recordedNodeNameRef = useRef<string | null>(null);

  const handleSelectSortMode = useCallback(
    (nextMode: NodeSortMode) => {
      if (!nodeName || !canToggleSort || nextMode === sortMode) return;
      void Haptics.selectionAsync();
      setNodeSortMode(nodeName, nextMode);
      listRef.current?.scrollToOffset({ offset: 0, animated: false });
    },
    [canToggleSort, nodeName, sortMode],
  );

  useEffect(() => {
    listRef.current?.scrollToOffset({ offset: 0, animated: false });
  }, [nodeName]);

  const { data: node, refetch: refetchNode } = useNodeDetail(nodeName);

  useEffect(() => {
    const trimmedName = nodeName.trim();
    if (!trimmedName) return;
    const lower = trimmedName.toLowerCase();
    const matchedNode = node && node.name.toLowerCase() === lower ? node : undefined;

    if (recordedNodeNameRef.current !== lower) {
      recordedNodeNameRef.current = lower;
      recordNodeVisit({
        name: trimmedName,
        title: matchedNode?.title,
        avatar: matchedNode?.avatar,
      });
    } else if (matchedNode && (matchedNode.title || matchedNode.avatar)) {
      enrichNodeVisit({
        name: trimmedName,
        title: matchedNode.title,
        avatar: matchedNode.avatar,
      });
    }
  }, [nodeName, node, recordNodeVisit, enrichNodeVisit]);

  useEffect(() => {
    if (!nodeName) {
      return;
    }
    if (widgetSync === '1') {
      void markWidgetPriorityNode(nodeName, node?.title);
      return;
    }
    if (node?.title) {
      void updateWidgetNodeTitle(nodeName, node.title);
    }
  }, [node?.title, nodeName, widgetSync]);

  const {
    data,
    isPending,
    isLoading,
    isRefetching,
    isFetchingNextPage,
    hasNextPage,
    error,
    refetch,
    fetchNextPage,
  } = useNodeTopics(nodeName);

  const topics = useMemo<TopicSummary[]>(() => {
    const all = data?.pages.flatMap((p) => p.items) ?? [];
    return filterTopicList(all, {
      isTopicHidden,
      isUserBlocked,
      isTitleBlocked,
      showPinnedTopics,
    });
  }, [data, isTopicHidden, isUserBlocked, isTitleBlocked, showPinnedTopics]);

  const nodeDisplayTitle = node?.title || nodeName || '节点';

  const { refreshControl, refreshing, feedback, clearFeedback } = usePullToRefresh({
    onRefresh: async () => {
      const [, topicsResult] = await Promise.allSettled([refetchNode(), refetch()]);
      return topicsResult;
    },
    getItemIds: () => extractQueryDataIds(data),
  });

  const defaultOpenTopic = useOpenTopic(
    onOpenTopic
      ? (topic) => {
          void Haptics.selectionAsync();
          onOpenTopic(topic, nodeDisplayTitle);
        }
      : undefined,
  );

  const handleOpenTopic = openTopic ?? defaultOpenTopic;

  const handleOpenMember = (username: string) => {
    router.push({ pathname: '/member/[username]', params: { username } });
  };

  const handleExpandFullScreen = () => {
    if (!nodeName) return;
    void Haptics.selectionAsync();
    router.push({ pathname: '/node/[name]', params: { name: nodeName } });
  };

  const handleCreateTopic = useCallback(() => {
    const trimmedName = nodeName.trim();
    if (!trimmedName) return;
    void Haptics.selectionAsync();
    const trimmedTitle = node?.title?.trim();
    router.push({
      pathname: '/create-topic',
      params: {
        nodeName: trimmedName,
        ...(trimmedTitle ? { nodeTitle: trimmedTitle } : {}),
      },
    });
  }, [node?.title, nodeName]);

  const headerComponent = node ? (
    <View
      style={[
        styles.nodeBanner,
        { backgroundColor: colors.card, borderBottomColor: colors.divider },
      ]}
    >
      {node.avatar ? (
        <Image
          source={{ uri: node.avatar }}
          recyclingKey={node.avatar}
          cachePolicy="memory-disk"
          style={[styles.avatar, { backgroundColor: colors.surface2 }]}
          contentFit="cover"
        />
      ) : null}
      <View style={styles.nodeMeta}>
        <Text style={[typography.largeTitle, { color: colors.textPrimary }]}>
          {node.title || node.name}
        </Text>
        <Text style={[typography.metadata, { color: colors.textSecondary }]}>
          /{node.name}
          {canToggleSort ? ` • ${sortMode === 'postTime' ? '新帖子优先' : '新回复优先'}` : ''}
          {node.topics !== undefined ? ` • ${formatCount(node.topics)} 主题` : ''}
          {node.stars !== undefined ? ` • ${formatCount(node.stars)} 收藏` : ''}
        </Text>
        {node.header ? (
          <Text style={[typography.body, { color: colors.textSecondary }]} numberOfLines={3}>
            {node.header}
          </Text>
        ) : null}
      </View>
    </View>
  ) : null;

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

  const showTopicsSkeleton =
    (Boolean(nodeName) && (isPending || isLoading)) ||
    isRefetching ||
    fillingEmptyList ||
    (topics.length === 0 && isFetchingNextPage);

  const listBody = (
    <View style={styles.container}>
      <LegendList
        ref={listRef}
        data={topics}
        extraData={selectedTopicId}
        keyExtractor={(item) => String(item.id)}
        estimatedItemSize={120}
        recycleItems
        contentInsetAdjustmentBehavior={embedded ? 'never' : 'automatic'}
        ListHeaderComponent={headerComponent}
        contentContainerStyle={
          viewMode === 'card' ? styles.cardListContent : styles.classicListContent
        }
        refreshControl={refreshControl}
        renderItem={({ item }) => (
          <SwipeableTopicCard
            topic={item}
            selected={selectedTopicId === item.id}
            alwaysAllowSwipe
            onPress={handleOpenTopic}
            onPressMember={handleOpenMember}
          />
        )}
        onEndReached={() => {
          if (hasNextPage && !isFetchingNextPage && !isRefetching && !error) {
            void fetchNextPage({ cancelRefetch: false });
          }
        }}
        onEndReachedThreshold={1.2}
        ListEmptyComponent={
          showTopicsSkeleton ? (
            <TopicListSkeleton
              count={6}
              style={viewMode === 'card' && !headerComponent ? styles.skeletonTopPad : undefined}
            />
          ) : error ? (
            <EmptyState
              icon="cloud-offline-outline"
              title="加载节点失败"
              description={error instanceof Error ? error.message : '请稍后重试'}
              actionLabel="重试"
              onAction={() => void refetch()}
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
            <EmptyState icon="albums-outline" title="该节点暂无主题" />
          )
        }
        ListFooterComponent={
          <ListFooter
            isLoadingMore={isFetchingNextPage}
            hasMore={Boolean(hasNextPage) && !error}
            hasItems={topics.length > 0}
            endLabel="已加载全部主题"
          />
        }
      />
      <RefreshFeedbackPill refreshing={refreshing} feedback={feedback} onHidden={clearFeedback} />
    </View>
  );

  if (embedded) {
    return (
      <View style={[styles.container, { backgroundColor: colors.canvas }]}>
        <View
          style={[
            styles.embeddedHeader,
            { backgroundColor: colors.card, borderBottomColor: colors.divider },
          ]}
        >
          <Text
            style={[typography.navTitle, styles.embeddedTitle, { color: colors.textPrimary }]}
            numberOfLines={1}
          >
            {nodeDisplayTitle}
          </Text>
          <View style={styles.embeddedActions}>
            {canToggleSort ? (
              <Pressable
                hitSlop={8}
                onPress={() =>
                  handleSelectSortMode(sortMode === 'postTime' ? 'replyTime' : 'postTime')
                }
                accessibilityRole="button"
                accessibilityLabel="切换板块排序方式"
                style={({ pressed }) => [styles.sortChipBtn, pressed && { opacity: 0.65 }]}
              >
                <Ionicons name="swap-vertical-outline" size={14} color={colors.brand} />
                <Text style={[typography.metadata, { color: colors.brand, fontWeight: '600' }]}>
                  {sortMode === 'postTime' ? '新帖子' : '新回复'}
                </Text>
              </Pressable>
            ) : null}
            <Pressable
              hitSlop={8}
              disabled={!nodeName}
              onPress={handleCreateTopic}
              accessibilityRole="button"
              accessibilityLabel="在当前版块发布新主题"
              style={({ pressed }) => [
                styles.headerIconBtn,
                (pressed || !nodeName) && { opacity: 0.65 },
              ]}
            >
              <Ionicons name="create-outline" size={19} color={colors.textPrimary} />
            </Pressable>
            <Pressable
              hitSlop={8}
              onPress={handleExpandFullScreen}
              accessibilityRole="button"
              accessibilityLabel="全屏查看节点"
              style={({ pressed }) => [styles.headerIconBtn, pressed && { opacity: 0.65 }]}
            >
              <Ionicons name="expand-outline" size={18} color={colors.textSecondary} />
            </Pressable>
          </View>
        </View>
        {listBody}
      </View>
    );
  }

  const stackScreenOptions = {
    title: nodeDisplayTitle,
    ...(Platform.OS !== 'ios'
      ? {
          headerRight: () => (
            <View style={styles.embeddedActions}>
              {canToggleSort ? (
                <Pressable
                  hitSlop={8}
                  onPress={() =>
                    handleSelectSortMode(sortMode === 'postTime' ? 'replyTime' : 'postTime')
                  }
                  accessibilityRole="button"
                  accessibilityLabel="切换板块排序方式"
                  style={({ pressed }) => [styles.sortChipBtn, pressed && { opacity: 0.65 }]}
                >
                  <Ionicons name="swap-vertical-outline" size={15} color={colors.brand} />
                  <Text style={[typography.metadata, { color: colors.brand, fontWeight: '600' }]}>
                    {sortMode === 'postTime' ? '新帖子' : '新回复'}
                  </Text>
                </Pressable>
              ) : null}
              <Pressable
                hitSlop={8}
                disabled={!nodeName}
                onPress={handleCreateTopic}
                accessibilityRole="button"
                accessibilityLabel="在当前版块发布新主题"
                style={({ pressed }) => [
                  styles.headerIconBtn,
                  (pressed || !nodeName) && { opacity: 0.65 },
                ]}
              >
                <Ionicons name="create-outline" size={20} color={colors.textPrimary} />
              </Pressable>
            </View>
          ),
        }
      : {}),
  };

  const iosCreateTopicToolbar =
    Platform.OS === 'ios' ? (
      <Stack.Toolbar placement="right">
        {canToggleSort ? (
          <Stack.Toolbar.Menu icon="arrow.up.arrow.down" accessibilityLabel="排序方式">
            <Stack.Toolbar.MenuAction
              icon="bubble.left.and.bubble.right"
              isOn={sortMode === 'replyTime'}
              onPress={() => handleSelectSortMode('replyTime')}
            >
              新回复优先
            </Stack.Toolbar.MenuAction>
            <Stack.Toolbar.MenuAction
              icon="sparkles"
              isOn={sortMode === 'postTime'}
              onPress={() => handleSelectSortMode('postTime')}
            >
              新帖子优先
            </Stack.Toolbar.MenuAction>
          </Stack.Toolbar.Menu>
        ) : null}
        <Stack.Toolbar.Button
          icon="square.and.pencil"
          disabled={!nodeName}
          accessibilityLabel="在当前版块发布新主题"
          onPress={handleCreateTopic}
        >
          发帖
        </Stack.Toolbar.Button>
      </Stack.Toolbar>
    ) : null;

  if (inSplitPane) {
    return (
      <>
        <Stack.Screen options={stackScreenOptions} />
        {iosCreateTopicToolbar}
        {listBody}
      </>
    );
  }

  return (
    <SafeScreen>
      <Stack.Screen options={stackScreenOptions} />
      {iosCreateTopicToolbar}
      {listBody}
    </SafeScreen>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  embeddedHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: 44,
    paddingLeft: spacing.lg,
    paddingRight: spacing.sm,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  embeddedTitle: {
    flex: 1,
  },
  embeddedActions: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  headerIconBtn: {
    width: 38,
    height: 38,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sortChipBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    paddingHorizontal: 8,
    height: 32,
  },
  nodeBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: spacing.lg,
    gap: spacing.md,
    borderBottomWidth: StyleSheet.hairlineWidth,
    marginBottom: spacing.xs,
  },
  avatar: {
    width: 52,
    height: 52,
    borderRadius: 26,
  },
  nodeMeta: {
    flex: 1,
    gap: 4,
  },
  cardListContent: {
    paddingBottom: spacing.xl,
  },
  classicListContent: {
    paddingBottom: spacing.xl,
  },
  skeletonTopPad: {
    paddingTop: spacing.sm,
  },
});
