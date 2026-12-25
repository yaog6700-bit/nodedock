import Ionicons from '@react-native-vector-icons/ionicons';
import { useQueryClient } from '@tanstack/react-query';
import * as Clipboard from 'expo-clipboard';
import * as Haptics from 'expo-haptics';
import { SymbolView, type SFSymbol } from 'expo-symbols';
import React, { useCallback, useRef, useState } from 'react';
import { Alert, Platform, Pressable, Share, StyleSheet, Text, View } from 'react-native';
import ReanimatedSwipeable, {
  type SwipeableMethods,
} from 'react-native-gesture-handler/ReanimatedSwipeable';

import { DEFAULT_API_HOST, queryKeys, topics as topicsApi, type TopicActionState } from '@/api';
import { TopicCard } from '@/components/TopicCard';
import { useAuth } from '@/store/AuthProvider';
import { useBrowsingHistoryActions, useIsTopicRead } from '@/store/BrowsingHistoryProvider';
import { useDevicePrefs } from '@/store/devicePrefs';
import { useModeration } from '@/store/ModerationProvider';
import { useReadLater } from '@/store/readLater';
import { useAppTheme } from '@/theme/ThemeProvider';
import { radius, spacing } from '@/theme/tokens';
import { NativeTopicContextMenuView, type NativeTopicMenuActionType } from '@/utils/cookieBridge';
import { toastError, toastSuccess } from '@/utils/toast';

type BaseTopicCardProps = React.ComponentProps<typeof TopicCard>;

export interface SwipeableTopicCardProps extends BaseTopicCardProps {
  /** 在没有多标签横滑切换的页面（如单节点详情页），即使首页关闭了卡片左滑也可保持左滑操作可用 */
  alwaysAllowSwipe?: boolean;
  /** 可选附加的红色破坏性左滑按钮（如浏览历史页的「删除记录」） */
  destructiveSwipeAction?: {
    label: string;
    onPress: () => void;
  };
}

const ACTION_WIDTH = 74;

interface SwipeAction {
  key: string;
  label: string;
  symbol: SFSymbol;
  icon: React.ComponentProps<typeof Ionicons>['name'];
  color: string;
  onPress: () => void;
}

/**
 * 列表帖子卡片交互包装：
 * - iOS 默认支持原生长按 3D 浮起毛玻璃快捷菜单（`UIContextMenuInteraction`：稍后阅读、收藏主题、标为已读、复制链接、分享、隐藏此帖），
 *   与首页左右滑动切换板块彻底零手势冲突；
 * - 若用户在设置中开启「首页卡片左滑操作」，或位于无多板块横滑的单节点页（`alwaysAllowSwipe`），同时启用卡片左滑抽屉。
 */
export function SwipeableTopicCard(props: SwipeableTopicCardProps) {
  if (Platform.OS === 'web') {
    return <TopicCard {...props} />;
  }
  return <SwipeableTopicCardInner key={props.topic.id} {...props} />;
}

