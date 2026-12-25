import { LegendList } from '@legendapp/list/react-native';
import * as Haptics from 'expo-haptics';
import { router, Stack } from 'expo-router';
import React, { useCallback, useMemo } from 'react';
import { Alert, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import type { TopicSummary } from '@/api';
import { EmptyState } from '@/components/EmptyState';
import { ListFooter } from '@/components/ListFooter';
import { SafeScreen } from '@/components/SafeScreen';
import { getIosNativeFormScreenOptions } from '@/components/settings/SettingsRows';
import { SplitLayout } from '@/components/SplitLayout';
import { SplitTopicPane } from '@/components/SplitTopicPane';
import { SwipeableTopicCard } from '@/components/SwipeableTopicCard';
import { TopicListSkeleton } from '@/components/TopicListSkeleton';
import { useSplitOwnerKey, useSplitTopicPane } from '@/hooks/useSplitTopicPane';
import { useBrowsingHistory, type BrowsingHistoryItem } from '@/store/BrowsingHistoryProvider';
import { useModeration } from '@/store/ModerationProvider';
import { useAppTheme } from '@/theme/ThemeProvider';
import { spacing, typography } from '@/theme/tokens';
import { formatViewedTime } from '@/utils/format';
import { getSplitLeftPaneWidth, LIST_SPLIT_PANE_WIDTH } from '@/utils/splitLayout';
import { toastSuccess } from '@/utils/toast';

export default function BrowsingHistoryScreen() {
  const { colors, viewMode } = useAppTheme();
  const { items, isLoaded, removeHistoryItem, clearHistory } = useBrowsingHistory();
  const { isTopicHidden, isUserBlocked } = useModeration();
  const insets = useSafeAreaInsets();

  const historyItems = useMemo<BrowsingHistoryItem[]>(
    () => items.filter((item) => !isTopicHidden(item.id) && !isUserBlocked(item.member?.username)),
    [items, isTopicHidden, isUserBlocked],
  );

  const splitPane = useSplitTopicPane(useSplitOwnerKey('history'));
  const { openTopic: handleOpenTopic, selectedTopicId } = splitPane;

  const handleOpenNode = useCallback((nodeName: string) => {
    router.push({ pathname: '/node/[name]', params: { name: nodeName } });
  }, []);

  const handleOpenMember = useCallback((username: string) => {
    router.push({ pathname: '/member/[username]', params: { username } });
  }, []);

  const handleConfirmClear = useCallback(() => {
    if (historyItems.length === 0) return;
    void Haptics.selectionAsync();
    Alert.alert('清空浏览历史', `确定要清空全部 ${historyItems.length} 条本地浏览记录吗？`, [
      { text: '取消', style: 'cancel' },
      {
        text: '确认清空',
        style: 'destructive',
        onPress: () => {
          void clearHistory();
          toastSuccess('已清空浏览历史');
        },
      },
    ]);
  }, [historyItems.length, clearHistory]);

  const listBody = (
    <LegendList
      data={historyItems}
      extraData={selectedTopicId}
      keyExtractor={(item) => String(item.id)}
      recycleItems
      estimatedItemSize={viewMode === 'card' ? 104 : 76}
      contentInsetAdjustmentBehavior="automatic"
      style={{ flex: 1, backgroundColor: colors.canvas }}
      contentContainerStyle={[
        viewMode === 'card' ? styles.cardListContent : styles.classicListContent,
        { paddingBottom: insets.bottom + spacing.xl },
      ]}
      ListHeaderComponent={
        historyItems.length > 0 ? (
          <View style={styles.summaryBar}>
            <Text
              style={[typography.metadata, { color: colors.textTertiary }]}
              maxFontSizeMultiplier={1.35}
            >
              共 {historyItems.length} 条记录 · 左滑可删除 · 长按弹出快捷菜单
            </Text>
          </View>
        ) : null
      }
      renderItem={({ item }) => (
        <SwipeableTopicCard
          topic={item}
          alwaysAllowSwipe
          destructiveSwipeAction={{
            label: '删除记录',
            onPress: () => {
              removeHistoryItem(item.id);
              toastSuccess('已删除该条浏览记录');
            },
          }}
          selected={selectedTopicId === item.id}
          onPress={handleOpenTopic}
          onPressNode={handleOpenNode}
          onPressMember={handleOpenMember}
          showPreview={false}
          dimWhenRead={false}
          timestampLabel={formatViewedTime(item.viewedAt)}
        />
      )}
      ListEmptyComponent={
        !isLoaded ? (
          <TopicListSkeleton count={6} showPreview={false} />
        ) : (
          <EmptyState
            icon="time-outline"
            title="暂无浏览历史"
            description="浏览过的主题会自动保存在本地，方便随时回看"
          />
        )
      }
      ListFooterComponent={
        <ListFooter
          isLoadingMore={false}
          hasMore={false}
          hasItems={historyItems.length > 0}
          endLabel="仅保留最近 200 条浏览记录"
        />
      }
    />
  );

  return (
    <SafeScreen>
      <Stack.Screen options={getIosNativeFormScreenOptions('浏览历史', colors.isDark)} />
      {historyItems.length > 0 ? (
        <Stack.Toolbar placement="right">
          <Stack.Toolbar.Button icon="trash" onPress={handleConfirmClear}>
            清空
          </Stack.Toolbar.Button>
        </Stack.Toolbar>
      ) : null}

      {splitPane.isSplitMode ? (
        <SplitLayout
          leftWidth={getSplitLeftPaneWidth(splitPane.width, LIST_SPLIT_PANE_WIDTH)}
          left={listBody}
          right={<SplitTopicPane selection={splitPane.selection} placeholder="history" />}
        />
      ) : (
        listBody
      )}
    </SafeScreen>
  );
}

const styles = StyleSheet.create({
  cardListContent: {
    paddingVertical: spacing.sm,
    paddingBottom: spacing.xl,
  },
  classicListContent: {
    paddingBottom: spacing.xl,
  },
  summaryBar: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.xs,
    paddingBottom: spacing.xs,
  },
});
