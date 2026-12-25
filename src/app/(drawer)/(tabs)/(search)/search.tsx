import Ionicons from '@react-native-vector-icons/ionicons';
import { LegendList, type LegendListRef } from '@legendapp/list/react-native';
import { useQueryClient } from '@tanstack/react-query';
import * as Haptics from 'expo-haptics';
import { Image } from 'expo-image';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Keyboard,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import type { SearchBarCommands } from 'react-native-screens';

import {
  HOT_LIST_KINDS,
  HOT_LIST_META_MAP,
  queryKeys,
  topics as topicsApi,
  useAllNodes,
  useHotList,
  useSearchTopics,
  type HotListKind,
  type HotListTopicItem,
  type NodeSummary,
  type TopicSummary,
} from '@/api';
import { EmptyState } from '@/components/EmptyState';
import { FilterPills, type FilterPillOption } from '@/components/FilterPills';
import { MemberSearchResults } from '@/components/search/MemberSearchResults';
import { TopicLinkResultRow } from '@/components/search/TopicLinkResultRow';
import { ListFooter } from '@/components/ListFooter';
import { NodeRow } from '@/components/NodeRow';
import { RefreshFeedbackPill } from '@/components/RefreshFeedbackPill';
import { SafeScreen } from '@/components/SafeScreen';
import { getIosNativeFormScreenOptions } from '@/components/settings/SettingsRows';
import { SplitLayout } from '@/components/SplitLayout';
import { SplitTopicPane } from '@/components/SplitTopicPane';
import { TopicCard } from '@/components/TopicCard';
import { TopicListSkeleton } from '@/components/TopicListSkeleton';
import { usePullToRefresh } from '@/hooks/usePullToRefresh';
import { useSplitOwnerKey, useSplitTopicPane } from '@/hooks/useSplitTopicPane';
import { useAuth } from '@/store/AuthProvider';
import { useModeration } from '@/store/ModerationProvider';
import { getScopedPrefItem, setScopedPrefItem, STORAGE_KEYS } from '@/store/storage';
import { useAppTheme } from '@/theme/ThemeProvider';
import { radius, spacing, typography } from '@/theme/tokens';
import { isChallengeRequiredError, openChallengeVerificationPage } from '@/utils/challengeRecovery';
import { formatCount } from '@/utils/format';
import { subscribeTabRetap } from '@/utils/homeTabRetapBus';
import { extractQueryDataIds } from '@/utils/refreshResult';
import { getSearchTopicLinkTarget, type SearchTopicLinkTarget } from '@/utils/searchTopicLink';
import { getSplitLeftPaneWidth, LIST_SPLIT_PANE_WIDTH } from '@/utils/splitLayout';
import { scheduleTabBarScrollSync } from '@/utils/tabBarScrollSync';
import { useHasVisitedScreen } from '@/hooks/useHasVisitedScreen';

type SearchScope = 'topics' | 'nodes' | 'users';

const SEARCH_SCOPES: FilterPillOption[] = [
  { key: 'topics', label: '主题' },
  { key: 'nodes', label: '节点' },
  { key: 'users', label: '用户' },
];

const MAX_HISTORY = 12;
const HOT_NODES_LIMIT = 8;
const HOT_TOPICS_LIMIT = 8;
const NODES_PAGE_SIZE = 30;

