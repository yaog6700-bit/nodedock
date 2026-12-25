import Ionicons from '@react-native-vector-icons/ionicons';
import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import React, { type ReactElement } from 'react';
import { ActivityIndicator, Pressable, Text, View, type RefreshControlProps } from 'react-native';
import { TabLegendList } from 'react-native-collapsible-tab/legend-list';

import type { MemberReplyItem, NodeSummary, TopicSummary } from '@/api';
import { EmptyState } from '@/components/EmptyState';
import { ListFooter } from '@/components/ListFooter';
import { MemberReplyRow } from '@/components/MemberReplyRow';
import { TopicCard } from '@/components/TopicCard';
import { TopicListSkeleton } from '@/components/TopicListSkeleton';
import type { BrowsingHistoryItem } from '@/store/BrowsingHistoryProvider';
import type { ViewMode } from '@/theme/ThemeProvider';
import { spacing, typography, type AppColors } from '@/theme/tokens';
import { formatViewedTime } from '@/utils/format';
import { isTopicSelected } from '@/utils/splitSelection';
import { toastSuccess } from '@/utils/toast';

import { FavoriteNodeRow } from './FavoriteNodeRow';
import { styles } from './styles';

export interface MemberTopicsTabProps {
  colors: AppColors;
  viewMode: ViewMode;
  bottomInset: number;
  /** 双栏里右侧正打开的帖子 ID，用来高亮左侧对应条目。 */
  selectedTopicId?: number | null;
  topics: TopicSummary[];
  topicsPageCount: number;
  showTopicsV1FooterAction: boolean;
  isOwnProfile: boolean;
  isSelf: boolean;
  isBlocked: boolean;
  targetUsername: string;
  hasWebSession: boolean;
  hasTopicsData?: boolean;
  isLoadingMember: boolean;
  isLoadingTopics: boolean;
  isRefetchingTopics: boolean;
  isFetchingMoreTopics: boolean;
  hasMoreTopics: boolean;
  topicsError: unknown;
  refreshControl?: ReactElement<RefreshControlProps>;
  onRefetchTopics: () => void;
  onFetchMoreTopics: () => void;
  onUnblockUser: (username: string) => void;
  onOpenTopic: (topic: TopicSummary) => void;
  onOpenNode: (nodeName: string) => void;
}