function SwipeableTopicCardInner({
  alwaysAllowSwipe = false,
  destructiveSwipeAction,
  ...cardProps
}: SwipeableTopicCardProps) {
  const { topic, onPress, onLongPress } = cardProps;
  const { viewMode } = useAppTheme();
  const { listSwipeActions } = useDevicePrefs();
  const swipeEnabled = listSwipeActions || alwaysAllowSwipe;

  const swipeRef = useRef<SwipeableMethods | null>(null);
  const menuCooldownUntilRef = useRef(0);
  const queryClient = useQueryClient();
  const { hasWebSession } = useAuth();
  const { isInReadLater, toggle } = useReadLater();
  const { recordTopicView } = useBrowsingHistoryActions();
  const { hideTopic } = useModeration();
  const isRead = useIsTopicRead(topic.id);
  const inReadLater = isInReadLater(topic.id);

  const closeSwipe = useCallback(() => swipeRef.current?.close(), []);

  const topicUrl = topic.url || `${DEFAULT_API_HOST}/post-${topic.id}-1`;

  const handleReadLater = useCallback(() => {
    closeSwipe();
    const added = toggle(topic);
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    toastSuccess(added ? '已加入稍后阅读' : '已移出稍后阅读');
  }, [closeSwipe, toggle, topic]);

  const actionStateKey = queryKeys.topicActionState(topic.id);
  const cachedActionState = queryClient.getQueryData<TopicActionState>(actionStateKey);
  const isCollected = cachedActionState?.isCollected ?? false;

  const handleFavorite = useCallback(async () => {
    closeSwipe();
    if (!hasWebSession) {
      toastError('收藏需要先登录 NodeSeek');
      return;
    }
    const currentlyCollected =
      queryClient.getQueryData<TopicActionState>(actionStateKey)?.isCollected ?? false;
    try {
      const nextCollected = await topicsApi.toggleFavorite(topic.id, currentlyCollected);
      queryClient.setQueryData<TopicActionState>(actionStateKey, (prev) => ({
        isCollected: nextCollected,
        isThanked: prev?.isThanked ?? false,
        thankedReplyIds: prev?.thankedReplyIds ?? [],
        replyThanksMap: prev?.replyThanksMap ?? {},
        once: prev?.once,
        mainCommentId: prev?.mainCommentId,
      }));
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      toastSuccess(nextCollected ? '已收藏主题' : '已取消收藏');
    } catch (err) {
      toastError(
        currentlyCollected ? '取消收藏失败' : '收藏失败',
        err instanceof Error ? err.message : undefined,
      );
    } finally {
      void queryClient.invalidateQueries({ queryKey: actionStateKey });
      void queryClient.invalidateQueries({ queryKey: queryKeys.favoriteTopics() });
    }
  }, [actionStateKey, closeSwipe, hasWebSession, queryClient, topic.id]);

  const handleMarkRead = useCallback(() => {
    closeSwipe();
    recordTopicView(topic);
    void Haptics.selectionAsync();
    toastSuccess('已标为已读');
  }, [closeSwipe, recordTopicView, topic]);

  const handleCopyLink = useCallback(async () => {
    await Clipboard.setStringAsync(topicUrl);
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    toastSuccess('已复制帖子链接');
  }, [topicUrl]);

  const handleShare = useCallback(async () => {
    try {
      await Share.share(
        Platform.OS === 'ios'
          ? { title: topic.title, url: topicUrl }
          : { title: topic.title, message: `${topic.title}\n${topicUrl}` },
      );
    } catch {
      // 用户取消分享
    }
  }, [topic.title, topicUrl]);

  const handleHideTopic = useCallback(() => {
    hideTopic(topic.id, topic.title);
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    toastSuccess('已隐藏此帖');
  }, [hideTopic, topic.id, topic.title]);

  const handleNativeMenuAction = useCallback(
    (action: NativeTopicMenuActionType) => {
      switch (action) {
        case 'readLater':
          handleReadLater();
          break;
        case 'favorite':
          void handleFavorite();
          break;
        case 'markRead':
          handleMarkRead();
          break;
        case 'copyLink':
          void handleCopyLink();
          break;
        case 'share':
          void handleShare();
          break;
        case 'hideTopic':
          handleHideTopic();
          break;
        case 'open':
          onPress(topic);
          break;
      }
    },
    [
      handleCopyLink,
      handleFavorite,
      handleHideTopic,
      handleMarkRead,
      handleReadLater,
      handleShare,
      onPress,
      topic,
    ],
  );

  const handleGuardedPress = useCallback(
    (pressedTopic: typeof topic) => {
      if (Date.now() < menuCooldownUntilRef.current) {
        return;
      }
      onPress(pressedTopic);
    },
    [onPress],
  );

  const handleFallbackLongPress = useCallback(
    (pressedTopic: typeof topic) => {
      if (onLongPress) {
        onLongPress(pressedTopic);
        return;
      }
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
      Alert.alert(pressedTopic.title, undefined, [
        {
          text: inReadLater ? '移出稍后阅读' : '稍后阅读',
          onPress: handleReadLater,
        },
        {
          text: isCollected ? '取消收藏' : '收藏主题',
          onPress: () => void handleFavorite(),
        },
        ...(!isRead
          ? [
              {
                text: '标为已读',
                onPress: handleMarkRead,
              },
            ]
          : []),
        {
          text: '复制帖子链接',
          onPress: () => void handleCopyLink(),
        },
        {
          text: '隐藏此帖',
          style: 'destructive',
          onPress: handleHideTopic,
        },
        {
          text: '取消',
          style: 'cancel',
        },
      ]);
    },
    [
      handleCopyLink,
      handleFavorite,
      handleHideTopic,
      handleMarkRead,
      handleReadLater,
      inReadLater,
      isCollected,
      isRead,
      onLongPress,
    ],
  );

  const useNativeContextMenu = Boolean(NativeTopicContextMenuView && !onLongPress);
  const isCardMode = viewMode === 'card';

  const cardElement =
    useNativeContextMenu && NativeTopicContextMenuView ? (
      <NativeTopicContextMenuView
        inReadLater={inReadLater}
        isCollected={isCollected}
        isRead={isRead}
        isCardMode={isCardMode}
        menuEnabled
        onMenuVisibilityChange={(e) => {
          menuCooldownUntilRef.current = e.nativeEvent.visible
            ? Number.MAX_SAFE_INTEGER
            : Date.now() + 260;
        }}
        onMenuAction={(e) => handleNativeMenuAction(e.nativeEvent.action)}
      >
        <TopicCard {...cardProps} onPress={handleGuardedPress} />
      </NativeTopicContextMenuView>
    ) : (
      <TopicCard
        {...cardProps}
        onPress={handleGuardedPress}
        onLongPress={handleFallbackLongPress}
      />
    );

  const [actionsMounted, setActionsMounted] = useState(false);

  if (!swipeEnabled) {
    return cardElement;
  }

  const actions: SwipeAction[] = [
    {
      key: 'later',
      label: inReadLater ? '移出待读' : '稍后阅读',
      symbol: inReadLater ? 'bookmark.slash.fill' : 'bookmark.fill',
      icon: inReadLater ? 'bookmark' : 'bookmark-outline',
      color: '#FF9500',
      onPress: handleReadLater,
    },
    {
      key: 'favorite',
      label: isCollected ? '取消收藏' : '收藏',
      symbol: isCollected ? 'star.slash.fill' : 'star.fill',
      icon: isCollected ? 'star-outline' : 'star',
      color: '#FFCC00',
      onPress: () => void handleFavorite(),
    },
    ...(isRead
      ? []
      : [
          {
            key: 'read',
            label: '标为已读',
            symbol: 'checkmark.circle.fill',
            icon: 'checkmark-circle',
            color: '#007AFF',
            onPress: handleMarkRead,
          } satisfies SwipeAction,
        ]),
    ...(destructiveSwipeAction
      ? [
          {
            key: 'destructive',
            label: destructiveSwipeAction.label,
            symbol: 'trash.fill',
            icon: 'trash',
            color: '#FF3B30',
            onPress: () => {
              closeSwipe();
              void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
              destructiveSwipeAction.onPress();
            },
          } satisfies SwipeAction,
        ]
      : []),
  ];

  return (
    <ReanimatedSwipeable
      ref={swipeRef}
      onSwipeableOpenStartDrag={() => setActionsMounted(true)}
      onSwipeableClose={() => setActionsMounted(false)}
      friction={1.35}
      rightThreshold={ACTION_WIDTH / 2}
      overshootRight={false}
      dragOffsetFromRight={-10}
      dragOffsetFromLeft={10000}
      onSwipeableWillOpen={() => void Haptics.selectionAsync()}
      renderRightActions={() => (
        <View
          style={[
            styles.actions,
            isCardMode ? styles.actionsCard : null,
            { width: ACTION_WIDTH * actions.length },
          ]}
        >
          {actionsMounted
            ? actions.map((action) => (
                <Pressable
                  key={action.key}
                  onPress={action.onPress}
                  accessibilityRole="button"
                  accessibilityLabel={action.label}
                  style={({ pressed }) => [
                    styles.action,
                    { backgroundColor: action.color, opacity: pressed ? 0.8 : 1 },
                  ]}
                >
                  {Platform.OS === 'ios' ? (
                    <SymbolView name={action.symbol} size={20} tintColor="#FFFFFF" />
                  ) : (
                    <Ionicons name={action.icon} size={20} color="#FFFFFF" />
                  )}
                  <Text style={styles.actionText} numberOfLines={1}>
                    {action.label}
                  </Text>
                </Pressable>
              ))
            : null}
        </View>
      )}
    >
      {cardElement}
    </ReanimatedSwipeable>
  );
}

const styles = StyleSheet.create({
  actions: {
    flexDirection: 'row',
    overflow: 'hidden',
  },
  actionsCard: {
    marginVertical: spacing.xs,
    marginRight: spacing.lg,
    borderRadius: radius.card,
  },
  action: {
    width: ACTION_WIDTH,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
  },
  actionText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '600',
  },
});
