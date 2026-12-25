import Ionicons from '@react-native-vector-icons/ionicons';
import { LegendList } from '@legendapp/list/react-native';
import { useQueryClient } from '@tanstack/react-query';
import * as Haptics from 'expo-haptics';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import React, { useCallback, useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import {
  HOT_LIST_KINDS,
  HOT_LIST_META_MAP,
  queryKeys,
  topics,
  useHotList,
  type HotListKind,
  type HotListTopicItem,
} from '@/api';
import { AvatarImage } from '@/components/AvatarImage';
import { EmptyState } from '@/components/EmptyState';
import { NativeSegmentedControl, type SegmentOption } from '@/components/NativeSegmentedControl';
import { RefreshFeedbackPill } from '@/components/RefreshFeedbackPill';
import { SafeScreen } from '@/components/SafeScreen';
import { getIosNativeFormScreenOptions } from '@/components/settings/SettingsRows';
import { SplitLayout } from '@/components/SplitLayout';
import { SplitTopicPane } from '@/components/SplitTopicPane';
import { TopicListSkeleton } from '@/components/TopicListSkeleton';
import { usePullToRefresh } from '@/hooks/usePullToRefresh';
import { useSplitOwnerKey, useSplitTopicPane } from '@/hooks/useSplitTopicPane';
import { useModeration } from '@/store/ModerationProvider';
import { useAppTheme } from '@/theme/ThemeProvider';
import { radius, spacing, typography } from '@/theme/tokens';
import { formatCount, formatRelativeTime } from '@/utils/format';
import { extractQueryDataIds } from '@/utils/refreshResult';
import { getSplitLeftPaneWidth, LIST_SPLIT_PANE_WIDTH } from '@/utils/splitLayout';

const SEGMENT_OPTIONS: readonly SegmentOption<HotListKind>[] = HOT_LIST_KINDS.map((item) => ({
  key: item.kind,
  label: item.title,
}));

function parseInitialKind(raw?: string): HotListKind {
  if (raw === 'realtime' || raw === 'daily' || raw === 'weekly') {
    return raw;
  }
  return 'daily';
}

function formatHotScore(score: number): string {
  if (!Number.isFinite(score) || score <= 0) return '0';
  if (score >= 10000) return `${(score / 1000).toFixed(1)}k`;
  if (score >= 100) return String(Math.round(score));
  return score.toFixed(0);
}

export default function HotListScreen() {
  const { kind: routeKind } = useLocalSearchParams<{ kind?: string }>();
  const [activeKind, setActiveKind] = useState<HotListKind>(() => parseInitialKind(routeKind));
  const { colors, typography: scaledTypography } = useAppTheme();
  const { isUserBlocked, isTopicHidden, isTitleBlocked } = useModeration();
  const insets = useSafeAreaInsets();
  const queryClient = useQueryClient();
  const splitPane = useSplitTopicPane(useSplitOwnerKey('hot-list'));
  const { openTopic, selectedTopicId } = splitPane;

  const { data: snapshot, isLoading, isRefetching, error, refetch } = useHotList(activeKind);

  const visibleItems = useMemo<HotListTopicItem[]>(() => {
    const raw = snapshot?.items ?? [];
    return raw.filter((item) => {
      if (isTopicHidden(item.id)) return false;
      if (isUserBlocked(item.member?.username)) return false;
      if (isTitleBlocked(item.title)) return false;
      return true;
    });
  }, [snapshot, isTopicHidden, isUserBlocked, isTitleBlocked]);

  const handleManualRefresh = useCallback(async () => {
    try {
      const fresh = await topics.hotList(activeKind, { userInitiated: true });
      queryClient.setQueryData(queryKeys.hotList(activeKind), fresh);
      return fresh;
    } catch {
      return refetch();
    }
  }, [activeKind, queryClient, refetch]);

  const pullToRefresh = usePullToRefresh({
    onRefresh: handleManualRefresh,
    getItemIds: () => extractQueryDataIds(snapshot),
  });

  const handleOpenTopic = useCallback(
    (topic: HotListTopicItem) => {
      void Haptics.selectionAsync();
      openTopic(topic);
    },
    [openTopic],
  );

  const handleOpenNode = useCallback((nodeName: string) => {
    void Haptics.selectionAsync();
    router.push({ pathname: '/node/[name]', params: { name: nodeName } });
  }, []);

  const getRankBadgeStyle = useCallback(
    (rank: number) => {
      if (rank === 1) {
        return { textColor: colors.brand, bgColor: `${colors.brand}18` };
      }
      if (rank === 2) {
        return { textColor: colors.accentWarm, bgColor: `${colors.accentWarm}18` };
      }
      if (rank === 3) {
        return { textColor: colors.warning, bgColor: `${colors.warning}18` };
      }
      return { textColor: colors.textTertiary, bgColor: 'transparent' };
    },
    [colors.accentWarm, colors.brand, colors.textTertiary, colors.warning],
  );

  const kindMeta = HOT_LIST_META_MAP[activeKind];
  const updatedTimeLabel = snapshot?.updatedAt ? formatRelativeTime(snapshot.updatedAt) : '';

  const listHeader = (
    <View style={styles.headerBlock}>
      <NativeSegmentedControl
        options={SEGMENT_OPTIONS}
        value={activeKind}
        onChange={(next) => {
          void Haptics.selectionAsync();
          setActiveKind(next);
        }}
        accessibilityLabel="切换热榜时间范围"
      />
      <View style={styles.metaHintRow}>
        <Text style={[typography.metadata, { color: colors.textSecondary }]}>
          {kindMeta.rangeDescription}
          {snapshot?.source === 'fallback' ? ' · 本地活跃热度兜底' : ''}
        </Text>
        {updatedTimeLabel ? (
          <Text style={[typography.metadata, { color: colors.textTertiary }]}>
            更新于 {updatedTimeLabel}
          </Text>
        ) : null}
      </View>
    </View>
  );

  const listPane = (
    <View style={styles.paneContainer}>
      <LegendList
        data={visibleItems}
        extraData={selectedTopicId}
        keyExtractor={(item) => `${activeKind}-${item.id}`}
        estimatedItemSize={106}
        recycleItems
        contentInsetAdjustmentBehavior="automatic"
        style={{ backgroundColor: colors.canvas }}
        contentContainerStyle={[styles.listContent, { paddingBottom: insets.bottom + spacing.xl }]}
        ListHeaderComponent={listHeader}
        refreshControl={pullToRefresh.refreshControl}
        renderItem={({ item, index }) => {
          const rank = index + 1;
          const rankStyle = getRankBadgeStyle(rank);
          const isSelected = selectedTopicId === item.id;

          return (
            <Pressable
              onPress={() => handleOpenTopic(item)}
              style={({ pressed }) => [
                styles.rowCard,
                {
                  backgroundColor: pressed
                    ? colors.surface2
                    : isSelected
                      ? `${colors.brand}12`
                      : colors.card,
                  borderColor: isSelected ? `${colors.brand}45` : colors.divider,
                },
              ]}
            >
              <View style={[styles.rankBadge, { backgroundColor: rankStyle.bgColor }]}>
                <Text
                  style={[
                    styles.rankText,
                    rank <= 3 && styles.rankTopText,
                    { color: rankStyle.textColor },
                  ]}
                  maxFontSizeMultiplier={1.25}
                >
                  {rank}
                </Text>
              </View>

              <View style={styles.rowBody}>
                <Text
                  style={[scaledTypography.body, styles.titleText, { color: colors.textPrimary }]}
                  numberOfLines={2}
                >
                  {item.title}
                </Text>

                {item.summaryText ? (
                  <Text
                    style={[styles.summaryText, { color: colors.textSecondary }]}
                    numberOfLines={1}
                  >
                    {item.summaryText}
                  </Text>
                ) : null}

                <View style={styles.footerRow}>
                  <View style={styles.authorGroup}>
                    {item.member?.username ? (
                      <>
                        <AvatarImage
                          uri={item.member.avatar}
                          style={[styles.avatar, { backgroundColor: colors.surface2 }]}
                          fallbackStyle={[styles.avatar, { backgroundColor: colors.surface2 }]}
                          iconSize={10}
                        />
                        <Text
                          style={[styles.metaAuthor, { color: colors.textSecondary }]}
                          numberOfLines={1}
                        >
                          {item.member.username}
                        </Text>
                      </>
                    ) : null}

                    {item.node?.title ? (
                      <Pressable
                        hitSlop={6}
                        onPress={(e) => {
                          e.stopPropagation();
                          if (item.node?.name) handleOpenNode(item.node.name);
                        }}
                        style={[styles.nodePill, { backgroundColor: colors.surface2 }]}
                      >
                        <Text
                          style={[styles.nodePillText, { color: colors.textSecondary }]}
                          numberOfLines={1}
                        >
                          {item.node.title}
                        </Text>
                      </Pressable>
                    ) : null}

                    {item.created > 0 ? (
                      <Text style={[styles.metaStatText, { color: colors.textTertiary }]}>
                        {formatRelativeTime(item.created)}
                      </Text>
                    ) : null}
                  </View>

                  <View style={styles.statsGroup}>
                    {typeof item.views === 'number' && item.views > 0 ? (
                      <View style={styles.statItem}>
                        <Ionicons name="eye-outline" size={11.5} color={colors.textTertiary} />
                        <Text style={[styles.metaStatText, { color: colors.textTertiary }]}>
                          {formatCount(item.views)}
                        </Text>
                      </View>
                    ) : null}

                    <View style={styles.statItem}>
                      <Ionicons name="chatbubble-outline" size={11} color={colors.textTertiary} />
                      <Text style={[styles.metaStatText, { color: colors.textTertiary }]}>
                        {formatCount(item.replies)}
                      </Text>
                    </View>

                    {item.hotScore > 0 ? (
                      <View style={styles.statItem}>
                        <Ionicons name="flame" size={11.5} color={colors.brand} />
                        <Text style={[styles.hotScoreText, { color: colors.brand }]}>
                          {formatHotScore(item.hotScore)}
                        </Text>
                      </View>
                    ) : null}
                  </View>
                </View>
              </View>
            </Pressable>
          );
        }}
        ListEmptyComponent={
          isLoading || isRefetching ? (
            <TopicListSkeleton count={7} />
          ) : error ? (
            <EmptyState
              icon="cloud-offline-outline"
              title="热榜加载失败"
              description={error instanceof Error ? error.message : '请检查网络后下拉重试'}
              actionLabel="重试"
              onAction={() => void handleManualRefresh()}
            />
          ) : (
            <EmptyState icon="flame-outline" title="暂无热榜内容" description="稍后下拉刷新看看" />
          )
        }
      />
      <RefreshFeedbackPill
        refreshing={pullToRefresh.refreshing}
        feedback={pullToRefresh.feedback}
        onHidden={pullToRefresh.clearFeedback}
      />
    </View>
  );

  return (
    <SafeScreen>
      <Stack.Screen options={getIosNativeFormScreenOptions('社区热榜', colors.isDark)} />
      {splitPane.isSplitMode ? (
        <SplitLayout
          leftWidth={getSplitLeftPaneWidth(splitPane.width, LIST_SPLIT_PANE_WIDTH)}
          left={listPane}
          right={<SplitTopicPane selection={splitPane.selection} placeholder="home" />}
        />
      ) : (
        listPane
      )}
    </SafeScreen>
  );
}

const styles = StyleSheet.create({
  paneContainer: {
    flex: 1,
  },
  listContent: {
    paddingHorizontal: spacing.md,
    paddingTop: spacing.sm,
    gap: 8,
  },
  headerBlock: {
    paddingHorizontal: spacing.xs,
    paddingBottom: spacing.xs,
    gap: 8,
  },
  metaHintRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 2,
  },
  rowCard: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
    paddingHorizontal: 12,
    paddingVertical: 11,
    borderRadius: radius.card,
    borderWidth: StyleSheet.hairlineWidth,
  },
  rankBadge: {
    width: 24,
    height: 24,
    borderRadius: 7,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 1,
  },
  rankText: {
    fontSize: 13,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  rankTopText: {
    fontSize: 14,
    fontWeight: '800',
  },
  rowBody: {
    flex: 1,
    gap: 5,
  },
  titleText: {
    fontWeight: '600',
  },
  summaryText: {
    fontSize: 12.5,
    lineHeight: 17,
  },
  footerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    marginTop: 2,
  },
  authorGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    flex: 1,
    minWidth: 0,
  },
  avatar: {
    width: 16,
    height: 16,
    borderRadius: 8,
  },
  metaAuthor: {
    fontSize: 11.5,
    maxWidth: 86,
  },
  nodePill: {
    paddingHorizontal: 6,
    paddingVertical: 1.5,
    borderRadius: 5,
  },
  nodePillText: {
    fontSize: 10.5,
    fontWeight: '500',
  },
  statsGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  statItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2.5,
  },
  metaStatText: {
    fontSize: 11,
    fontVariant: ['tabular-nums'],
  },
  hotScoreText: {
    fontSize: 11,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
});