export function MemberTopicsTab({
  colors,
  viewMode,
  bottomInset,
  selectedTopicId = null,
  topics,
  topicsPageCount,
  showTopicsV1FooterAction,
  isOwnProfile,
  isSelf,
  isBlocked,
  targetUsername,
  hasWebSession,
  hasTopicsData = false,
  isLoadingMember,
  isLoadingTopics,
  isRefetchingTopics,
  isFetchingMoreTopics,
  hasMoreTopics,
  topicsError,
  refreshControl,
  onRefetchTopics,
  onFetchMoreTopics,
  onUnblockUser,
  onOpenTopic,
  onOpenNode,
}: MemberTopicsTabProps) {
  return (
    <TabLegendList
      data={topics}
      extraData={selectedTopicId}
      keyExtractor={(item) => String(item.id)}
      recycleItems
      estimatedItemSize={viewMode === 'card' ? 104 : 76}
      style={{ backgroundColor: colors.canvas }}
      contentContainerStyle={[
        viewMode === 'card' ? styles.cardListContent : styles.classicListContent,
        { paddingBottom: bottomInset + spacing.xl },
      ]}
      refreshControl={refreshControl}
      renderItem={({ item }) => (
        <TopicCard
          topic={item}
          selected={selectedTopicId === item.id}
          onPress={onOpenTopic}
          onPressNode={onOpenNode}
          showPreview={false}
        />
      )}
      onEndReached={() => {
        if (topicsPageCount > 1 && hasWebSession && hasMoreTopics && !isFetchingMoreTopics) {
          onFetchMoreTopics();
        }
      }}
      onEndReachedThreshold={0.4}
      ListEmptyComponent={
        !isOwnProfile && isBlocked ? (
          <EmptyState
            icon="ban-outline"
            title={`已屏蔽 @${targetUsername}`}
            description="你已屏蔽该用户，其发布的主题与回复均已隐藏。"
            actionLabel="取消屏蔽"
            onAction={() => {
              onUnblockUser(targetUsername);
              toastSuccess(`已取消屏蔽 @${targetUsername}`);
            }}
          />
        ) : !hasTopicsData && (isLoadingMember || isLoadingTopics || isRefetchingTopics) ? (
          <TopicListSkeleton count={6} showPreview={false} />
        ) : topicsError ? (
          <EmptyState
            icon="cloud-offline-outline"
            title="加载主题失败"
            description={topicsError instanceof Error ? topicsError.message : '请稍后重试'}
            actionLabel="重试"
            onAction={onRefetchTopics}
          />
        ) : (
          <EmptyState
            icon="document-text-outline"
            title="暂无发布的主题"
            description={
              isSelf
                ? '你在 NodeSeek 发布的公开主题会显示在这里'
                : '该用户暂无公开主题或已隐藏主题列表'
            }
          />
        )
      }
      ListFooterComponent={
        showTopicsV1FooterAction ? (
          <View style={styles.v1FooterContainer}>
            {hasWebSession ? (
              <Pressable
                onPress={() => {
                  if (!isFetchingMoreTopics) {
                    void Haptics.selectionAsync();
                    onFetchMoreTopics();
                  }
                }}
                disabled={isFetchingMoreTopics}
                style={({ pressed }) => [
                  styles.v1FooterButton,
                  {
                    backgroundColor: colors.card,
                    borderColor: colors.divider,
                    opacity: pressed || isFetchingMoreTopics ? 0.72 : 1,
                  },
                ]}
              >
                {isFetchingMoreTopics ? (
                  <ActivityIndicator size="small" color={colors.brand} />
                ) : (
                  <Text style={[typography.metadata, { color: colors.brand, fontWeight: '600' }]}>
                    查看更多主题
                  </Text>
                )}
              </Pressable>
            ) : (
              <Pressable
                onPress={() => {
                  void Haptics.selectionAsync();
                  router.push({ pathname: '/web-signin', params: { mode: 'web' } });
                }}
                style={({ pressed }) => [
                  styles.v1FooterHintCard,
                  {
                    backgroundColor: colors.card,
                    borderColor: colors.divider,
                    opacity: pressed ? 0.78 : 1,
                  },
                ]}
              >
                <Ionicons name="globe-outline" size={16} color={colors.brand} />
                <Text style={[typography.metadata, { color: colors.textSecondary, flex: 1 }]}>
                  如需查看更多主题，请使用网页登录
                </Text>
                <Text style={[typography.metadata, { color: colors.brand, fontWeight: '600' }]}>
                  去登录
                </Text>
              </Pressable>
            )}
          </View>
        ) : (
          <ListFooter
            isLoadingMore={isFetchingMoreTopics}
            hasMore={hasMoreTopics}
            hasItems={topics.length > 0}
            endLabel="已加载全部主题"
          />
        )
      }
    />
  );
}

export interface MemberRepliesTabProps {
  colors: AppColors;
  viewMode: ViewMode;
  bottomInset: number;
  /** 双栏里右侧正打开的帖子 ID，用来高亮左侧对应条目。 */
  selectedTopicId?: number | null;
  replies: MemberReplyItem[];
  repliesPrivate: boolean;
  isOwnProfile: boolean;
  isSelf: boolean;
  isBlocked: boolean;
  targetUsername: string;
  hasRepliesData?: boolean;
  isLoadingMember: boolean;
  isLoadingReplies: boolean;
  isRefetchingReplies: boolean;
  isFetchingMoreReplies: boolean;
  hasMoreReplies: boolean;
  repliesError: unknown;
  refreshControl?: ReactElement<RefreshControlProps>;
  onRefetchReplies: () => void;
  onFetchMoreReplies: () => void;
  onUnblockUser: (username: string) => void;
  onOpenReplyTopic: (item: MemberReplyItem) => void;
}

