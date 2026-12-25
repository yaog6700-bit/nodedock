import Ionicons from '@react-native-vector-icons/ionicons';
import { LegendList, type LegendListRef } from '@legendapp/list/react-native';
import { noop, useQueryClient } from '@tanstack/react-query';
import * as Haptics from 'expo-haptics';
import { Image } from 'expo-image';
import { router, Stack } from 'expo-router';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useAllNodes, type NodeSummary } from '@/api';
import { nodeDetailOptions } from '@/api/readingQueries';
import { EmptyState } from '@/components/EmptyState';
import { FilterPills, type FilterPillOption } from '@/components/FilterPills';
import { ListFooter } from '@/components/ListFooter';
import { NodeRow } from '@/components/NodeRow';
import { RefreshFeedbackPill } from '@/components/RefreshFeedbackPill';
import { SafeScreen } from '@/components/SafeScreen';
import { getIosNativeFormScreenOptions } from '@/components/settings/SettingsRows';
import { useHasVisitedScreen } from '@/hooks/useHasVisitedScreen';
import { usePullToRefresh } from '@/hooks/usePullToRefresh';
import { useAuth } from '@/store/AuthProvider';
import { useNodeHistory } from '@/store/NodeHistoryProvider';
import { useAppTheme } from '@/theme/ThemeProvider';
import { radius, spacing } from '@/theme/tokens';
import { isDrawerGestureBlockingTap } from '@/utils/drawerGestureGuard';
import { subscribeTabRetap } from '@/utils/homeTabRetapBus';
import { showActionMenu } from '@/utils/moderationActions';
import { extractQueryDataIds } from '@/utils/refreshResult';
import { isNodesListScrollMounted, scheduleTabBarScrollSync } from '@/utils/tabBarScrollSync';
import { toastSuccess } from '@/utils/toast';

type NodeSeekBoardGroupKey = 'all' | 'discuss' | 'tech' | 'market' | 'community';

const NODESEEK_BOARD_GROUPS: FilterPillOption[] = [
  { key: 'all', label: '全部版块' },
  { key: 'discuss', label: '综合交流' },
  { key: 'tech', label: '技术测评' },
  { key: 'market', label: '情报交易' },
  { key: 'community', label: '站内专区' },
];

const GROUP_BOARD_SLUGS: Record<Exclude<NodeSeekBoardGroupKey, 'all'>, Set<string>> = {
  discuss: new Set(['daily', 'life', 'photo-share', 'award']),
  tech: new Set(['tech', 'dev', 'review']),
  market: new Set(['info', 'trade', 'carpool', 'promotion', 'expose']),
  community: new Set(['inside', 'sandbox', 'meaningless']),
};

const NODES_PAGE_SIZE = 30;

interface NodesListContentProps {
  mode?: 'screen' | 'split-primary';
  selectedNodeName?: string | null;
  onSelectNode?: (node: NodeSummary) => void;
}