function extractTopicId(query: string): number {
  const trimmed = query.trim();
  if (/^\d{1,10}$/.test(trimmed)) {
    return Number(trimmed);
  }
  const urlMatch = trimmed.match(
    /(?:nodeseek\.com\/post[-/]|v2ex\.com\/t\/|^\/?post[-/]|^\/?t\/|^#)(\d{1,10})/i,
  );
  return urlMatch ? Number(urlMatch[1]) : 0;
}

export default function SearchScreen() {
  const { colors, viewMode } = useAppTheme();
  const { accountKey, isHydrated } = useAuth();
  const { isFocused, hasVisited } = useHasVisitedScreen();
  const { isUserBlocked, isTopicHidden, isTitleBlocked } = useModeration();
  const splitPane = useSplitTopicPane(useSplitOwnerKey('search'));
  const searchBarRef = useRef<SearchBarCommands | null>(null);
  const discoveryScrollRef = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const searchListRef = useRef<LegendListRef | null>(null);

  useEffect(() => {
    if (Platform.OS === 'ios') return;
    return subscribeTabRetap('search', () => {
      discoveryScrollRef.current?.scrollTo({ y: 0, animated: true });
      searchListRef.current?.scrollToOffset({ offset: 0, animated: true });
    });
  }, []);
  const [inputText, setInputText] = useState('');
  const [submittedQuery, setSubmittedQuery] = useState('');
  const [scope, setScope] = useState<SearchScope>('topics');
  const [history, setHistory] = useState<string[]>([]);
  const [visibleNodeCount, setVisibleNodeCount] = useState(NODES_PAGE_SIZE);
  const [keyboardHeight, setKeyboardHeight] = useState(0);
  const [hotKind, setHotKind] = useState<HotListKind>('daily');
  const queryClient = useQueryClient();

  // 深链 / 快捷指令传入的关键词（nodedock://search?q=xxx）。渲染期间同步，避免在 effect 里 setState。
  const { q: deepLinkQuery } = useLocalSearchParams<{ q?: string }>();
  const [appliedDeepLinkQuery, setAppliedDeepLinkQuery] = useState<string | undefined>(undefined);
  if (typeof deepLinkQuery === 'string' && deepLinkQuery !== appliedDeepLinkQuery) {
    setAppliedDeepLinkQuery(deepLinkQuery);
    const trimmedDeepLink = deepLinkQuery.trim();
    if (trimmedDeepLink) {
      setInputText(trimmedDeepLink);
      setSubmittedQuery(trimmedDeepLink);
    }
  }
  useEffect(() => {
    if (appliedDeepLinkQuery?.trim()) {
      searchBarRef.current?.setText(appliedDeepLinkQuery.trim());
    }
  }, [appliedDeepLinkQuery]);

  // Track keyboard height purely for bottom padding — avoid iOS automaticallyAdjustKeyboardInsets,
  // which can auto-scroll contentOffset down when a native UISearchBar outside the ScrollView focuses.
  useEffect(() => {
    const showEvent = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvent = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';
    const showSub = Keyboard.addListener(showEvent, (event) => {
      setKeyboardHeight(event.endCoordinates?.height ?? 0);
    });
    const hideSub = Keyboard.addListener(hideEvent, () => {
      setKeyboardHeight(0);
    });
    return () => {
      showSub.remove();
      hideSub.remove();
    };
  }, []);

  // Load persisted search history scoped to current account
  useEffect(() => {
    if (!isHydrated) return;
    let active = true;
    (async () => {
      const raw = await getScopedPrefItem(STORAGE_KEYS.SEARCH_HISTORY, accountKey);
      if (!active) return;
      if (!raw) {
        setHistory([]);
        return;
      }
      try {
        const parsed = JSON.parse(raw) as unknown;
        if (Array.isArray(parsed)) {
          setHistory(parsed.filter((item): item is string => typeof item === 'string'));
        } else {
          setHistory([]);
        }
      } catch {
        setHistory([]);
      }
    })();
    return () => {
      active = false;
    };
  }, [accountKey, isHydrated]);

  const persistHistory = useCallback(
    (next: string[]) => {
      setHistory(next);
      void setScopedPrefItem(STORAGE_KEYS.SEARCH_HISTORY, accountKey, JSON.stringify(next));
    },
    [accountKey],
  );

  const recordSearch = useCallback(
    (term: string) => {
      const trimmed = term.trim();
      if (!trimmed) return;
      setSubmittedQuery(trimmed);
      setVisibleNodeCount(NODES_PAGE_SIZE);
      setHistory((prev) => {
        const next = [trimmed, ...prev.filter((item) => item !== trimmed)].slice(0, MAX_HISTORY);
        void setScopedPrefItem(STORAGE_KEYS.SEARCH_HISTORY, accountKey, JSON.stringify(next));
        return next;
      });
    },
    [accountKey],
  );

  // Debounce live typing so users get responsive results even before tapping keyboard Search
  useEffect(() => {
    const trimmed = inputText.trim();
    if (!trimmed) {
      return;
    }
    const timer = setTimeout(() => {
      setSubmittedQuery(trimmed);
    }, 350);
    return () => clearTimeout(timer);
  }, [inputText]);

  const activeQuery = inputText.trim() ? submittedQuery.trim() : '';
  const directTopicId = useMemo(() => extractTopicId(activeQuery), [activeQuery]);
  const searchSurfaceKey = activeQuery.length === 0 ? 'discovery' : scope;

  useEffect(() => {
    if (!isFocused) return;
    scheduleTabBarScrollSync({ force: true });
  }, [isFocused, searchSurfaceKey]);
  // 搜索框里是 NodeSeek 帖子链接时，结果最上方给出「打开帖子」入口；按输入内容即时判断
  const linkTarget = useMemo(() => getSearchTopicLinkTarget(inputText), [inputText]);

  const { openTopic, selectedTopicId } = splitPane;
  const openLinkTarget = useCallback(
    (target: SearchTopicLinkTarget) => {
      void Haptics.selectionAsync();
      Keyboard.dismiss();
      // 双栏时在右栏打开（带楼层则定位）；单栏时照旧推入帖子页
      openTopic(target.topicId, { floor: target.floor });
    },
    [openTopic],
  );

  const {
    data: topicsData,
    isLoading: isLoadingTopics,
    isRefetching: isRefetchingTopics,
    isFetchingNextPage: isFetchingMoreTopics,
    hasNextPage: hasMoreTopics,
    error: topicsError,
    refetch: refetchTopics,
    fetchNextPage: fetchMoreTopics,
  } = useSearchTopics(scope === 'topics' ? activeQuery : '');

  const {
    data: allNodesData,
    isLoading: isLoadingNodes,
    error: nodesError,
    refetch: refetchNodes,
  } = useAllNodes(hasVisited);
  const allNodes = useMemo(() => allNodesData ?? [], [allNodesData]);

  const {
    data: hotListSnapshot,
    isLoading: isLoadingHotTopics,
    error: hotTopicsError,
    refetch: refetchHotTopics,
  } = useHotList(hotKind, hasVisited && activeQuery.length === 0);

  const showNodesLoading = !hasVisited || isLoadingNodes || (!allNodesData && !nodesError);
  const showHotTopicsLoading =
    !hasVisited || isLoadingHotTopics || (!hotListSnapshot && !hotTopicsError);

  const hotNodes = useMemo<NodeSummary[]>(() => allNodes.slice(0, HOT_NODES_LIMIT), [allNodes]);

  const hotTopics = useMemo<HotListTopicItem[]>(() => {
    const items = hotListSnapshot?.items ?? [];
    const seen = new Set<number>();
    return items
      .filter((item) => {
        if (seen.has(item.id)) return false;
        if (isTopicHidden(item.id)) return false;
        if (isUserBlocked(item.member?.username)) return false;
        if (isTitleBlocked(item.title)) return false;
        seen.add(item.id);
        return true;
      })
      .slice(0, HOT_TOPICS_LIMIT);
  }, [hotListSnapshot, isTopicHidden, isUserBlocked, isTitleBlocked]);

  const totalHotCount = hotListSnapshot?.items.length ?? 0;

  const topics = useMemo<TopicSummary[]>(() => {
    const all = topicsData?.pages.flatMap((p) => p.items) ?? [];
    const seen = new Set<number>();
    return all.filter((item) => {
      if (seen.has(item.id)) return false;
      if (isTopicHidden(item.id)) return false;
      if (isUserBlocked(item.member?.username)) return false;
      if (isTitleBlocked(item.title)) return false;
      seen.add(item.id);
      return true;
    });
  }, [topicsData, isTopicHidden, isUserBlocked, isTitleBlocked]);

  const matchedNodes = useMemo<NodeSummary[]>(() => {
    if (!activeQuery) return [];
    const lower = activeQuery.toLowerCase();
    return allNodes.filter(
      (n) => n.title.toLowerCase().includes(lower) || n.name.toLowerCase().includes(lower),
    );
  }, [allNodes, activeQuery]);

  const visibleNodes = useMemo(
    () => matchedNodes.slice(0, visibleNodeCount),
    [matchedNodes, visibleNodeCount],
  );
  const hasMoreNodes = visibleNodes.length < matchedNodes.length;

  const handleOpenTopic = useCallback(
    (topic: TopicSummary | number) => {
      void Haptics.selectionAsync();
      openTopic(topic);
    },
    [openTopic],
  );

  const handleOpenNode = useCallback((nodeName: string) => {
    void Haptics.selectionAsync();
    router.push({ pathname: '/node/[name]', params: { name: nodeName } });
  }, []);

  const handleOpenMember = useCallback((username: string) => {
    void Haptics.selectionAsync();
    router.push({ pathname: '/member/[username]', params: { username } });
  }, []);

  const handleSelectChip = useCallback(
    (term: string) => {
      void Haptics.selectionAsync();
      setInputText(term);
      searchBarRef.current?.setText(term);
      recordSearch(term);
    },
    [recordSearch],
  );

  const handleSelectScope = useCallback((key: string) => {
    setScope(key as SearchScope);
    setVisibleNodeCount(NODES_PAGE_SIZE);
  }, []);

  const getRankColor = useCallback(
    (index: number) => {
      if (index === 0) return colors.brand;
      if (index === 1) return colors.accentWarm;
      if (index === 2) return colors.warning;
      return colors.textTertiary;
    },
    [colors.accentWarm, colors.brand, colors.textTertiary, colors.warning],
  );

  const bottomPadding = spacing.lg + keyboardHeight;

  const discoveryPullRefresh = usePullToRefresh({
    onRefresh: async () => {
      const refreshHot = topicsApi
        .hotList(hotKind, { userInitiated: true })
        .then((snap) => {
          queryClient.setQueryData(queryKeys.hotList(hotKind), snap);
          return snap;
        })
        .catch(() => refetchHotTopics());
      const [hotResult] = await Promise.allSettled([refreshHot, refetchNodes()]);
      return hotResult;
    },
    getItemIds: () => extractQueryDataIds(hotListSnapshot),
  });
  const nodesPullRefresh = usePullToRefresh({
    onRefresh: () => {
      setVisibleNodeCount(NODES_PAGE_SIZE);
      return refetchNodes();
    },
    getItemIds: () => extractQueryDataIds(allNodes),
  });
  const topicsPullRefresh = usePullToRefresh({
    onRefresh: () => refetchTopics(),
    getItemIds: () => extractQueryDataIds(topicsData),
  });
  const activePullRefresh =
    activeQuery.length === 0
      ? discoveryPullRefresh
      : scope === 'nodes'
        ? nodesPullRefresh
        : scope === 'users'
          ? null
          : topicsPullRefresh;

  const searchBody = (
    <View style={styles.discoveryScroll}>
      {activeQuery.length === 0 ? (
        <ScrollView
          ref={discoveryScrollRef}
          style={styles.discoveryScroll}
          contentContainerStyle={[styles.discoveryContent, { paddingBottom: bottomPadding }]}
          contentInsetAdjustmentBehavior="automatic"
          keyboardDismissMode="on-drag"
          keyboardShouldPersistTaps="handled"
          refreshControl={discoveryPullRefresh.refreshControl}
        >
          {/* 1. 最近搜索（优先置顶，横向单行滚动，避免挤占下方空间） */}
          {history.length > 0 ? (
            <View style={styles.section}>
              <View style={[styles.sectionHeaderRow, styles.sectionHeaderPadding]}>
                <View style={styles.sectionTitleGroup}>
                  <Ionicons name="time-outline" size={13} color={colors.textSecondary} />
                  <Text style={[styles.sectionTitle, { color: colors.textSecondary }]}>
                    最近搜索
                  </Text>
                </View>
                <Pressable
                  hitSlop={8}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    persistHistory([]);
                  }}
                >
                  <Text style={[typography.metadata, { color: colors.textTertiary }]}>清空</Text>
                </Pressable>
              </View>
              <ScrollView
                horizontal
                nestedScrollEnabled
                showsHorizontalScrollIndicator={false}
                contentInsetAdjustmentBehavior="never"
                automaticallyAdjustContentInsets={false}
                keyboardShouldPersistTaps="handled"
                contentContainerStyle={styles.historyScrollContent}
              >
                {history.map((term) => (
                  <Pressable
                    key={term}
                    onPress={() => handleSelectChip(term)}
                    style={({ pressed }) => [
                      styles.chip,
                      {
                        backgroundColor: pressed ? colors.surface2 : colors.card,
                        borderColor: colors.divider,
                      },
                    ]}
                  >
                    <Text
                      style={[styles.chipText, { color: colors.textPrimary }]}
                      numberOfLines={1}
                    >
                      {term}
                    </Text>
                  </Pressable>
                ))}
              </ScrollView>
            </View>
          ) : null}

          {/* 2. 热门节点（紧凑两行，键盘弹起时与热帖同屏完整可见） */}
          <View style={[styles.section, styles.sectionHorizontalPadding]}>
            <View style={styles.sectionHeaderRow}>
              <View style={styles.sectionTitleGroup}>
                <Ionicons name="grid-outline" size={13} color={colors.link} />
                <Text style={[styles.sectionTitle, { color: colors.textSecondary }]}>热门节点</Text>
              </View>
              <Pressable
                hitSlop={8}
                onPress={() => {
                  void Haptics.selectionAsync();
                  router.navigate('/nodes');
                }}
                style={styles.sectionActionRow}
              >
                <Text style={[typography.metadata, { color: colors.textTertiary }]}>全部</Text>
                <Ionicons name="chevron-forward" size={12} color={colors.textTertiary} />
              </Pressable>
            </View>

            {showNodesLoading && hotNodes.length === 0 ? (
              <View style={styles.inlineLoading}>
                <ActivityIndicator size="small" color={colors.brand} />
              </View>
            ) : (
              <View style={styles.chipWrap}>
                {hotNodes.map((node) => (
                  <Pressable
                    key={node.name}
                    onPress={() => handleOpenNode(node.name)}
                    style={({ pressed }) => [
                      styles.nodeChip,
                      {
                        backgroundColor: pressed ? colors.surface2 : colors.card,
                        borderColor: colors.divider,
                      },
                    ]}
                  >
                    {node.avatar ? (
                      <Image
                        source={{ uri: node.avatar }}
                        style={[styles.nodeAvatar, { backgroundColor: colors.surface2 }]}
                        contentFit="cover"
                        transition={120}
                      />
                    ) : (
                      <View
                        style={[
                          styles.nodeAvatarPlaceholder,
                          { backgroundColor: `${colors.link}1A` },
                        ]}
                      >
                        <Text style={[styles.nodeAvatarGlyph, { color: colors.link }]}>#</Text>
                      </View>
                    )}
                    <Text
                      style={[styles.chipText, { color: colors.textPrimary }]}
                      numberOfLines={1}
                    >
                      {node.title || node.name}
                    </Text>
                  </Pressable>
                ))}
              </View>
            )}
          </View>

          {/* 3. 社区热榜（支持实时 / 日榜 / 周榜三档切换 + 完整榜单跳转） */}
          <View style={[styles.section, styles.sectionHorizontalPadding]}>
            <View style={styles.sectionHeaderRow}>
              <View style={styles.hotHeaderLeft}>
                <View style={styles.sectionTitleGroup}>
                  <Ionicons name="flame" size={13} color={colors.brand} />
                  <Text style={[styles.sectionTitle, { color: colors.textSecondary }]}>
                    社区热榜
                  </Text>
                </View>

                <View style={[styles.hotKindSegment, { backgroundColor: colors.surface2 }]}>
                  {HOT_LIST_KINDS.map((meta) => {
                    const active = hotKind === meta.kind;
                    return (
                      <Pressable
                        key={meta.kind}
                        hitSlop={4}
                        onPress={() => {
                          if (active) return;
                          void Haptics.selectionAsync();
                          setHotKind(meta.kind);
                        }}
                        style={[
                          styles.hotKindPill,
                          active && [styles.hotKindPillActive, { backgroundColor: colors.card }],
                        ]}
                      >
                        <Text
                          style={[
                            styles.hotKindText,
                            { color: active ? colors.brand : colors.textSecondary },
                            active && styles.hotKindTextActive,
                          ]}
                          maxFontSizeMultiplier={1.2}
                        >
                          {meta.shortLabel}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              </View>

              <Pressable
                hitSlop={8}
                onPress={() => {
                  void Haptics.selectionAsync();
                  router.push({ pathname: '/hot-list', params: { kind: hotKind } });
                }}
                style={styles.sectionActionRow}
              >
                <Text style={[typography.metadata, { color: colors.textTertiary }]}>完整榜单</Text>
                <Ionicons name="chevron-forward" size={12} color={colors.textTertiary} />
              </Pressable>
            </View>

            {showHotTopicsLoading && hotTopics.length === 0 ? (
              <View
                style={[
                  styles.hotCard,
                  styles.inlineLoadingCard,
                  { backgroundColor: colors.card, borderColor: colors.divider },
                ]}
              >
                <ActivityIndicator size="small" color={colors.brand} />
              </View>
            ) : hotTopics.length > 0 ? (
              <View
                style={[
                  styles.hotCard,
                  { backgroundColor: colors.card, borderColor: colors.divider },
                ]}
              >
                {hotTopics.map((topic, index) => (
                  <Pressable
                    key={topic.id}
                    onPress={() => handleOpenTopic(topic)}
                    style={({ pressed }) => [
                      styles.hotTopicRow,
                      (index < hotTopics.length - 1 || totalHotCount > hotTopics.length) && {
                        borderBottomWidth: StyleSheet.hairlineWidth,
                        borderBottomColor: colors.divider,
                      },
                      {
                        backgroundColor: pressed
                          ? colors.surface2
                          : selectedTopicId === topic.id
                            ? `${colors.brand}12`
                            : colors.card,
                      },
                    ]}
                  >
                    <Text
                      style={[styles.hotRank, { color: getRankColor(index) }]}
                      maxFontSizeMultiplier={1.35}
                    >
                      {index + 1}
                    </Text>
                    <Text
                      style={[styles.hotTopicTitle, { color: colors.textPrimary }]}
                      numberOfLines={1}
                    >
                      {topic.title}
                    </Text>
                    {topic.node?.title ? (
                      <View style={[styles.hotNodeBadge, { backgroundColor: colors.surface2 }]}>
                        <Text
                          style={[styles.hotNodeBadgeText, { color: colors.textSecondary }]}
                          numberOfLines={1}
                          maxFontSizeMultiplier={1.2}
                        >
                          {topic.node.title}
                        </Text>
                      </View>
                    ) : null}
                    <Text
                      style={[styles.hotReplies, { color: colors.textTertiary }]}
                      maxFontSizeMultiplier={1.35}
                    >
                      {formatCount(topic.replies)}
                    </Text>
                  </Pressable>
                ))}

                {totalHotCount > hotTopics.length ? (
                  <Pressable
                    onPress={() => {
                      void Haptics.selectionAsync();
                      router.push({ pathname: '/hot-list', params: { kind: hotKind } });
                    }}
                    style={({ pressed }) => [
                      styles.hotMoreFooter,
                      { backgroundColor: pressed ? colors.surface2 : colors.card },
                    ]}
                  >
                    <Text style={[styles.hotMoreText, { color: colors.brand }]}>
                      查看全部 {totalHotCount} 条{HOT_LIST_META_MAP[hotKind].title}
                    </Text>
                    <Ionicons name="chevron-forward" size={13} color={colors.brand} />
                  </Pressable>
                ) : null}
              </View>
            ) : null}
          </View>
        </ScrollView>
      ) : scope === 'users' ? (
        <MemberSearchResults
          query={activeQuery}
          bottomPadding={bottomPadding}
          header={
            <View>
              <FilterPills
                options={SEARCH_SCOPES}
                selectedKey={scope}
                onSelect={handleSelectScope}
                equalDistribution
              />
              {linkTarget ? (
                <TopicLinkResultRow target={linkTarget} onPress={openLinkTarget} />
              ) : null}
            </View>
          }
        />
      ) : scope === 'nodes' ? (
        <LegendList
          ref={searchListRef}
          data={visibleNodes}
          keyExtractor={(item) => item.name}
          estimatedItemSize={64}
          recycleItems
          contentInsetAdjustmentBehavior="automatic"
          keyboardDismissMode="on-drag"
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={[styles.listContent, { paddingBottom: bottomPadding }]}
          ListHeaderComponent={
            <View>
              <FilterPills
                options={SEARCH_SCOPES}
                selectedKey={scope}
                onSelect={handleSelectScope}
                equalDistribution
              />
              {linkTarget ? (
                <TopicLinkResultRow target={linkTarget} onPress={openLinkTarget} />
              ) : null}
            </View>
          }
          refreshControl={nodesPullRefresh.refreshControl}
          renderItem={({ item }) => (
            <NodeRow node={item} onPress={(node) => handleOpenNode(node.name)} />
          )}
          onEndReached={() => {
            if (hasMoreNodes) {
              setVisibleNodeCount((prev) => prev + NODES_PAGE_SIZE);
            }
          }}
          onEndReachedThreshold={0.4}
          ListEmptyComponent={
            showNodesLoading ? (
              <EmptyState loading align="top" title="正在加载节点..." />
            ) : (
              <EmptyState
                align="top"
                icon="albums-outline"
                title="未找到相关节点"
                description={`没有匹配「${activeQuery}」的节点`}
              />
            )
          }
          ListFooterComponent={
            <ListFooter
              isLoadingMore={false}
              hasMore={hasMoreNodes}
              hasItems={visibleNodes.length > 0}
              endLabel="已加载全部匹配节点"
            />
          }
        />
      ) : (
        <LegendList
          ref={searchListRef}
          data={topics}
          extraData={selectedTopicId}
          keyExtractor={(item) => String(item.id)}
          estimatedItemSize={120}
          recycleItems
          contentInsetAdjustmentBehavior="automatic"
          keyboardDismissMode="on-drag"
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={[
            viewMode === 'card' ? styles.cardListContent : styles.classicListContent,
            { paddingBottom: bottomPadding },
          ]}
          ListHeaderComponent={
            <View>
              <FilterPills
                options={SEARCH_SCOPES}
                selectedKey={scope}
                onSelect={handleSelectScope}
                equalDistribution
              />
              {linkTarget ? (
                <TopicLinkResultRow target={linkTarget} onPress={openLinkTarget} />
              ) : directTopicId > 0 ? (
                <Pressable
                  onPress={() => handleOpenTopic(directTopicId)}
                  style={({ pressed }) => [
                    styles.memberShortcut,
                    {
                      backgroundColor: pressed ? colors.surface2 : colors.card,
                      borderBottomColor: colors.divider,
                    },
                  ]}
                >
                  <Ionicons name="document-text-outline" size={20} color={colors.brand} />
                  <Text
                    style={[typography.body, { color: colors.textPrimary, flex: 1 }]}
                    numberOfLines={1}
                  >
                    查看主题 #{directTopicId}
                  </Text>
                  <Ionicons name="chevron-forward" size={15} color={colors.textTertiary} />
                </Pressable>
              ) : null}
            </View>
          }
          refreshControl={topicsPullRefresh.refreshControl}
          renderItem={({ item }) => (
            <TopicCard
              topic={item}
              selected={selectedTopicId === item.id}
              onPress={handleOpenTopic}
              onPressNode={handleOpenNode}
              onPressMember={handleOpenMember}
            />
          )}
          onEndReached={() => {
            if (hasMoreTopics && !isFetchingMoreTopics && !isRefetchingTopics && !topicsError) {
              void fetchMoreTopics({ cancelRefetch: false });
            }
          }}
          onEndReachedThreshold={0.8}
          ListEmptyComponent={
            isLoadingTopics || isRefetchingTopics ? (
              <TopicListSkeleton count={6} />
            ) : topicsError ? (
              <EmptyState
                align="top"
                icon="cloud-offline-outline"
                title="搜索失败"
                description={topicsError instanceof Error ? topicsError.message : '请稍后重试'}
                actionLabel={isChallengeRequiredError(topicsError) ? '打开网页完成验证' : '重试'}
                onAction={
                  isChallengeRequiredError(topicsError)
                    ? () => openChallengeVerificationPage('/')
                    : () => void refetchTopics()
                }
                secondaryActionLabel={isChallengeRequiredError(topicsError) ? '重试' : undefined}
                onSecondaryAction={
                  isChallengeRequiredError(topicsError) ? () => void refetchTopics() : undefined
                }
              />
            ) : (
              <EmptyState
                align="top"
                icon="search-outline"
                title="未找到相关主题"
                description="试试更换关键词，或切换到「节点」查找"
              />
            )
          }
          ListFooterComponent={
            <ListFooter
              isLoadingMore={isFetchingMoreTopics}
              hasMore={Boolean(hasMoreTopics) && !topicsError}
              hasItems={topics.length > 0}
              actionLabel={topicsError ? '加载失败，点击重试' : undefined}
              onAction={() => void refetchTopics()}
              endLabel="已加载全部搜索结果"
            />
          }
        />
      )}
      {activePullRefresh ? (
        <RefreshFeedbackPill
          refreshing={activePullRefresh.refreshing}
          feedback={activePullRefresh.feedback}
          onHidden={activePullRefresh.clearFeedback}
        />
      ) : null}
    </View>
  );

  return (
    <SafeScreen>
      <Stack.Screen options={getIosNativeFormScreenOptions('搜索', colors.isDark)} />
      <Stack.SearchBar
        ref={searchBarRef}
        placeholder="搜索主题、帖子 ID、节点或用户"
        cancelButtonText="取消"
        autoCapitalize="none"
        obscureBackground={false}
        hideWhenScrolling={false}
        onChangeText={(event) => {
          const text = event.nativeEvent.text;
          setInputText(text);
          if (!text.trim()) {
            setSubmittedQuery('');
          }
          setVisibleNodeCount(NODES_PAGE_SIZE);
        }}
        onSearchButtonPress={(event) => {
          const text = event.nativeEvent.text;
          const target = getSearchTopicLinkTarget(text);
          if (target) {
            // 帖子链接：直接打开帖子，不搜索，也不写入搜索历史
            setInputText(text);
            openLinkTarget(target);
            return;
          }
          setInputText(text);
          recordSearch(text);
        }}
        onCancelButtonPress={() => {
          setInputText('');
          setSubmittedQuery('');
          setVisibleNodeCount(NODES_PAGE_SIZE);
        }}
      />

      {splitPane.isSplitMode ? (
        <SplitLayout
          leftWidth={getSplitLeftPaneWidth(splitPane.width, LIST_SPLIT_PANE_WIDTH)}
          left={searchBody}
          right={<SplitTopicPane selection={splitPane.selection} placeholder="search" />}
        />
      ) : (
        searchBody
      )}
    </SafeScreen>
  );
}

const styles = StyleSheet.create({
  discoveryScroll: {
    flex: 1,
  },
  discoveryContent: {
    paddingTop: spacing.sm,
    gap: 12,
  },
  section: {
    gap: 6,
  },
  sectionHorizontalPadding: {
    paddingHorizontal: spacing.lg,
  },
  sectionHeaderPadding: {
    paddingHorizontal: spacing.lg,
  },
  sectionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  sectionTitleGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  sectionTitle: {
    fontSize: 12,
    fontWeight: '600',
    lineHeight: 16,
  },
  sectionActionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
  },
  historyScrollContent: {
    paddingHorizontal: spacing.lg,
    gap: 6,
  },
  chipWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 11,
    paddingVertical: 5,
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
  },
  nodeChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingLeft: 5,
    paddingRight: 10,
    paddingVertical: 4,
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
  },
  nodeAvatar: {
    width: 16,
    height: 16,
    borderRadius: 8,
  },
  nodeAvatarPlaceholder: {
    width: 16,
    height: 16,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  nodeAvatarGlyph: {
    fontSize: 10,
    fontWeight: '700',
  },
  chipText: {
    fontSize: 12.5,
    lineHeight: 17,
  },
  inlineLoading: {
    paddingVertical: spacing.sm,
    alignItems: 'center',
  },
  inlineLoadingCard: {
    paddingVertical: spacing.lg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  hotCard: {
    borderRadius: radius.card,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
  },
  hotTopicRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 11,
    paddingVertical: 8,
  },
  hotRank: {
    width: 16,
    fontSize: 12.5,
    fontWeight: '700',
    textAlign: 'center',
    fontVariant: ['tabular-nums'],
  },
  hotTopicTitle: {
    flex: 1,
    fontSize: 13.5,
    fontWeight: '400',
    lineHeight: 18,
  },
  hotReplies: {
    fontSize: 11.5,
    fontVariant: ['tabular-nums'],
    minWidth: 22,
    textAlign: 'right',
  },
  hotHeaderLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  hotKindSegment: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 2,
    borderRadius: 7,
    gap: 1,
  },
  hotKindPill: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 5.5,
  },
  hotKindPillActive: {
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.08,
    shadowRadius: 1.5,
  },
  hotKindText: {
    fontSize: 11,
    lineHeight: 14,
  },
  hotKindTextActive: {
    fontWeight: '600',
  },
  hotNodeBadge: {
    paddingHorizontal: 5,
    paddingVertical: 1.5,
    borderRadius: 4,
    maxWidth: 46,
  },
  hotNodeBadgeText: {
    fontSize: 10,
    lineHeight: 13,
  },
  hotMoreFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 3,
    paddingVertical: 8.5,
  },
  hotMoreText: {
    fontSize: 12.5,
    fontWeight: '500',
  },
  memberShortcut: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    borderBottomWidth: StyleSheet.hairlineWidth,
    marginBottom: spacing.xs,
  },
  cardListContent: {
    paddingBottom: spacing.xl,
  },
  classicListContent: {
    paddingBottom: spacing.xl,
  },
  listContent: {
    paddingBottom: spacing.xl,
  },
});