export function MemberRepliesTab({
  colors,
  viewMode,
  bottomInset,
  selectedTopicId = null,
  replies,
  repliesPrivate,
  isOwnProfile,
  isSelf,
  isBlocked,
  targetUsername,
  hasRepliesData = false,
  isLoadingMember,
  isLoadingReplies,
  isFetchingMoreReplies,
  hasMoreReplies,
  repliesError,
  refreshControl,
  onRefetchReplies,
  onFetchMoreReplies,
  onUnblockUser,
  onOpenReplyTopic,
}: MemberRepliesTabProps) {
  return (
    <TabLegendList
      data={replies}
      extraData={selectedTopicId}
      keyExtractor={(item) => item.id}
      recycleItems
      estimatedItemSize={108}
      style={{ backgroundColor: colors.canvas }}
      contentContainerStyle={[
        viewMode === 'card' ? styles.cardListContent : styles.classicListContent,
        { paddingBottom: bottomInset + spacing.xl },
      ]}
      refreshControl={refreshControl}
      renderItem={({ item }) => (
        <MemberReplyRow
          item={item}
          onPress={onOpenReplyTopic}
          selected={isTopicSelected(selectedTopicId, item.topicId)}
        />
      )}
      onEndReached={() => {
        if (hasMoreReplies && !isFetchingMoreReplies) {
          onFetchMoreReplies();
        }
      }}
      onEndReachedThreshold={0.4}
      ListEmptyComponent={
        !isOwnProfile && isBlocked ? (
          <EmptyState
            icon="ban-outline"
            title={`已屏蔽 @${targetUsername}`}
            description="你已屏蔽该用户，其发布的主题与回复均已隐藏。"
            actionLabel="取消屏蔽"
            onAction={() => {
              onUnblockUser(targetUsername);
              toastSuccess(`已取消屏蔽 @${targetUsername}`);
            }}
          />
        ) : !hasRepliesData && (isLoadingMember || isLoadingReplies) ? (
          <EmptyState loading title="正在加载回复..." />
        ) : repliesPrivate ? (
          <EmptyState
            icon="lock-closed-outline"
            title="回复列表已隐藏"
            description={
              isSelf
                ? '当前账号在 NodeSeek 隐私设置中隐藏了公开回复列表。'
                : '该用户在 NodeSeek 隐私设置中隐藏了公开回复列表。'
            }
          />
        ) : repliesError ? (
          <EmptyState
            icon="cloud-offline-outline"
            title="加载回复失败"
            description={repliesError instanceof Error ? repliesError.message : '请稍后重试'}
            actionLabel="重试"
            onAction={onRefetchReplies}
          />
        ) : (
          <EmptyState
            icon="chatbubbles-outline"
            title="暂无回复记录"
            description={
              isSelf ? '你在 NodeSeek 发布的公开回复会显示在这里' : '该用户暂无公开回复记录'
            }
          />
        )
      }
      ListFooterComponent={
        <ListFooter
          isLoadingMore={isFetchingMoreReplies}
          hasMore={hasMoreReplies}
          hasItems={replies.length > 0}
          actionLabel={
            repliesError && replies.length > 0 && hasMoreReplies
              ? '加载失败，点击重试'
              : hasMoreReplies
                ? '点击加载更多回复'
                : undefined
          }
          onAction={onFetchMoreReplies}
          endLabel="已加载全部回复"
        />
      }
    />
  );
}

export interface FavoriteTopicsTabProps {
  colors: AppColors;
  viewMode: ViewMode;
  bottomInset: number;
  /** 双栏里右侧正打开的帖子 ID，用来高亮左侧对应条目。 */
  selectedTopicId?: number | null;
  hasWebSession: boolean;
  favTopics: TopicSummary[];
  hasFavTopicsData?: boolean;
  isLoadingFavTopics: boolean;
  isRefetchingFavTopics: boolean;
  isFetchingMoreFavTopics: boolean;
  hasMoreFavTopics: boolean;
  favTopicsError: unknown;
  refreshControl?: ReactElement<RefreshControlProps>;
  onRefetchFavTopics: () => void;
  onFetchMoreFavTopics: () => void;
  onOpenTopic: (topic: TopicSummary) => void;
  onOpenNode: (nodeName: string) => void;
}

