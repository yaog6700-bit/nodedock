import { LegendList } from '@legendapp/list/react-native';
import * as Haptics from 'expo-haptics';
import { router, Stack } from 'expo-router';
import React, { useCallback, useEffect, useRef } from 'react';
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
import { useDuoSplitLayout } from '@/hooks/useDuo';
import { useSplitOwnerKey, useSplitTopicPane } from '@/hooks/useSplitTopicPane';
import { getSplitSelection } from '@/store/splitSelection';
import { useReadLater } from '@/store/readLater';
import { useAppTheme } from '@/theme/ThemeProvider';
import { spacing, typography } from '@/theme/tokens';
import { formatRelativeTime } from '@/utils/format';
import { getSplitLeftPaneWidth, LIST_SPLIT_PANE_WIDTH } from '@/utils/splitLayout';
import { toastSuccess } from '@/utils/toast';

const READ_LATER_OWNER = 'read-later';

export default function ReadLaterScreen() {
  const { colors, viewMode } = useAppTheme();
  const { items, isLoaded, remove, clear } = useReadLater();
  const insets = useSafeAreaInsets();
  const { isSplitMode } = useDuoSplitLayout();
  const splitOwner = useSplitOwnerKey(READ_LATER_OWNER);

  // 双栏里打开的主题要留在列表里才能高亮选中：打开时先不移出，
  // 换成别的主题、折叠成单栏、离开页面时再移出（单栏仍然是打开即移出）。
  // 这两个 effect 必须写在 useSplitTopicPane 之前：它的清理会先清掉选择。
  useEffect(() => {
    if (isSplitMode) return;
    const pending = getSplitSelection(splitOwner);
    if (pending) remove(pending.topicId);
  }, [isSplitMode, remove, splitOwner]);
  // remove 会随列表变化而变，离开页面时用最新的那个
  const latestRemove = useRef(remove);
  useEffect(() => {
    latestRemove.current = remove;
  });
  useEffect(() => {
    const holder = latestRemove;
    return () => {
      const pending = getSplitSelection(splitOwner);
      if (pending) holder.current(pending.topicId);
    };
  }, [splitOwner]);

  const splitPane = useSplitTopicPane(splitOwner);
  const { openTopic, selectedTopicId } = splitPane;

  // 打开后自动移出待读列表
  const handleOpenTopic = useCallback(
    (topic: TopicSummary) => {
      openTopic(topic);
      if (!isSplitMode) {
        remove(topic.id);
        return;
      }
      if (selectedTopicId !== null && selectedTopicId !== topic.id) remove(selectedTopicId);
    },
    [openTopic, remove, isSplitMode, selectedTopicId],
  );

  const handleConfirmClear = useCallback(() => {
    if (items.length === 0) return;
    void Haptics.selectionAsync();
    Alert.alert('清空稍后阅读', `确定移除全部 ${items.length} 个待读主题吗？`, [
      { text: '取消', style: 'cancel' },
      {
        text: '清空',
        style: 'destructive',
        onPress: () => {
          clear();
          toastSuccess('已清空稍后阅读');
        },
      },
    ]);
  }, [items.length, clear]);

  const listBody = (
    <LegendList
      data={items}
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
        items.length > 0 ? (
          <View style={styles.summaryBar}>
            <Text style={[typography.metadata, { color: colors.textTertiary }]}>
              共 {items.length} 个 · 打开后自动移出 · 左滑或长按可操作
            </Text>
          </View>
        ) : null
      }
      renderItem={({ item }) => (
        <SwipeableTopicCard
          topic={item}
          alwaysAllowSwipe
          selected={selectedTopicId === item.id}
          onPress={handleOpenTopic}
          onPressNode={(name) => router.push({ pathname: '/node/[name]', params: { name } })}
          onPressMember={(username) =>
            router.push({ pathname: '/member/[username]', params: { username } })
          }
          showPreview={false}
          dimWhenRead={false}
          timestampLabel={`${formatRelativeTime(Math.floor(item.addedAt / 1000))}加入`}
        />
      )}
      ListEmptyComponent={
        !isLoaded ? (
          <TopicListSkeleton count={4} showPreview={false} />
        ) : (
          <EmptyState
            icon="bookmark-outline"
            title="没有待读主题"
            description="在首页或节点列表里向左滑动帖子，点「稍后阅读」即可加入"
          />
        )
      }
      ListFooterComponent={
        <ListFooter
          isLoadingMore={false}
          hasMore={false}
          hasItems={items.length > 0}
          endLabel="只保存在本机，最多 300 个"
        />
      }
    />
  );

  return (
    <SafeScreen>
      <Stack.Screen options={getIosNativeFormScreenOptions('稍后阅读', colors.isDark)} />
      {items.length > 0 ? (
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
          right={<SplitTopicPane selection={splitPane.selection} placeholder="readLater" />}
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
