import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import React, { useCallback, useMemo } from 'react';
import { Alert } from 'react-native';
import { Tabs, type TabBarRenderProps } from 'react-native-collapsible-tab';
import type { SharedValue } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import {
  useFavoriteNodes,
  useFavoriteTopics,
  useMemberActionState,
  useMemberReplies,
  useMemberTopics,
  useMyBalance,
  useToggleFollowMember,
  type Member,
  type MemberReplyItem,
  type TopicSummary,
} from '@/api';
import { CategoryChipTabBar } from '@/components/CategoryChipTabBar';
import {
  BrowsingHistoryTab,
  FavoriteNodesTab,
  FavoriteTopicsTab,
  MemberRepliesTab,
  MemberTopicsTab,
} from '@/components/member-profile/MemberTabsLists';
import { ProfileHeaderCard } from '@/components/member-profile/ProfileHeaderCard';
import { styles } from '@/components/member-profile/styles';
import { useOpenTopic } from '@/hooks/useOpenTopic';
import { usePullToRefresh } from '@/hooks/usePullToRefresh';
import type { OpenTopicOptions } from '@/hooks/useSplitTopicPane';
import { useAuth } from '@/store/AuthProvider';
import { useBrowsingHistory, type BrowsingHistoryItem } from '@/store/BrowsingHistoryProvider';
import { useModeration } from '@/store/ModerationProvider';
import { useAppTheme } from '@/theme/ThemeProvider';
import {
  promptSubmitModerationReport,
  showActionMenu,
  showReportReasonSheet,
} from '@/utils/moderationActions';
import { resolveProfileCover, useProfileCoverPreference } from '@/utils/profileCoverTheme';
import { scheduleTabBarScrollSync } from '@/utils/tabBarScrollSync';
import { toastError, toastSuccess } from '@/utils/toast';

export interface MemberProfileContentProps {
  username?: string;
  member?: Member;
  isLoadingMember: boolean;
  onRefreshMember: () => void | Promise<unknown>;
  isSelf?: boolean;
  /** 沉浸式透明导航栏占用的顶部安全高度（iOS 单栏下为 statusBar + 44） */
  topHeaderInset?: number;
  /** 同步折叠进度（0..1）给原生透明导航栏标题淡入动画 */
  collapseProgressShared?: SharedValue<number>;
  /** 自定义打开帖子的方式（双栏里在右栏打开）；不传则照旧推入帖子页。 */
  onOpenTopic?: (topic: TopicSummary | number, options?: OpenTopicOptions) => void;
  /** 双栏里右侧正打开的帖子 ID，用来高亮左侧对应条目。 */
  selectedTopicId?: number | null;
}