export function FavoriteTopicsTab({
  colors,
  viewMode,
  bottomInset,
  selectedTopicId = null,
  hasWebSession,
  favTopics,
  hasFavTopicsData = false,
  isLoadingFavTopics,
  isRefetchingFavTopics,
  isFetchingMoreFavTopics,
  hasMoreFavTopics,
  favTopicsError,
  refreshControl,
  onRefetchFavTopics,
  onFetchMoreFavTopics,
  onOpenTopic,
  onOpenNode,
}: FavoriteTopicsTabProps) {
  return (
    <TabLegendList
      data={hasWebSession ? favTopics : []}
      extraData={selectedTopicId}
      keyExtractor={(item) => String(item.id)}
      recycleItems
      estimatedItemSize={viewMode === 'card' ? 104 : 76}
      style={{ backgroundColor: colors.canvas }}
      contentContainerStyle={[
        viewMode === 'card' ? styles.cardListContent : styles.classicListContent,
        { paddingBottom: bottomInset + spacing.xl },
      ]}
      refreshControl={refreshControl}
      renderItem={({ item }) => (
        <TopicCard
          topic={item}
          selected={selectedTopicId === item.id}
          onPress={onOpenTopic}
          onPressNode={onOpenNode}
          showPreview={false}
        />
      )}
      onEndReached={() => {
        if (hasWebSession && hasMoreFavTopics && !isFetchingMoreFavTopics) {
          onFetchMoreFavTopics();
        }
      }}
      onEndReachedThreshold={0.4}
      ListEmptyComponent={
        !hasWebSession ? (
          <EmptyState
            icon="globe-outline"
            title="需要网页登录"
            description="查看收藏的主题需要先登录 NodeSeek 账号"
            actionLabel="前往网页登录"
            onAction={() => router.push({ pathname: '/web-signin', params: { mode: 'web' } })}
          />
        ) : !hasFavTopicsData && (isLoadingFavTopics || isRefetchingFavTopics) ? (
          <TopicListSkeleton count={6} showPreview={false} />
        ) : favTopicsError ? (
          <EmptyState
            icon="cloud-offline-outline"
            title="加载主题收藏失败"
            description={favTopicsError instanceof Error ? favTopicsError.message : '请稍后重试'}
            actionLabel="重试"
            onAction={onRefetchFavTopics}
          />
        ) : (
          <EmptyState
            icon="bookmark-outline"
            title="暂无收藏的主题"
            description="在帖子底部点击收藏后，会显示在这里"
          />
        )
      }
      ListFooterComponent={
        hasWebSession ? (
          <ListFooter
            isLoadingMore={isFetchingMoreFavTopics}
            hasMore={hasMoreFavTopics}
            hasItems={favTopics.length > 0}
            endLabel="已加载全部收藏主题"
          />
        ) : null
      }
    />
  );
}

export interface FavoriteNodesTabProps {
  colors: AppColors;
  bottomInset: number;
  hasWebSession: boolean;
  favNodes: NodeSummary[];
  hasFavNodesData?: boolean;
  isLoadingFavNodes: boolean;
  isRefetchingFavNodes: boolean;
  favNodesError: unknown;
  refreshControl?: ReactElement<RefreshControlProps>;
  onRefetchFavNodes: () => void;
  onOpenNode: (nodeName: string) => void;
}