export function NodesListContent({
  mode = 'screen',
  selectedNodeName = null,
  onSelectNode,
}: NodesListContentProps) {
  const isSplitPrimary = mode === 'split-primary';
  const { colors, typography } = useAppTheme();
  const { hasWebSession, accountKey, isHydrated } = useAuth();
  const queryClient = useQueryClient();
  const { isFocused, hasVisited } = useHasVisitedScreen(`${accountKey}|${hasWebSession ? 1 : 0}`);
  const { items: nodeHistoryItems, removeNodeHistoryItem, clearNodeHistory } = useNodeHistory();
  const insets = useSafeAreaInsets();
  const [category, setCategory] = useState<NodeSeekBoardGroupKey>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [visibleCount, setVisibleCount] = useState(NODES_PAGE_SIZE);
  const nodesListRef = useRef<LegendListRef | null>(null);

  useEffect(() => {
    if (Platform.OS === 'ios') return;
    return subscribeTabRetap('nodes', () => {
      nodesListRef.current?.scrollToOffset({ offset: 0, animated: true });
    });
  }, []);

  const { data: allNodesData, isLoading, error, refetch } = useAllNodes(hasVisited);
  const allNodes = useMemo(() => allNodesData ?? [], [allNodesData]);
  const isNodesLoading = !hasVisited || isLoading || (!allNodesData && !error);

  const allNodesByName = useMemo(() => {
    const map = new Map<string, NodeSummary>();
    for (const node of allNodes) {
      map.set(node.name.toLowerCase(), node);
    }
    return map;
  }, [allNodes]);

  const enrichedHistoryNodes = useMemo<NodeSummary[]>(() => {
    if (nodeHistoryItems.length === 0) return [];
    return nodeHistoryItems.map((item) => {
      const matched = allNodesByName.get(item.name.toLowerCase());
      if (!matched) {
        return {
          name: item.name,
          title: item.title || item.name,
          avatar: item.avatar,
        };
      }
      return {
        ...matched,
        title: matched.title || item.title || item.name,
        avatar: matched.avatar ?? item.avatar,
      };
    });
  }, [nodeHistoryItems, allNodesByName]);

  const trimmedQuery = searchQuery.trim().toLowerCase();

  const handleSearchChange = useCallback((text: string) => {
    setSearchQuery(text);
    setVisibleCount(NODES_PAGE_SIZE);
  }, []);

  const handleSelectCategory = useCallback(
    (key: string) => {
      setCategory(key as NodeSeekBoardGroupKey);
      setVisibleCount(NODES_PAGE_SIZE);
      if (!isSplitPrimary) {
        scheduleTabBarScrollSync();
      }
    },
    [isSplitPrimary],
  );

  const displayedNodes = useMemo<NodeSummary[]>(() => {
    if (trimmedQuery.length > 0) {
      const matchedFromAll = allNodes.filter(
        (node) =>
          node.title.toLowerCase().includes(trimmedQuery) ||
          node.name.toLowerCase().includes(trimmedQuery) ||
          Boolean(node.header && node.header.toLowerCase().includes(trimmedQuery)),
      );
      if (enrichedHistoryNodes.length === 0) {
        return matchedFromAll;
      }
      const seen = new Set(matchedFromAll.map((n) => n.name.toLowerCase()));
      const extras: NodeSummary[] = [];
      for (const node of enrichedHistoryNodes) {
        const lower = node.name.toLowerCase();
        if (seen.has(lower)) continue;
        if (node.title.toLowerCase().includes(trimmedQuery) || lower.includes(trimmedQuery)) {
          seen.add(lower);
          extras.push(node);
        }
      }
      return extras.length > 0 ? [...matchedFromAll, ...extras] : matchedFromAll;
    }

    if (category === 'all') {
      return allNodes;
    }

    const groupSet = GROUP_BOARD_SLUGS[category];
    return allNodes.filter((node) => groupSet.has(node.name.toLowerCase()));
  }, [allNodes, category, enrichedHistoryNodes, trimmedQuery]);

  const visibleNodes = useMemo(
    () => displayedNodes.slice(0, visibleCount),
    [displayedNodes, visibleCount],
  );
  const hasMoreNodes = visibleNodes.length < displayedNodes.length;

  const isListMounted = isNodesListScrollMounted({
    isNodesLoading,
    allNodesCount: allNodes.length,
    hasNodesError: Boolean(error),
  });
  const canSyncTabBarScroll = !isSplitPrimary && isFocused && isListMounted;

  const wasSyncEligibleRef = useRef(false);
  const hasSyncedLayoutRef = useRef(false);
  const prevSyncQueryKeyRef = useRef<string | null>(null);
  const syncQueryKey = `${category}|${trimmedQuery}`;
  useEffect(() => {
    if (!canSyncTabBarScroll) {
      wasSyncEligibleRef.current = false;
      hasSyncedLayoutRef.current = false;
      prevSyncQueryKeyRef.current = null;
      return;
    }

    const becameEligible = !wasSyncEligibleRef.current;
    const queryChanged = prevSyncQueryKeyRef.current !== syncQueryKey;
    wasSyncEligibleRef.current = true;
    prevSyncQueryKeyRef.current = syncQueryKey;

    if (becameEligible || queryChanged) {
      hasSyncedLayoutRef.current = false;
      scheduleTabBarScrollSync({ force: true });
    }
  }, [canSyncTabBarScroll, syncQueryKey]);

  const handleLoadMore = useCallback(() => {
    if (hasMoreNodes) {
      setVisibleCount((prev) => prev + NODES_PAGE_SIZE);
    }
  }, [hasMoreNodes]);

  const handleRefresh = useCallback(async () => {
    setVisibleCount(NODES_PAGE_SIZE);
    return refetch();
  }, [refetch]);

  const { refreshControl, refreshing, feedback, clearFeedback } = usePullToRefresh({
    onRefresh: handleRefresh,
    getItemIds: () => extractQueryDataIds(allNodes),
  });

  const handleOpenNode = useCallback(
    (node: NodeSummary) => {
      if (isDrawerGestureBlockingTap()) return;
      void Haptics.selectionAsync();
      if (isHydrated) {
        void queryClient.query(nodeDetailOptions(queryClient, node, { hasWebSession })).catch(noop);
      }
      if (isSplitPrimary && onSelectNode) {
        onSelectNode(node);
        return;
      }
      router.push({ pathname: '/node/[name]', params: { name: node.name } });
    },
    [hasWebSession, isHydrated, isSplitPrimary, onSelectNode, queryClient],
  );

  const handleLongPressHistoryNode = useCallback(
    (node: NodeSummary) => {
      void Haptics.selectionAsync();
      showActionMenu(node.title || node.name, `/${node.name}`, [
        {
          label: '打开版块',
          onPress: () => handleOpenNode(node),
        },
        {
          label: '从最近访问中移除',
          destructive: true,
          onPress: () => {
            removeNodeHistoryItem(node.name);
            toastSuccess('已移除该访问记录');
          },
        },
      ]);
    },
    [handleOpenNode, removeNodeHistoryItem],
  );

  const handleConfirmClearNodeHistory = useCallback(() => {
    if (enrichedHistoryNodes.length === 0) return;
    void Haptics.selectionAsync();
    Alert.alert(
      '清空最近访问',
      `确定要清空全部 ${enrichedHistoryNodes.length} 个最近访问版块吗？`,
      [
        { text: '取消', style: 'cancel' },
        {
          text: '确认清空',
          style: 'destructive',
          onPress: () => {
            void clearNodeHistory();
            toastSuccess('已清空最近访问版块');
          },
        },
      ],
    );
  }, [clearNodeHistory, enrichedHistoryNodes.length]);

  const activeSelectedNode = isSplitPrimary ? selectedNodeName : null;
  const useNativeIosSearchBar = !isSplitPrimary && Platform.OS === 'ios';
  const showHistoryHeader =
    trimmedQuery.length === 0 && category === 'all' && enrichedHistoryNodes.length > 0;

  const filterHeader =
    trimmedQuery.length === 0 ? (
      <FilterPills
        options={NODESEEK_BOARD_GROUPS}
        selectedKey={category}
        onSelect={handleSelectCategory}
      />
    ) : null;

  const historyHeader = showHistoryHeader ? (
    <View
      style={[
        styles.historyStripSection,
        { backgroundColor: colors.card, borderBottomColor: colors.divider },
      ]}
    >
      <View style={styles.historyStripHeader}>
        <View style={styles.historyStripTitleRow}>
          <Ionicons name="time-outline" size={14} color={colors.textSecondary} />
          <Text style={[typography.sectionHeader, { color: colors.textPrimary }]}>最近访问</Text>
          <Text
            style={[typography.metadata, { color: colors.textTertiary }]}
            allowFontScaling={false}
          >
            {enrichedHistoryNodes.length}
          </Text>
        </View>
        <Pressable
          hitSlop={8}
          onPress={handleConfirmClearNodeHistory}
          accessibilityRole="button"
          accessibilityLabel="清空最近访问版块"
          style={({ pressed }) => [styles.historyStripClearBtn, pressed && { opacity: 0.65 }]}
        >
          <Text
            style={[typography.metadata, { color: colors.textTertiary }]}
            allowFontScaling={false}
          >
            清空
          </Text>
        </Pressable>
      </View>

      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.historyStripScroll}
      >
        {enrichedHistoryNodes.map((node) => {
          const selected = activeSelectedNode === node.name;
          return (
            <Pressable
              key={node.name}
              onPress={() => handleOpenNode(node)}
              onLongPress={() => handleLongPressHistoryNode(node)}
              style={({ pressed }) => [
                styles.historyChip,
                {
                  backgroundColor: selected ? `${colors.brand}16` : colors.surface2,
                  borderColor: selected ? colors.brand : colors.divider,
                  opacity: pressed ? 0.72 : 1,
                },
              ]}
            >
              {node.avatar ? (
                <Image
                  source={{ uri: node.avatar }}
                  style={[styles.historyChipAvatar, { backgroundColor: colors.card }]}
                  contentFit="cover"
                  transition={100}
                />
              ) : (
                <View
                  style={[
                    styles.historyChipAvatar,
                    styles.historyChipAvatarPlaceholder,
                    { backgroundColor: colors.card },
                  ]}
                >
                  <Text
                    style={[styles.historyChipAvatarLetter, { color: colors.textSecondary }]}
                    allowFontScaling={false}
                  >
                    {(node.title || node.name).slice(0, 1).toUpperCase()}
                  </Text>
                </View>
              )}
              <Text
                style={[
                  styles.historyChipLabel,
                  { color: selected ? colors.brand : colors.textPrimary },
                ]}
                numberOfLines={1}
              >
                {node.title || node.name}
              </Text>
            </Pressable>
          );
        })}
      </ScrollView>
    </View>
  ) : null;

  const listHeaderComponent = useNativeIosSearchBar ? (
    filterHeader || historyHeader ? (
      <View>
        {filterHeader}
        {historyHeader}
      </View>
    ) : undefined
  ) : (
    (historyHeader ?? undefined)
  );

  const body = (
    <>
      {/* Custom Search Bar (Split mode or Android) */}
      {!useNativeIosSearchBar ? (
        <>
          <View
            style={[
              styles.searchContainer,
              { backgroundColor: colors.card, borderBottomColor: colors.divider },
            ]}
          >
            <View style={[styles.searchBox, { backgroundColor: colors.surface2 }]}>
              <Ionicons name="search" size={16} color={colors.textTertiary} />
              <TextInput
                value={searchQuery}
                onChangeText={handleSearchChange}
                placeholder="搜索版块名称或标识（如 日常 / trade / dev）..."
                placeholderTextColor={colors.textTertiary}
                autoCapitalize="none"
                autoCorrect={false}
                returnKeyType="search"
                style={[styles.searchInput, { color: colors.textPrimary }]}
              />
              {searchQuery.length > 0 ? (
                <Pressable hitSlop={8} onPress={() => handleSearchChange('')}>
                  <Ionicons name="close-circle" size={16} color={colors.textTertiary} />
                </Pressable>
              ) : null}
            </View>
          </View>
          {filterHeader}
        </>
      ) : null}

      {isNodesLoading && allNodes.length === 0 ? (
        <EmptyState loading title="正在加载版块列表..." />
      ) : error && allNodes.length === 0 ? (
        <EmptyState
          icon="cloud-offline-outline"
          title="加载版块失败"
          description={error instanceof Error ? error.message : '请检查网络后重试'}
          actionLabel="重试"
          onAction={() => void refetch()}
        />
      ) : (
        <View style={styles.splitContainer}>
          <LegendList
            ref={nodesListRef}
            style={styles.splitContainer}
            data={visibleNodes}
            extraData={activeSelectedNode}
            keyExtractor={(item) => item.name}
            estimatedItemSize={64}
            recycleItems
            onLayout={(event) => {
              if (
                canSyncTabBarScroll &&
                !hasSyncedLayoutRef.current &&
                event.nativeEvent.layout.height > 0
              ) {
                hasSyncedLayoutRef.current = true;
                scheduleTabBarScrollSync({ force: true });
              }
            }}
            contentInsetAdjustmentBehavior={isSplitPrimary ? 'never' : 'automatic'}
            keyboardDismissMode="on-drag"
            contentContainerStyle={[
              styles.listContent,
              { paddingBottom: insets.bottom + spacing.xl },
            ]}
            refreshControl={refreshControl}
            onEndReached={handleLoadMore}
            onEndReachedThreshold={0.4}
            ListHeaderComponent={listHeaderComponent}
            ListFooterComponent={
              <ListFooter
                isLoadingMore={false}
                hasMore={hasMoreNodes}
                hasItems={visibleNodes.length > 0}
                endLabel="已显示全部版块"
              />
            }
            renderItem={({ item }) => (
              <NodeRow
                node={item}
                selected={activeSelectedNode === item.name}
                onPress={handleOpenNode}
              />
            )}
            ListEmptyComponent={
              <EmptyState
                icon="search-outline"
                title="未找到匹配的版块"
                description={
                  trimmedQuery.length > 0
                    ? `没有找到包含「${searchQuery.trim()}」的版块`
                    : '该分组下暂无版块'
                }
              />
            }
          />
          <RefreshFeedbackPill
            refreshing={refreshing}
            feedback={feedback}
            onHidden={clearFeedback}
          />
        </View>
      )}
    </>
  );

  if (isSplitPrimary) {
    return (
      <View style={[styles.splitContainer, { backgroundColor: colors.canvas }]}>
        <View
          style={[
            styles.splitHeader,
            {
              backgroundColor: colors.card,
              borderBottomColor: colors.divider,
            },
          ]}
        >
          <View style={styles.splitHeaderRow}>
            <Text style={[typography.navTitle, { color: colors.textPrimary }]}>节点</Text>
            {displayedNodes.length > 0 ? (
              <Text style={[typography.metadata, { color: colors.textTertiary }]}>
                {displayedNodes.length} 个版块
              </Text>
            ) : null}
          </View>
        </View>
        {body}
      </View>
    );
  }

  return (
    <SafeScreen>
      <Stack.Screen options={getIosNativeFormScreenOptions('节点', colors.isDark)} />
      {useNativeIosSearchBar ? (
        <Stack.SearchBar
          placeholder="搜索版块名称或标识（如 日常 / trade / dev）"
          cancelButtonText="取消"
          autoCapitalize="none"
          obscureBackground={false}
          hideWhenScrolling={false}
          onChangeText={(event) => {
            handleSearchChange(event.nativeEvent.text);
          }}
          onCancelButtonPress={() => {
            handleSearchChange('');
          }}
        />
      ) : null}
      {body}
    </SafeScreen>
  );
}

