import {
  infiniteQueryOptions,
  noop,
  onlineManager,
  queryOptions,
  type QueryClient,
} from '@tanstack/react-query';

import { nodes, topics } from '@/api/api';
import { QUERY_STALE_TIME } from '@/api/config';
import { queryKeys } from '@/api/queryKeys';
import type { NodeSummary, TopicDetail, TopicSummary } from '@/api/types';
import { invalidatePostPageCache } from '@/api/web';
import { getFeedSortMode, type NodeSortMode } from '@/store/nodeSortPrefs';
import { computeTopicAnchorPage, resolveInitialTopicAnchorPage } from '@/utils/topicAnchorPage';

export { computeTopicAnchorPage, resolveInitialTopicAnchorPage };

export interface ReadScope {
  isAuthenticated: boolean;
  accountKey: string;
}

export function topicOptions(client: QueryClient, topicId: number, { accountKey }: ReadScope) {
  return queryOptions({
    queryKey: queryKeys.topic(topicId),
    queryFn: async ({ signal }): Promise<TopicDetail> => {
      const detail = await topics.get(topicId, signal);
      const preview = client.getQueryData<TopicSummary>(
        queryKeys.topicPreview(topicId, accountKey),
      );
      if (
        preview &&
        !preview.repliesUnknown &&
        typeof preview.replies === 'number' &&
        preview.replies > detail.replies
      ) {
        const perPage =
          detail.commentsPerPage && detail.commentsPerPage > 0 ? detail.commentsPerPage : 10;
        const maxPossible = detail.totalPages ? detail.totalPages * perPage : Infinity;
        if (preview.replies <= maxPossible) {
          return { ...detail, replies: preview.replies };
        }
      }
      return detail;
    },
    placeholderData: (_previousData) =>
      client.getQueryData<TopicDetail>(queryKeys.topicPreview(topicId, accountKey)),
    staleTime: QUERY_STALE_TIME.TOPIC_DETAIL,
  });
}

export function replyOptions(topicId: number, { isAuthenticated }: ReadScope, anchorPage = 1) {
  const safeAnchorPage = Math.max(1, Math.floor(anchorPage));
  return infiniteQueryOptions({
    queryKey: queryKeys.topicReplies(topicId, isAuthenticated, safeAnchorPage),
    queryFn: ({ pageParam, signal }) => topics.replies(topicId, pageParam, signal),
    initialPageParam: safeAnchorPage,
    getPreviousPageParam: (firstPage) => (firstPage.page > 1 ? firstPage.page - 1 : undefined),
    getNextPageParam: (lastPage) => (lastPage.hasMore ? lastPage.page + 1 : undefined),
    staleTime: QUERY_STALE_TIME.REPLIES,
  });
}

/**
 * 从消息通知 / 推送横幅进入帖子时强制丢弃旧的 45s 页面缓存与 5 分钟 React Query 详情/回复缓存，
 * 确保 5 分钟内刚看过的帖子也能立刻拉出最新回复楼层，不会在跳楼层时误判 `hasNextPage: false` 提前放弃。
 */
export function prepareFreshTopicOpen(
  client: QueryClient,
  topic: TopicSummary | number,
  scope: ReadScope,
  floor?: number | null,
) {
  const id = typeof topic === 'number' ? topic : topic.id;
  if (!Number.isSafeInteger(id) || id <= 0) return;

  invalidatePostPageCache(id);
  client.removeQueries({ queryKey: queryKeys.topic(id) });
  client.removeQueries({ queryKey: queryKeys.topicRepliesAll(id) });

  if (typeof topic !== 'number') {
    client.setQueryData(queryKeys.topicPreview(id, scope.accountKey), topic);
  }
  if (!onlineManager.isOnline()) return;

  const anchorPage = computeTopicAnchorPage(floor);
  const detail = topicOptions(client, id, scope);
  void client.query(detail).catch(noop);
  const replies = replyOptions(id, scope, anchorPage);
  void client.infiniteQuery({ ...replies, pages: 1 }).catch(noop);
}

// 只在确认打开主题时调用。摘要单独存放，不能让详情查询误判正文和附言已经加载。
export function prefetchTopic(
  client: QueryClient,
  topic: TopicSummary | number,
  scope: ReadScope,
  options?: { floor?: number | null; forceRefresh?: boolean },
) {
  if (options?.forceRefresh) {
    prepareFreshTopicOpen(client, topic, scope, options.floor);
    return;
  }

  const id = typeof topic === 'number' ? topic : topic.id;
  if (!Number.isSafeInteger(id) || id <= 0) return;

  const detail = topicOptions(client, id, scope);
  if (typeof topic !== 'number') {
    client.setQueryData(queryKeys.topicPreview(id, scope.accountKey), topic);
  }
  if (!onlineManager.isOnline()) return;
  void client.query(detail).catch(noop);

  // 已有多页时交给详情页处理刷新，避免预取重拉所有页或截断已有回复。
  const anchorPage = computeTopicAnchorPage(options?.floor);
  const replies = replyOptions(id, scope, anchorPage);
  if (!client.getQueryData(replies.queryKey)) {
    void client.infiniteQuery({ ...replies, pages: 1 }).catch(noop);
  }
}

export function feedOptions(
  feedKey: string,
  { isAuthenticated }: ReadScope,
  sortBy: NodeSortMode = getFeedSortMode(feedKey),
) {
  return infiniteQueryOptions({
    queryKey: queryKeys.feed(feedKey, isAuthenticated, sortBy),
    queryFn: ({ pageParam, signal }) => topics.feed(feedKey, pageParam, signal, sortBy),
    initialPageParam: 1,
    getNextPageParam: (lastPage) => (lastPage.hasMore ? lastPage.page + 1 : undefined),
    staleTime: QUERY_STALE_TIME.FEED,
  });
}

export function nodeDetailOptions(
  client: QueryClient,
  node: NodeSummary | string,
  options?: { hasWebSession?: boolean },
) {
  const name = typeof node === 'string' ? node : node.name;
  return queryOptions({
    queryKey: queryKeys.node(name),
    queryFn: () => nodes.get(name),
    initialData: () => {
      if (typeof node !== 'string') return node;
      const lower = name.toLowerCase();
      const matches = (item: NodeSummary) => item.name.toLowerCase() === lower;
      return (
        client.getQueryData<NodeSummary[]>(queryKeys.allNodes())?.find(matches) ??
        (options?.hasWebSession
          ? client.getQueryData<NodeSummary[]>(queryKeys.favoriteNodes())?.find(matches)
          : undefined)
      );
    },
    // 列表摘要可立即展示标题/图标，但不能阻止首次请求完整版块详情。
    initialDataUpdatedAt: 0,
    staleTime: QUERY_STALE_TIME.NODE,
  });
}