export function FavoriteNodesTab({
  colors,
  bottomInset,
  hasWebSession,
  favNodes,
  hasFavNodesData = false,
  isLoadingFavNodes,
  favNodesError,
  refreshControl,
  onRefetchFavNodes,
  onOpenNode,
}: FavoriteNodesTabProps) {
  return (
    <TabLegendList
      data={hasWebSession ? favNodes : []}
      keyExtractor={(item: NodeSummary) => item.name}
      recycleItems
      estimatedItemSize={64}
      style={{ backgroundColor: colors.canvas }}
      contentContainerStyle={[styles.favNodesContent, { paddingBottom: bottomInset + spacing.xl }]}
      refreshControl={refreshControl}
      renderItem={({ item }: { item: NodeSummary }) => (
        <FavoriteNodeRow node={item} onPress={onOpenNode} />
      )}
      ListEmptyComponent={
        !hasWebSession ? (
          <EmptyState
            icon="globe-outline"
            title="需要网页登录"
            description="查看常用板块需要先登录 NodeSeek 账号"
            actionLabel="前往网页登录"
            onAction={() => router.push({ pathname: '/web-signin', params: { mode: 'web' } })}
          />
        ) : !hasFavNodesData && isLoadingFavNodes ? (
          <EmptyState loading title="正在加载收藏的节点..." />
        ) : favNodesError ? (
          <EmptyState
            icon="cloud-offline-outline"
            title="加载节点收藏失败"
            description={favNodesError instanceof Error ? favNodesError.message : '请稍后重试'}
            actionLabel="重试"
            onAction={onRefetchFavNodes}
          />
        ) : (
          <EmptyState
            icon="grid-outline"
            title="暂无收藏的节点"
            description="在 NodeSeek 常用的板块会显示在这里"
          />
        )
      }
    />
  );
}

export interface BrowsingHistoryTabProps {
  colors: AppColors;
  viewMode: ViewMode;
  bottomInset: number;
  /** 双栏里右侧正打开的帖子 ID，用来高亮左侧对应条目。 */
  selectedTopicId?: number | null;
  historyItems: BrowsingHistoryItem[];
  isHistoryLoaded: boolean;
  onConfirmClearHistory: () => void;
  onOpenTopic: (topic: TopicSummary) => void;
  onHistoryLongPress: (topic: TopicSummary) => void;
  onOpenNode: (nodeName: string) => void;
  onOpenMember: (memberUsername: string) => void;
}

export function BrowsingHistoryTab({
  colors,
  viewMode,
  bottomInset,
  selectedTopicId = null,
  historyItems,
  isHistoryLoaded,
  onConfirmClearHistory,
  onOpenTopic,
  onHistoryLongPress,
  onOpenNode,
  onOpenMember,
}: BrowsingHistoryTabProps) {
  return (
    <TabLegendList
      data={historyItems}
      extraData={selectedTopicId}
      keyExtractor={(item) => String(item.id)}
      recycleItems
      estimatedItemSize={viewMode === 'card' ? 104 : 76}
      style={{ backgroundColor: colors.canvas }}
      contentContainerStyle={[
        viewMode === 'card' ? styles.cardListContent : styles.classicListContent,
        { paddingBottom: bottomInset + spacing.xl },
      ]}
      ListHeaderComponent={
        historyItems.length > 0 ? (
          <View style={styles.historyHeaderBar}>
            <Text
              style={[typography.metadata, { color: colors.textTertiary, flex: 1 }]}
              numberOfLines={1}
              maxFontSizeMultiplier={1.35}
            >
              共 {historyItems.length} 条记录 · 长按单条可删除
            </Text>
            <Pressable
              hitSlop={8}
              onPress={onConfirmClearHistory}
              style={({ pressed }) => [styles.historyClearBtn, { opacity: pressed ? 0.65 : 1 }]}
            >
              <Ionicons name="trash-outline" size={13} color={colors.textSecondary} />
              <Text
                style={[typography.metadata, { color: colors.textSecondary }]}
                maxFontSizeMultiplier={1.35}
              >
                清空
              </Text>
            </Pressable>
          </View>
        ) : null
      }
      renderItem={({ item }) => (
        <TopicCard
          topic={item}
          onPress={onOpenTopic}
          selected={selectedTopicId === item.id}
          onLongPress={onHistoryLongPress}
          onPressNode={onOpenNode}
          onPressMember={onOpenMember}
          showPreview={false}
          timestampLabel={formatViewedTime(item.viewedAt)}
        />
      )}
      ListEmptyComponent={
        !isHistoryLoaded ? (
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
}