const styles = StyleSheet.create({
  splitContainer: {
    flex: 1,
  },
  splitHeader: {
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  splitHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: 44,
    paddingHorizontal: spacing.lg,
  },
  searchContainer: {
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  searchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    height: 36,
    borderRadius: radius.pill,
    paddingHorizontal: spacing.md,
  },
  searchInput: {
    flex: 1,
    fontSize: 14,
    paddingVertical: 0,
  },
  listContent: {
    paddingBottom: spacing.xl,
  },
  historyStripSection: {
    paddingTop: spacing.sm,
    paddingBottom: spacing.md,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  historyStripHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.lg,
    marginBottom: spacing.sm,
  },
  historyStripTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  historyStripClearBtn: {
    paddingVertical: 2,
    paddingHorizontal: 4,
  },
  historyStripScroll: {
    paddingHorizontal: spacing.lg,
    gap: spacing.sm,
  },
  historyChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    height: 32,
    paddingLeft: 6,
    paddingRight: 11,
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    maxWidth: 168,
  },
  historyChipAvatar: {
    width: 20,
    height: 20,
    borderRadius: 10,
  },
  historyChipAvatarPlaceholder: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  historyChipAvatarLetter: {
    fontSize: 11,
    fontWeight: '700',
  },
  historyChipLabel: {
    fontSize: 13,
    fontWeight: '500',
    flexShrink: 1,
  },
});