export function MemberProfileContent({
  username,
  member,
  isLoadingMember,
  onRefreshMember,
  isSelf = false,
  topHeaderInset = 0,
  collapseProgressShared,
  onOpenTopic,
  selectedTopicId = null,
}: MemberProfileContentProps) {
  const { colors, viewMode } = useAppTheme();
  const { accountKey, hasWebSession, webSession } = useAuth();
  const { preference: coverPreference } = useProfileCoverPreference(accountKey);
  const {
    items: rawHistoryItems,
    isLoaded: isHistoryLoaded,
    removeHistoryItem,
    clearHistory,
  } = useBrowsingHistory();
  const { isUserBlocked, isTopicHidden, blockUser, unblockUser } = useModeration();
  const insets = useSafeAreaInsets();

  const targetUsername = member?.username ?? username ?? '';
  const isOwnProfile =
    isSelf ||
    Boolean(
      webSession?.username &&
      targetUsername &&
      webSession.username.toLowerCase() === targetUsername.toLowerCase(),
    );

  const { data: memberActionState } = useMemberActionState(targetUsername, !isOwnProfile);
  const { data: myBalance } = useMyBalance(isSelf);
  const toggleFollowMutation = useToggleFollowMember(targetUsername);
  const isFollowing = Boolean(memberActionState?.isFollowing);
  const isBlocked = isUserBlocked(targetUsername);

  const handleMemberMore = useCallback(() => {
    if (!targetUsername || isOwnProfile) return;
    void Haptics.selectionAsync();
    showActionMenu(`@${targetUsername}`, undefined, [
      {
        label: '举报该用户',
        onPress: () => {
          showReportReasonSheet(`用户 @${targetUsername}`, (reason) => {
            void blockUser(targetUsername);
            promptSubmitModerationReport({
              targetType: 'member',
              targetId: `@${targetUsername}`,
              authorUsername: targetUsername,
              targetUrl:
                member?.url ||
                (member?.id
                  ? `https://www.nodeseek.com/space/${member.id}`
                  : `https://www.nodeseek.com/space/${encodeURIComponent(targetUsername)}`),
              reason,
            });
          });
        },
      },
      isBlocked
        ? {
            label: `取消屏蔽 @${targetUsername}`,
            onPress: () => {
              void unblockUser(targetUsername);
              toastSuccess(`已取消屏蔽 @${targetUsername}`, {
                iosIcon: 'checkmark.circle.fill',
                iosIconColor: colors.brand,
              });
            },
          }
        : {
            label: `屏蔽用户 @${targetUsername}`,
            destructive: true,
            onPress: () => {
              Alert.alert(
                `屏蔽 @${targetUsername}`,
                '屏蔽后将立即隐藏该用户的全部主题与回复，你可随时在「设置 → 屏蔽管理」中取消屏蔽。',
                [
                  { text: '取消', style: 'cancel' },
                  {
                    text: '确认屏蔽',
                    style: 'destructive',
                    onPress: () => {
                      void blockUser(targetUsername);
                      toastSuccess(`已屏蔽 @${targetUsername}`, {
                        iosIcon: 'hand.raised.fill',
                        iosIconColor: colors.brand,
                      });
                    },
                  },
                ],
              );
            },
          },
    ]);
  }, [targetUsername, isOwnProfile, isBlocked, blockUser, unblockUser, colors.brand]);

  const resolvedMemberId = memberActionState?.memberId ?? (member?.id || undefined);
  const cover = useMemo(
    () =>
      resolveProfileCover({
        isSelf: isOwnProfile,
        preference: coverPreference,
        memberId: resolvedMemberId ?? (isOwnProfile ? webSession?.uid : undefined),
        username: targetUsername,
      }),
    [coverPreference, isOwnProfile, resolvedMemberId, targetUsername, webSession?.uid],
  );

  const handleToggleFollow = useCallback(async () => {
    if (!targetUsername || isOwnProfile || toggleFollowMutation.isPending) return;
    if (!hasWebSession) {
      Alert.alert('需要登录', '关注用户需要先登录 NodeSeek 账号，是否立即前往登录？', [
        { text: '取消', style: 'cancel' },
        {
          text: '去登录',
          onPress: () => router.push({ pathname: '/web-signin', params: { mode: 'web' } }),
        },
      ]);
      return;
    }

    const nextFollowing = !isFollowing;
    void Haptics.selectionAsync();
    try {
      await toggleFollowMutation.mutateAsync({
        currentlyFollowing: isFollowing,
        memberId: resolvedMemberId,
      });
      toastSuccess(nextFollowing ? `已关注 ${targetUsername}` : '已取消关注', {
        iosIcon: nextFollowing ? 'person.badge.plus' : 'person.badge.minus',
        iosIconColor: colors.brand,
      });
    } catch (err) {
      toastError(
        nextFollowing ? '关注失败' : '取消关注失败',
        err instanceof Error ? err.message : '请稍后重试',
      );
    }
  }, [
    targetUsername,
    isOwnProfile,
    toggleFollowMutation,
    hasWebSession,
    isFollowing,
    resolvedMemberId,
    colors.brand,
  ]);

  const {
    data: topicsData,
    isLoading: isLoadingTopics,
    isRefetching: isRefetchingTopics,
    isFetchingNextPage: isFetchingMoreTopics,
    hasNextPage: hasMoreTopics,
    error: topicsError,
    refetch: refetchTopics,
    fetchNextPage: fetchMoreTopics,
  } = useMemberTopics(username, true, member?.nPost);

  const topics = useMemo<TopicSummary[]>(() => {
    if (!isOwnProfile && isBlocked) return [];
    const all = topicsData?.pages.flatMap((p) => p.items) ?? [];
    const seen = new Set<number>();
    return all.filter((item) => {
      if (seen.has(item.id)) return false;
      if (isTopicHidden(item.id)) return false;
      if (!isOwnProfile && isUserBlocked(item.member?.username)) return false;
      seen.add(item.id);
      return true;
    });
  }, [topicsData, isOwnProfile, isBlocked, isTopicHidden, isUserBlocked]);

  const {
    data: repliesData,
    isLoading: isLoadingReplies,
    isRefetching: isRefetchingReplies,
    isFetchingNextPage: isFetchingMoreReplies,
    hasNextPage: hasMoreReplies,
    error: repliesError,
    refetch: refetchReplies,
    fetchNextPage: fetchMoreReplies,
  } = useMemberReplies(username, true, member?.nComment);

  const replies = useMemo<MemberReplyItem[]>(() => {
    if (!isOwnProfile && isBlocked) return [];
    const all = repliesData?.pages.flatMap((p) => p.items) ?? [];
    const seen = new Set<string>();
    return all.filter((item) => {
      if (seen.has(item.id)) return false;
      if (isTopicHidden(item.topicId)) return false;
      seen.add(item.id);
      return true;
    });
  }, [repliesData, isOwnProfile, isBlocked, isTopicHidden]);
  const repliesPrivate = Boolean(repliesData?.pages[0]?.isPrivate);

  const {
    data: favTopicsData,
    isLoading: isLoadingFavTopics,
    isRefetching: isRefetchingFavTopics,
    isFetchingNextPage: isFetchingMoreFavTopics,
    hasNextPage: hasMoreFavTopics,
    error: favTopicsError,
    refetch: refetchFavTopics,
    fetchNextPage: fetchMoreFavTopics,
  } = useFavoriteTopics(isSelf);

  const favTopics = useMemo<TopicSummary[]>(() => {
    const all = favTopicsData?.pages.flatMap((p) => p.items) ?? [];
    const seen = new Set<number>();
    return all.filter((item) => {
      if (seen.has(item.id)) return false;
      if (isTopicHidden(item.id)) return false;
      if (isUserBlocked(item.member?.username)) return false;
      seen.add(item.id);
      return true;
    });
  }, [favTopicsData, isTopicHidden, isUserBlocked]);

  const {
    data: favNodesData,
    isLoading: isLoadingFavNodes,
    isRefetching: isRefetchingFavNodes,
    error: favNodesError,
    refetch: refetchFavNodes,
  } = useFavoriteNodes(isSelf);
  const favNodes = favNodesData ?? [];

  const topicsPullRefresh = usePullToRefresh({
    onRefresh: () => Promise.allSettled([onRefreshMember(), refetchTopics()]),
  });
  const repliesPullRefresh = usePullToRefresh({
    onRefresh: () => Promise.allSettled([onRefreshMember(), refetchReplies()]),
  });
  const favTopicsPullRefresh = usePullToRefresh({
    enabled: hasWebSession,
    onRefresh: () => refetchFavTopics(),
  });
  const favNodesPullRefresh = usePullToRefresh({
    enabled: hasWebSession,
    onRefresh: () => refetchFavNodes(),
  });

  const historyItems = useMemo<BrowsingHistoryItem[]>(() => {
    if (!isSelf) return [];
    return rawHistoryItems.filter(
      (item) => !isTopicHidden(item.id) && !isUserBlocked(item.member?.username),
    );
  }, [isSelf, rawHistoryItems, isTopicHidden, isUserBlocked]);

  const defaultOpenTopic = useOpenTopic();
  const handleOpenTopic = onOpenTopic ?? defaultOpenTopic;

  const handleOpenNode = useCallback((nodeName: string) => {
    router.push({ pathname: '/node/[name]', params: { name: nodeName } });
  }, []);

  const handleOpenMember = useCallback((memberUsername: string) => {
    router.push({ pathname: '/member/[username]', params: { username: memberUsername } });
  }, []);

  const handleOpenReplyTopic = useCallback(
    (item: MemberReplyItem) => handleOpenTopic(item.topicId, { floor: item.floor }),
    [handleOpenTopic],
  );

  const handleHistoryLongPress = useCallback(
    (topic: TopicSummary) => {
      showActionMenu(topic.title, undefined, [
        {
          label: '打开主题',
          onPress: () => handleOpenTopic(topic),
        },
        {
          label: '删除此条记录',
          destructive: true,
          onPress: () => {
            removeHistoryItem(topic.id);
            toastSuccess('已删除该条浏览记录');
          },
        },
      ]);
    },
    [handleOpenTopic, removeHistoryItem],
  );

  const handleConfirmClearHistory = useCallback(() => {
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

  const renderHeader = useCallback(
    () => (
      <ProfileHeaderCard
        colors={colors}
        cover={cover}
        topInset={topHeaderInset}
        collapseProgressShared={collapseProgressShared}
        member={member}
        username={username}
        isLoadingMember={isLoadingMember}
        isOwnProfile={isOwnProfile}
        isSelf={isSelf}
        myBalance={myBalance}
        targetUsername={targetUsername}
        isFollowing={isFollowing}
        isBlocked={isBlocked}
        isTogglingFollow={toggleFollowMutation.isPending}
        onToggleFollow={() => void handleToggleFollow()}
        onMemberMore={handleMemberMore}
      />
    ),
    [
      colors,
      cover,
      topHeaderInset,
      collapseProgressShared,
      member,
      username,
      isLoadingMember,
      isOwnProfile,
      isSelf,
      myBalance,
      targetUsername,
      isFollowing,
      isBlocked,
      toggleFollowMutation.isPending,
      handleToggleFollow,
      handleMemberMore,
    ],
  );

  const renderTabBar = useCallback(
    (props: TabBarRenderProps) => (
      <CategoryChipTabBar {...props} equalDistribution={!isSelf} roundedTop />
    ),
    [isSelf],
  );

  const topicsLabel = isSelf ? '我的主题' : '主题';
  const repliesLabel = isSelf ? '我的回复' : '回复';
  const topicsPageCount = topicsData?.pages.length ?? 0;
  const showTopicsV1FooterAction =
    topicsPageCount === 1 && topics.length >= 10 && Boolean(hasMoreTopics);

  return (
    <Tabs.Container
      lazy
      minHeaderHeight={topHeaderInset}
      renderHeader={renderHeader}
      renderTabBar={renderTabBar}
      headerBackgroundColor={cover.bottomColor}
      headerContainerStyle={[styles.headerContainer, { backgroundColor: cover.bottomColor }]}
      onTabChange={() => {
        void Haptics.selectionAsync();
        if (isSelf) {
          scheduleTabBarScrollSync();
        }
      }}
    >
      <Tabs.Tab name="topics" label={topicsLabel}>
        <MemberTopicsTab
          colors={colors}
          viewMode={viewMode}
          bottomInset={insets.bottom}
          topics={topics}
          topicsPageCount={topicsPageCount}
          showTopicsV1FooterAction={showTopicsV1FooterAction}
          isOwnProfile={isOwnProfile}
          isSelf={isSelf}
          isBlocked={isBlocked}
          targetUsername={targetUsername}
          hasWebSession={hasWebSession}
          hasTopicsData={Boolean(topicsData)}
          isLoadingMember={isLoadingMember}
          isLoadingTopics={isLoadingTopics}
          isRefetchingTopics={isRefetchingTopics}
          isFetchingMoreTopics={isFetchingMoreTopics}
          hasMoreTopics={Boolean(hasMoreTopics)}
          topicsError={topicsError}
          refreshControl={topicsPullRefresh.refreshControl}
          onRefetchTopics={() => void refetchTopics()}
          onFetchMoreTopics={() => void fetchMoreTopics()}
          selectedTopicId={selectedTopicId}
          onUnblockUser={(name) => void unblockUser(name)}
          onOpenTopic={handleOpenTopic}
          onOpenNode={handleOpenNode}
        />
      </Tabs.Tab>

      <Tabs.Tab name="replies" label={repliesLabel}>
        <MemberRepliesTab
          colors={colors}
          viewMode={viewMode}
          bottomInset={insets.bottom}
          replies={replies}
          repliesPrivate={repliesPrivate}
          isOwnProfile={isOwnProfile}
          isSelf={isSelf}
          isBlocked={isBlocked}
          targetUsername={targetUsername}
          hasRepliesData={Boolean(repliesData)}
          isLoadingMember={isLoadingMember}
          isLoadingReplies={isLoadingReplies}
          isRefetchingReplies={isRefetchingReplies}
          isFetchingMoreReplies={isFetchingMoreReplies}
          hasMoreReplies={Boolean(hasMoreReplies)}
          repliesError={repliesError}
          refreshControl={repliesPullRefresh.refreshControl}
          onRefetchReplies={() => void refetchReplies()}
          onFetchMoreReplies={() => void fetchMoreReplies()}
          selectedTopicId={selectedTopicId}
          onUnblockUser={(name) => void unblockUser(name)}
          onOpenReplyTopic={handleOpenReplyTopic}
        />
      </Tabs.Tab>

      {isSelf ? (
        <Tabs.Tab name="favorite-topics" label="主题收藏">
          <FavoriteTopicsTab
            colors={colors}
            viewMode={viewMode}
            bottomInset={insets.bottom}
            hasWebSession={hasWebSession}
            favTopics={favTopics}
            hasFavTopicsData={Boolean(favTopicsData)}
            isLoadingFavTopics={isLoadingFavTopics}
            isRefetchingFavTopics={isRefetchingFavTopics}
            isFetchingMoreFavTopics={isFetchingMoreFavTopics}
            hasMoreFavTopics={Boolean(hasMoreFavTopics)}
            favTopicsError={favTopicsError}
            refreshControl={favTopicsPullRefresh.refreshControl}
            onRefetchFavTopics={() => void refetchFavTopics()}
            onFetchMoreFavTopics={() => void fetchMoreFavTopics()}
            selectedTopicId={selectedTopicId}
            onOpenTopic={handleOpenTopic}
            onOpenNode={handleOpenNode}
          />
        </Tabs.Tab>
      ) : null}

      {isSelf ? (
        <Tabs.Tab name="favorite-nodes" label="节点收藏">
          <FavoriteNodesTab
            colors={colors}
            bottomInset={insets.bottom}
            hasWebSession={hasWebSession}
            favNodes={favNodes}
            hasFavNodesData={favNodesData !== undefined}
            isLoadingFavNodes={isLoadingFavNodes}
            isRefetchingFavNodes={isRefetchingFavNodes}
            favNodesError={favNodesError}
            refreshControl={favNodesPullRefresh.refreshControl}
            onRefetchFavNodes={() => void refetchFavNodes()}
            onOpenNode={handleOpenNode}
          />
        </Tabs.Tab>
      ) : null}

      {isSelf ? (
        <Tabs.Tab name="history" label="浏览历史">
          <BrowsingHistoryTab
            colors={colors}
            viewMode={viewMode}
            bottomInset={insets.bottom}
            historyItems={historyItems}
            selectedTopicId={selectedTopicId}
            isHistoryLoaded={isHistoryLoaded}
            onConfirmClearHistory={handleConfirmClearHistory}
            onOpenTopic={handleOpenTopic}
            onHistoryLongPress={handleHistoryLongPress}
            onOpenNode={handleOpenNode}
            onOpenMember={handleOpenMember}
          />
        </Tabs.Tab>
      ) : null}
    </Tabs.Container>
  );
}
