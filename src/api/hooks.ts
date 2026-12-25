import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
  type InfiniteData,
} from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';

import { auth, members, messages, nodes, notifications, search, topics } from '@/api/api';
import { QUERY_STALE_TIME } from '@/api/config';
import { HOT_LIST_META_MAP, type HotListKind } from '@/api/hotList';
import type { BalanceInfo, DailyCheckinStatus } from '@/api/parsers';
import { isWithinUnreadMutationCooldown, noteUnreadStateMutated } from '@/api/unreadCooldown';
import { queryKeys } from '@/api/queryKeys';
import { feedOptions, nodeDetailOptions, replyOptions, topicOptions } from '@/api/readingQueries';
import type {
  EditReplyParams,
  EditTopicParams,
  Member,
  NodeSummary,
  NotificationItem,
  NotificationTabCategory,
  NotificationUnreadCounts,
  PaginatedResult,
  Reply,
  PrivateMessage,
  PrivateMessageThread,
  TopicDetail,
  TopicSummary,
} from '@/api/types';
import {
  invalidatePostPageCache,
  type CreateTopicParams,
  type MemberActionState,
  type TopicActionState,
} from '@/api/web';
import { useAuth } from '@/store/AuthProvider';
import { useNodeSortMode } from '@/store/nodeSortPrefs';

const MEMBER_COLD_START_DEFER_MS = 1_500;
let memberColdStartReady = false;

export function useCurrentMember(options?: { deferOnColdStart?: boolean; enabled?: boolean }) {
  const { isHydrated, isAuthenticated } = useAuth();
  const enabled = options?.enabled ?? true;
  const shouldDefer = Boolean(options?.deferOnColdStart);
  const [coldStartReady, setColdStartReady] = useState(() => !shouldDefer || memberColdStartReady);

  useEffect(() => {
    if (!enabled || !shouldDefer || coldStartReady || !isHydrated || !isAuthenticated) return;
    const timer = setTimeout(() => {
      memberColdStartReady = true;
      setColdStartReady(true);
    }, MEMBER_COLD_START_DEFER_MS);
    return () => clearTimeout(timer);
  }, [coldStartReady, enabled, isAuthenticated, isHydrated, shouldDefer]);

  return useQuery({
    queryKey: queryKeys.me(),
    queryFn: () => auth.me(),
    enabled: isHydrated && isAuthenticated && enabled && (!shouldDefer || coldStartReady),
    staleTime: QUERY_STALE_TIME.MEMBER,
  });
}

export function useTopicsFeed(feedKey: string) {
  const { isAuthenticated, isHydrated, accountKey } = useAuth();
  const nodeName = feedKey.startsWith('node:') ? feedKey.slice(5) : null;
  const nodeSortMode = useNodeSortMode(nodeName);
  const sortBy = feedKey === 'hot' ? 'postTime' : feedKey === 'latest' ? 'replyTime' : nodeSortMode;
  return useInfiniteQuery({
    ...feedOptions(feedKey, { isAuthenticated, accountKey }, sortBy),
    enabled: isHydrated,
  });
}

/** 首页顶部「今日热议」：24 小时真实热榜 + 本地热度自动兜底。 */
export function useTrendingTopics(limit = 10) {
  const { isHydrated } = useAuth();
  return useQuery({
    queryKey: queryKeys.trending(limit),
    queryFn: () => topics.trending(limit),
    enabled: isHydrated,
    staleTime: 5 * 60 * 1000,
  });
}

/** 社区三档热榜（实时榜 2h / 日榜 24h / 周榜 7d）+ 本地自动兜底。 */
export function useHotList(kind: HotListKind = 'daily', enabled = true) {
  const { isHydrated } = useAuth();
  return useQuery({
    queryKey: queryKeys.hotList(kind),
    queryFn: ({ signal }) => topics.hotList(kind, { signal }),
    enabled: isHydrated && enabled,
    staleTime: HOT_LIST_META_MAP[kind].cacheTtlMs,
  });
}

export function useAllNodes(enabled = true) {
  const { isHydrated } = useAuth();
  return useQuery({
    queryKey: queryKeys.allNodes(),
    queryFn: () => nodes.list(),
    enabled: isHydrated && enabled,
    staleTime: QUERY_STALE_TIME.NODE,
  });
}

export function useNodeDetail(nodeName: string) {
  const client = useQueryClient();
  const { isHydrated, hasWebSession } = useAuth();
  return useQuery({
    ...nodeDetailOptions(client, nodeName, { hasWebSession }),
    enabled: isHydrated && Boolean(nodeName),
  });
}

export function useNodeTopics(nodeName: string) {
  const { isAuthenticated, isHydrated } = useAuth();
  const sortBy = useNodeSortMode(nodeName);
  return useInfiniteQuery({
    queryKey: queryKeys.nodeTopics(nodeName, isAuthenticated, sortBy),
    queryFn: ({ pageParam, signal }) => nodes.topics(nodeName, pageParam, signal, sortBy),
    initialPageParam: 1,
    getNextPageParam: (lastPage) => (lastPage.hasMore ? lastPage.page + 1 : undefined),
    enabled: isHydrated && Boolean(nodeName),
    staleTime: QUERY_STALE_TIME.FEED,
  });
}

export function useTopicDetail(topicId: number) {
  const { isHydrated, isAuthenticated, accountKey } = useAuth();
  const client = useQueryClient();
  return useQuery({
    ...topicOptions(client, topicId, { isAuthenticated, accountKey }),
    enabled: isHydrated && topicId > 0,
  });
}

export function useTopicReplies(topicId: number, anchorPage = 1) {
  const { isAuthenticated, isHydrated, accountKey } = useAuth();
  return useInfiniteQuery({
    ...replyOptions(topicId, { isAuthenticated, accountKey }, anchorPage),
    enabled: isHydrated && topicId > 0,
  });
}

function getTopicRepliesQueryPrefix(topicId: number) {
  return queryKeys.topicRepliesAll(topicId);
}

export function useTopicActionState(topicId: number) {
  const { isHydrated, hasWebSession } = useAuth();
  return useQuery({
    queryKey: queryKeys.topicActionState(topicId),
    queryFn: () => topics.actionState(topicId),
    enabled: isHydrated && hasWebSession && topicId > 0,
    staleTime: QUERY_STALE_TIME.TOPIC_DETAIL,
  });
}

export function useToggleFavoriteTopic(topicId: number) {
  const queryClient = useQueryClient();
  const key = queryKeys.topicActionState(topicId);

  return useMutation({
    mutationFn: (params: { currentlyCollected: boolean; once?: string }) =>
      topics.toggleFavorite(topicId, params.currentlyCollected, params.once),
    onMutate: async ({ currentlyCollected }) => {
      await queryClient.cancelQueries({ queryKey: key });
      const previous = queryClient.getQueryData<TopicActionState>(key);
      queryClient.setQueryData<TopicActionState>(key, (prev) => ({
        ...prev,
        once: prev?.once,
        isCollected: !currentlyCollected,
        isThanked: prev?.isThanked ?? false,
        thankedReplyIds: prev?.thankedReplyIds ?? [],
        replyThanksMap: prev?.replyThanksMap ?? {},
      }));
      return { previous };
    },
    onError: (_err, _vars, ctx) => {
      queryClient.setQueryData(key, ctx?.previous);
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: key });
      void queryClient.invalidateQueries({ queryKey: queryKeys.favoriteTopics() });
    },
  });
}

export function useThankTopic(topicId: number) {
  const queryClient = useQueryClient();
  const key = queryKeys.topicActionState(topicId);
  const topicKey = queryKeys.topic(topicId);

  return useMutation({
    mutationKey: ['thankTopic', topicId],
    mutationFn: (params?: string | { once?: string; reaction?: 'upvote' | 'chickenLeg' }) => {
      if (typeof params === 'string' || params === undefined) {
        return topics.thank(topicId, params, 'chickenLeg');
      }
      return topics.thank(topicId, params.once, params.reaction ?? 'chickenLeg');
    },
    onMutate: async (params) => {
      const reaction: 'upvote' | 'chickenLeg' =
        typeof params === 'object' && params !== null
          ? (params.reaction ?? 'chickenLeg')
          : 'chickenLeg';
      await Promise.all([
        queryClient.cancelQueries({ queryKey: key }),
        queryClient.cancelQueries({ queryKey: topicKey }),
      ]);
      const previous = queryClient.getQueryData<TopicActionState>(key);
      const previousTopic = queryClient.getQueryData<TopicDetail>(topicKey);
      queryClient.setQueryData<TopicActionState>(key, (prev) => ({
        ...prev,
        once: prev?.once,
        isCollected: prev?.isCollected ?? false,
        isThanked: true,
        isUpvoted:
          reaction === 'upvote' ? true : (prev?.isUpvoted ?? previousTopic?.isLiked ?? false),
        isChickenLegged:
          reaction === 'chickenLeg'
            ? true
            : (prev?.isChickenLegged ?? previousTopic?.isChickenLegged ?? false),
        thankedReplyIds: prev?.thankedReplyIds ?? [],
        replyThanksMap: prev?.replyThanksMap ?? {},
      }));
      queryClient.setQueryData<TopicDetail | undefined>(topicKey, (prev) => {
        if (!prev) return prev;
        if (reaction === 'upvote') {
          return {
            ...prev,
            isLiked: true,
            likeCount: prev.isLiked ? prev.likeCount : (prev.likeCount ?? 0) + 1,
          };
        }
        return {
          ...prev,
          isChickenLegged: true,
          chickenLegCount: prev.isChickenLegged
            ? prev.chickenLegCount
            : (prev.chickenLegCount ?? 0) + 1,
        };
      });
      return { previous, previousTopic };
    },
    onError: (_err, _vars, ctx) => {
      queryClient.setQueryData(key, ctx?.previous);
      if (ctx?.previousTopic !== undefined) {
        queryClient.setQueryData(topicKey, ctx.previousTopic);
      }
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: key });
      void queryClient.invalidateQueries({ queryKey: topicKey });
      void queryClient.invalidateQueries({ queryKey: queryKeys.balance() });
    },
  });
}

export function useThankReply(topicId: number) {
  const queryClient = useQueryClient();
  const actionStateKey = queryKeys.topicActionState(topicId);
  const repliesPrefix = getTopicRepliesQueryPrefix(topicId);

  return useMutation({
    mutationKey: ['thankReply', topicId],
    mutationFn: (params: {
      replyId: number;
      once?: string;
      currentThanks?: number;
      reaction?: 'upvote' | 'chickenLeg';
    }) => topics.thankReply(topicId, params.replyId, params.once, params.reaction ?? 'chickenLeg'),
    onMutate: async ({ replyId, currentThanks, reaction: rawReaction }) => {
      const reaction = rawReaction ?? 'chickenLeg';
      await Promise.all([
        queryClient.cancelQueries({ queryKey: actionStateKey }),
        queryClient.cancelQueries({ queryKey: repliesPrefix }),
      ]);

      const previousActionState = queryClient.getQueryData<TopicActionState>(actionStateKey);
      const matchingRepliesQueries = queryClient.getQueriesData<
        InfiniteData<PaginatedResult<Reply>>
      >({
        queryKey: repliesPrefix,
      });

      let existingReply: Reply | undefined;
      for (const [, data] of matchingRepliesQueries) {
        if (!data) continue;
        for (const page of data.pages) {
          const found = page.items.find((item) => item.id === replyId);
          if (found) {
            existingReply = found;
            break;
          }
        }
        if (existingReply) break;
      }

      const hadActionState = previousActionState !== undefined;
      const prevActionThanked = (previousActionState?.thankedReplyIds ?? []).includes(replyId);
      const prevActionUpvoted = (previousActionState?.upvotedReplyIds ?? []).includes(replyId);
      const prevActionChickenLegged = (previousActionState?.chickenLeggedReplyIds ?? []).includes(
        replyId,
      );
      const prevMapCount = previousActionState?.replyThanksMap?.[replyId];
      const prevReplyThanked = existingReply?.thanked;
      const prevReplyLiked = existingReply?.isLiked;
      const prevReplyChickenLegged = existingReply?.isChickenLegged;
      const prevReplyThanks = existingReply?.thanks;

      const alreadyThisReaction =
        reaction === 'upvote'
          ? Boolean(prevReplyLiked) || prevActionUpvoted
          : Boolean(prevReplyChickenLegged) || prevActionChickenLegged;
      const baseCount = Math.max(prevMapCount ?? 0, prevReplyThanks ?? 0, currentThanks ?? 0);
      const nextCount = alreadyThisReaction ? baseCount : baseCount + 1;

      queryClient.setQueryData<TopicActionState>(actionStateKey, (prev) => {
        const prevMap = prev?.replyThanksMap ?? {};
        return {
          ...prev,
          once: prev?.once,
          isCollected: prev?.isCollected ?? false,
          isThanked: prev?.isThanked ?? false,
          thankedReplyIds: Array.from(new Set([...(prev?.thankedReplyIds ?? []), replyId])),
          upvotedReplyIds:
            reaction === 'upvote'
              ? Array.from(new Set([...(prev?.upvotedReplyIds ?? []), replyId]))
              : prev?.upvotedReplyIds,
          chickenLeggedReplyIds:
            reaction === 'chickenLeg'
              ? Array.from(new Set([...(prev?.chickenLeggedReplyIds ?? []), replyId]))
              : prev?.chickenLeggedReplyIds,
          replyThanksMap: { ...prevMap, [replyId]: nextCount },
        };
      });

      queryClient.setQueriesData<InfiniteData<PaginatedResult<Reply>>>(
        { queryKey: repliesPrefix },
        (prev) => {
          if (!prev) return prev;
          return {
            ...prev,
            pages: prev.pages.map((page) => {
              const hasTarget = page.items.some((item) => item.id === replyId);
              if (!hasTarget) return page;
              return {
                ...page,
                items: page.items.map((item) =>
                  item.id === replyId
                    ? {
                        ...item,
                        thanked: true,
                        isLiked: reaction === 'upvote' ? true : item.isLiked,
                        isChickenLegged: reaction === 'chickenLeg' ? true : item.isChickenLegged,
                        thanks: nextCount,
                      }
                    : item,
                ),
              };
            }),
          };
        },
      );

      return {
        replyId,
        hadActionState,
        prevActionThanked,
        prevActionUpvoted,
        prevActionChickenLegged,
        prevMapCount,
        prevReplyThanked,
        prevReplyLiked,
        prevReplyChickenLegged,
        prevReplyThanks,
      };
    },
    onError: (_err, _vars, ctx) => {
      if (!ctx) return;

      queryClient.setQueryData<TopicActionState | undefined>(actionStateKey, (current) => {
        if (!current) return current;
        if (!ctx.hadActionState && !current.once && !current.isCollected && !current.isThanked) {
          const remainingIds = current.thankedReplyIds.filter((id) => id !== ctx.replyId);
          if (remainingIds.length === 0) return undefined;
        }

        const nextIds = ctx.prevActionThanked
          ? Array.from(new Set([...current.thankedReplyIds, ctx.replyId]))
          : current.thankedReplyIds.filter((id) => id !== ctx.replyId);
        const nextUpvotedIds = ctx.prevActionUpvoted
          ? Array.from(new Set([...(current.upvotedReplyIds ?? []), ctx.replyId]))
          : (current.upvotedReplyIds ?? []).filter((id) => id !== ctx.replyId);
        const nextChickenLeggedIds = ctx.prevActionChickenLegged
          ? Array.from(new Set([...(current.chickenLeggedReplyIds ?? []), ctx.replyId]))
          : (current.chickenLeggedReplyIds ?? []).filter((id) => id !== ctx.replyId);

        const nextMap = { ...current.replyThanksMap };
        if (ctx.prevMapCount === undefined) {
          delete nextMap[ctx.replyId];
        } else {
          nextMap[ctx.replyId] = ctx.prevMapCount;
        }

        return {
          ...current,
          thankedReplyIds: nextIds,
          upvotedReplyIds: nextUpvotedIds,
          chickenLeggedReplyIds: nextChickenLeggedIds,
          replyThanksMap: nextMap,
        };
      });

      queryClient.setQueriesData<InfiniteData<PaginatedResult<Reply>>>(
        { queryKey: repliesPrefix },
        (current) => {
          if (!current) return current;
          return {
            ...current,
            pages: current.pages.map((page) => {
              const hasTarget = page.items.some((item) => item.id === ctx.replyId);
              if (!hasTarget) return page;
              return {
                ...page,
                items: page.items.map((item) =>
                  item.id === ctx.replyId
                    ? {
                        ...item,
                        thanked: ctx.prevReplyThanked,
                        isLiked: ctx.prevReplyLiked,
                        isChickenLegged: ctx.prevReplyChickenLegged,
                        thanks: ctx.prevReplyThanks,
                      }
                    : item,
                ),
              };
            }),
          };
        },
      );
    },
    onSettled: () => {
      if (queryClient.isMutating({ mutationKey: ['thankReply', topicId] }) <= 1) {
        void queryClient.invalidateQueries({ queryKey: actionStateKey });
        void queryClient.invalidateQueries({ queryKey: queryKeys.balance() });
      }
    },
  });
}

export function useCreateReply(topicId: number) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (content: string) => topics.reply(topicId, content),
    onSuccess: (newReply) => {
      invalidatePostPageCache(topicId);
      const repliesPrefix = getTopicRepliesQueryPrefix(topicId);
      const topicKey = queryKeys.topic(topicId);
      const tailPagesToRefresh = new Set<number>();

      queryClient.setQueriesData<InfiniteData<PaginatedResult<Reply>>>(
        { queryKey: repliesPrefix },
        (prev) => {
          if (!prev || prev.pages.length === 0) return prev;
          const alreadyExists = prev.pages.some((p) => p.items.some((r) => r.id === newReply.id));
          if (alreadyExists) return prev;
          const lastIdx = prev.pages.length - 1;
          const lastPage = prev.pages[lastIdx];
          if (lastPage.hasMore) return prev;
          tailPagesToRefresh.add(lastPage.page);
          const maxFloor = prev.pages.reduce(
            (max, p) => p.items.reduce((m, r) => Math.max(m, r.floor ?? 0), max),
            0,
          );
          const totalLoaded = prev.pages.reduce((sum, p) => sum + p.items.length, 0);
          const appended: Reply = {
            ...newReply,
            floor: newReply.floor ?? Math.max(maxFloor, totalLoaded) + 1,
          };
          return {
            ...prev,
            pages: prev.pages.map((p, idx) =>
              idx === lastIdx ? { ...p, items: [...p.items, appended] } : p,
            ),
          };
        },
      );

      queryClient.setQueryData<{ replies?: number } | undefined>(topicKey, (prev) =>
        prev ? { ...prev, replies: (prev.replies ?? 0) + 1 } : prev,
      );

      // 只静默刷新主楼元数据与已处于末尾的那一页，避免长帖发表回复后串行重拉全部历史分页
      void queryClient.invalidateQueries({ queryKey: topicKey });
      for (const pageNum of tailPagesToRefresh) {
        void topics
          .replies(topicId, pageNum)
          .then((freshPage) => {
            queryClient.setQueriesData<InfiniteData<PaginatedResult<Reply>>>(
              { queryKey: repliesPrefix },
              (prev) => {
                if (!prev) return prev;
                const idx = prev.pages.findIndex((p) => p.page === pageNum);
                if (idx < 0) return prev;
                return {
                  ...prev,
                  pages: prev.pages.map((p, i) => (i === idx ? freshPage : p)),
                };
              },
            );
          })
          .catch(() => {
            // keep optimistic reply on transient failure
          });
      }
    },
  });
}

export function useEditReply(topicId: number) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (params: Omit<EditReplyParams, 'topicId'>) =>
      topics.editReply({ topicId, ...params }),
    onSuccess: () => {
      invalidatePostPageCache(topicId);
      void queryClient.invalidateQueries({
        queryKey: getTopicRepliesQueryPrefix(topicId),
      });
      void queryClient.invalidateQueries({
        queryKey: queryKeys.topic(topicId),
      });
    },
  });
}

export function useEditTopic(topicId: number) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (params: Omit<EditTopicParams, 'topicId'>) =>
      topics.editTopic({ topicId, ...params }),
    onSuccess: () => {
      invalidatePostPageCache(topicId);
      void queryClient.invalidateQueries({
        queryKey: queryKeys.topic(topicId),
      });
      void queryClient.invalidateQueries({
        queryKey: getTopicRepliesQueryPrefix(topicId),
      });
      void queryClient.invalidateQueries({
        queryKey: queryKeys.feeds(),
      });
    },
  });
}

export function useCreateTopic() {
  const queryClient = useQueryClient();
  const { isAuthenticated, accountKey, webSession } = useAuth();

  return useMutation({
    mutationFn: (params: CreateTopicParams) => topics.create(params),
    onSuccess: (result, variables) => {
      const topicId = result.topicId;
      if (topicId && topicId > 0) {
        const cachedMe = queryClient.getQueryData<Member>(queryKeys.me());
        const cachedNodes = queryClient.getQueryData<NodeSummary[]>(queryKeys.allNodes());
        const matchedNode = cachedNodes?.find((n) => n.name === variables.nodeName);
        const nowSec = Math.floor(Date.now() / 1000);

        const seededTopic: TopicDetail = {
          id: topicId,
          title: variables.title.trim(),
          content: variables.content.trim(),
          rawMarkdown: variables.content,
          url: `https://www.nodeseek.com/post-${topicId}-1`,
          replies: 0,
          created: nowSec,
          isMe: true,
          member: {
            id: webSession?.uid ?? cachedMe?.id,
            username: cachedMe?.username || webSession?.username || '我',
            avatar: webSession?.avatar ?? cachedMe?.avatar,
            isPro: cachedMe?.isPro,
          },
          node: {
            name: variables.nodeName,
            title: matchedNode?.title ?? variables.nodeName,
            avatar: matchedNode?.avatar,
          },
        };

        queryClient.setQueryData<TopicDetail>(queryKeys.topic(topicId), seededTopic);
        queryClient.setQueryData<TopicSummary>(
          queryKeys.topicPreview(topicId, accountKey),
          seededTopic,
        );
        queryClient.setQueryData<InfiniteData<PaginatedResult<Reply>>>(
          queryKeys.topicReplies(topicId, isAuthenticated),
          {
            pages: [{ items: [], page: 1, hasMore: false, source: 'web' }],
            pageParams: [1],
          },
        );
      }

      void queryClient.invalidateQueries({ queryKey: queryKeys.feeds() });
      void queryClient.invalidateQueries({ queryKey: queryKeys.node(variables.nodeName) });
    },
  });
}

export { isWithinUnreadMutationCooldown, noteUnreadStateMutated };

export function useNotificationUnreadCounts(enabled = true) {
  const { isHydrated, isAuthenticated, hasWebSession } = useAuth();
  const queryClient = useQueryClient();

  return useQuery({
    queryKey: queryKeys.notificationUnreadCounts(),
    queryFn: async () => {
      const prevCounts = queryClient.getQueryData<NotificationUnreadCounts>(
        queryKeys.notificationUnreadCounts(),
      );
      const counts = await notifications.unreadCount();
      queryClient.setQueryData<BalanceInfo | null>(queryKeys.balance(), (prev) =>
        prev ? { ...prev, unreadNotifications: counts.total } : prev,
      );
      if (
        prevCounts &&
        (prevCounts.total !== counts.total ||
          prevCounts.reply !== counts.reply ||
          prevCounts.atMe !== counts.atMe ||
          prevCounts.message !== counts.message) &&
        queryClient.getQueryState(queryKeys.notifications()) !== undefined
      ) {
        void queryClient.invalidateQueries({ queryKey: queryKeys.notifications() });
      }
      return counts;
    },
    enabled: isHydrated && isAuthenticated && hasWebSession && enabled,
    staleTime: 10_000,
    refetchInterval: 90 * 1000,
    refetchIntervalInBackground: false,
  });
}

export function useNotifications(enabled = true) {
  const { isHydrated, isAuthenticated } = useAuth();
  return useInfiniteQuery({
    queryKey: queryKeys.notifications(),
    queryFn: ({ pageParam, signal }) => notifications.list(pageParam, signal),
    initialPageParam: 1,
    getNextPageParam: (lastPage) => (lastPage.hasMore ? lastPage.page + 1 : undefined),
    enabled: isHydrated && isAuthenticated && enabled,
    staleTime: QUERY_STALE_TIME.NOTIFICATIONS,
  });
}

export function useMarkNotificationViewed() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (item: Pick<NotificationItem, 'id' | 'once' | 'tab' | 'isUnread'>) =>
      notifications.markViewed(item.id, item.once),
    onMutate: async (item) => {
      noteUnreadStateMutated();
      await Promise.all([
        queryClient.cancelQueries({ queryKey: queryKeys.notifications() }),
        queryClient.cancelQueries({ queryKey: queryKeys.notificationUnreadCounts() }),
      ]);

      const previousList = queryClient.getQueryData<
        InfiniteData<PaginatedResult<NotificationItem>>
      >(queryKeys.notifications());
      const previousCounts = queryClient.getQueryData<NotificationUnreadCounts>(
        queryKeys.notificationUnreadCounts(),
      );
      const previousBalance = queryClient.getQueryData<BalanceInfo | null>(queryKeys.balance());

      let wasUnread = Boolean(item.isUnread);
      if (previousList) {
        queryClient.setQueryData<InfiniteData<PaginatedResult<NotificationItem>>>(
          queryKeys.notifications(),
          {
            ...previousList,
            pages: previousList.pages.map((page) => ({
              ...page,
              items: page.items.map((row) => {
                if (row.id !== item.id) return row;
                if (row.isUnread) wasUnread = true;
                return { ...row, isUnread: false };
              }),
            })),
          },
        );
      }

      if (wasUnread) {
        const tabKey: NotificationTabCategory = item.tab ?? 'reply';
        if (previousCounts) {
          const nextTabCount = Math.max(0, previousCounts[tabKey] - 1);
          const nextCounts: NotificationUnreadCounts = {
            ...previousCounts,
            [tabKey]: nextTabCount,
            total: Math.max(
              0,
              (tabKey === 'reply' ? nextTabCount : previousCounts.reply) +
                (tabKey === 'atMe' ? nextTabCount : previousCounts.atMe) +
                (tabKey === 'message' ? nextTabCount : previousCounts.message),
            ),
          };
          queryClient.setQueryData(queryKeys.notificationUnreadCounts(), nextCounts);
        }
        queryClient.setQueryData<BalanceInfo | null>(queryKeys.balance(), (prev) =>
          prev
            ? {
                ...prev,
                unreadNotifications: Math.max(0, (prev.unreadNotifications ?? 1) - 1),
              }
            : prev,
        );
      }

      return { previousList, previousCounts, previousBalance };
    },
    onError: (_err, _item, ctx) => {
      if (ctx?.previousList) {
        queryClient.setQueryData(queryKeys.notifications(), ctx.previousList);
      }
      if (ctx?.previousCounts) {
        queryClient.setQueryData(queryKeys.notificationUnreadCounts(), ctx.previousCounts);
      }
      if (ctx?.previousBalance !== undefined) {
        queryClient.setQueryData(queryKeys.balance(), ctx.previousBalance);
      }
    },
    onSettled: () => {
      noteUnreadStateMutated();
      void queryClient.invalidateQueries({ queryKey: queryKeys.notificationUnreadCounts() });
    },
  });
}

export function useMarkAllNotificationsViewed() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (scope: NotificationTabCategory | 'all' = 'all') =>
      notifications.markAllViewed(scope),
    onMutate: async (scope = 'all') => {
      noteUnreadStateMutated();
      await Promise.all([
        queryClient.cancelQueries({ queryKey: queryKeys.notifications() }),
        queryClient.cancelQueries({ queryKey: queryKeys.notificationUnreadCounts() }),
      ]);

      const previousList = queryClient.getQueryData<
        InfiniteData<PaginatedResult<NotificationItem>>
      >(queryKeys.notifications());
      const previousCounts = queryClient.getQueryData<NotificationUnreadCounts>(
        queryKeys.notificationUnreadCounts(),
      );
      const previousBalance = queryClient.getQueryData<BalanceInfo | null>(queryKeys.balance());

      if (previousList) {
        queryClient.setQueryData<InfiniteData<PaginatedResult<NotificationItem>>>(
          queryKeys.notifications(),
          {
            ...previousList,
            pages: previousList.pages.map((page) => ({
              ...page,
              items: page.items.map((row) => {
                if (scope === 'all' || (row.tab ?? 'reply') === scope) {
                  return { ...row, isUnread: false };
                }
                return row;
              }),
            })),
          },
        );
      }

      const nextCounts: NotificationUnreadCounts =
        scope === 'all' || !previousCounts
          ? { reply: 0, atMe: 0, message: 0, total: 0 }
          : {
              ...previousCounts,
              [scope]: 0,
              total:
                (scope === 'reply' ? 0 : previousCounts.reply) +
                (scope === 'atMe' ? 0 : previousCounts.atMe) +
                (scope === 'message' ? 0 : previousCounts.message),
            };
      queryClient.setQueryData(queryKeys.notificationUnreadCounts(), nextCounts);
      queryClient.setQueryData<BalanceInfo | null>(queryKeys.balance(), (prev) =>
        prev ? { ...prev, unreadNotifications: nextCounts.total } : prev,
      );

      return { previousList, previousCounts, previousBalance };
    },
    onError: (_err, _scope, ctx) => {
      if (ctx?.previousList) {
        queryClient.setQueryData(queryKeys.notifications(), ctx.previousList);
      }
      if (ctx?.previousCounts) {
        queryClient.setQueryData(queryKeys.notificationUnreadCounts(), ctx.previousCounts);
      }
      if (ctx?.previousBalance !== undefined) {
        queryClient.setQueryData(queryKeys.balance(), ctx.previousBalance);
      }
    },
    onSettled: () => {
      noteUnreadStateMutated();
      void queryClient.invalidateQueries({ queryKey: queryKeys.notificationUnreadCounts() });
      void queryClient.invalidateQueries({ queryKey: queryKeys.notifications() });
    },
  });
}

export function useDeleteNotification() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (params: { id: number; once?: string } | number) => {
      if (typeof params === 'number') {
        return notifications.remove(params);
      }
      return notifications.remove(params.id, params.once);
    },
    onMutate: async (params) => {
      const notificationId = typeof params === 'number' ? params : params.id;
      await queryClient.cancelQueries({ queryKey: queryKeys.notifications() });
      const previous = queryClient.getQueryData<InfiniteData<PaginatedResult<NotificationItem>>>(
        queryKeys.notifications(),
      );

      if (previous) {
        queryClient.setQueryData<InfiniteData<PaginatedResult<NotificationItem>>>(
          queryKeys.notifications(),
          {
            ...previous,
            pages: previous.pages.map((page) => ({
              ...page,
              items: page.items.filter((item) => item.id !== notificationId),
            })),
          },
        );
      }

      return { previous };
    },
    onError: (_err, _id, context) => {
      if (context?.previous) {
        queryClient.setQueryData(queryKeys.notifications(), context.previous);
      }
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.notifications() });
    },
  });
}

export function useMemberProfile(username?: string) {
  const { isHydrated } = useAuth();
  return useQuery({
    queryKey: queryKeys.member(username ?? ''),
    queryFn: () => members.get(username!),
    enabled: isHydrated && Boolean(username),
    staleTime: QUERY_STALE_TIME.MEMBER,
  });
}

export function useMemberTopics(username?: string, enabled = true, knownTotal?: number) {
  return useInfiniteQuery({
    queryKey: queryKeys.memberTopics(username ?? ''),
    queryFn: ({ pageParam }) => members.topics(username!, pageParam),
    initialPageParam: 1,
    getNextPageParam: (lastPage) => {
      if (lastPage.items.length === 0) return undefined;
      if (lastPage.hasMore) return lastPage.page + 1;
      if (typeof knownTotal === 'number' && lastPage.page * 15 < knownTotal) {
        return lastPage.page + 1;
      }
      return undefined;
    },
    enabled: Boolean(username) && enabled,
    staleTime: QUERY_STALE_TIME.FEED,
  });
}

export function useMemberReplies(username?: string, enabled = true, knownTotal?: number) {
  return useInfiniteQuery({
    queryKey: queryKeys.memberReplies(username ?? ''),
    queryFn: ({ pageParam }) => members.replies(username!, pageParam),
    initialPageParam: 1,
    getNextPageParam: (lastPage) => {
      if (lastPage.items.length === 0) return undefined;
      if (lastPage.hasMore) return lastPage.page + 1;
      if (typeof knownTotal === 'number' && lastPage.page * 15 < knownTotal) {
        return lastPage.page + 1;
      }
      return undefined;
    },
    enabled: Boolean(username) && enabled,
    staleTime: QUERY_STALE_TIME.FEED,
  });
}

export function useFavoriteTopics(enabled = true) {
  const { isHydrated, hasWebSession } = useAuth();
  return useInfiniteQuery({
    queryKey: queryKeys.favoriteTopics(),
    queryFn: ({ pageParam }) => members.favoriteTopics(pageParam),
    initialPageParam: 1,
    getNextPageParam: (lastPage) => (lastPage.hasMore ? lastPage.page + 1 : undefined),
    enabled: isHydrated && hasWebSession && enabled,
    staleTime: QUERY_STALE_TIME.FEED,
  });
}

export function useFavoriteNodes(enabled = true) {
  const { isHydrated, hasWebSession } = useAuth();
  return useQuery({
    queryKey: queryKeys.favoriteNodes(),
    queryFn: () => members.favoriteNodes(),
    enabled: isHydrated && hasWebSession && enabled,
    staleTime: QUERY_STALE_TIME.NODE,
  });
}

export function useMyBalance(enabled = true) {
  const { isHydrated, hasWebSession } = useAuth();
  return useQuery({
    queryKey: queryKeys.balance(),
    queryFn: () => members.balance(),
    enabled: isHydrated && hasWebSession && enabled,
    staleTime: 2 * 60 * 1000,
    refetchInterval: 5 * 60 * 1000,
    refetchIntervalInBackground: false,
  });
}

export function useDailyCheckinStatus(enabled = true) {
  const { isHydrated, hasWebSession } = useAuth();
  return useQuery({
    queryKey: queryKeys.checkinStatus(),
    queryFn: () => members.checkinStatus(),
    enabled: isHydrated && hasWebSession && enabled,
    staleTime: 5 * 60 * 1000,
  });
}

export function useDailyCheckin() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationKey: ['dailyCheckin'],
    mutationFn: () => members.checkin(),
    onSuccess: (result) => {
      queryClient.setQueryData<DailyCheckinStatus | null>(queryKeys.checkinStatus(), (prev) => ({
        checkedIn: result.checkedIn,
        streakDays: result.streakDays ?? prev?.streakDays,
      }));
      if (result.balance) {
        queryClient.setQueryData(queryKeys.balance(), result.balance);
      } else {
        void queryClient.invalidateQueries({ queryKey: queryKeys.balance() });
      }
    },
  });
}

export function useMemberActionState(username?: string, enabled = true) {
  const { isHydrated, hasWebSession } = useAuth();
  return useQuery({
    queryKey: queryKeys.memberActionState(username ?? ''),
    queryFn: () => members.actionState(username!),
    enabled: isHydrated && hasWebSession && Boolean(username) && enabled,
    staleTime: 60 * 1000,
  });
}

export function useToggleFollowMember(username: string) {
  const queryClient = useQueryClient();
  const key = queryKeys.memberActionState(username);

  return useMutation({
    mutationFn: (params: { currentlyFollowing: boolean; memberId?: number }) =>
      members.toggleFollow(username, params.currentlyFollowing, params.memberId),
    onMutate: async ({ currentlyFollowing }) => {
      await queryClient.cancelQueries({ queryKey: key });
      const previous = queryClient.getQueryData<MemberActionState>(key);
      queryClient.setQueryData<MemberActionState>(key, (prev) => ({
        memberId: prev?.memberId,
        once: prev?.once,
        isFollowing: !currentlyFollowing,
      }));
      return { previous };
    },
    onError: (_err, _vars, ctx) => {
      if (ctx?.previous) {
        queryClient.setQueryData(key, ctx.previous);
      }
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: key });
    },
  });
}

export function useSearchTopics(query: string) {
  const trimmed = query.trim();
  return useInfiniteQuery({
    queryKey: queryKeys.searchTopics(trimmed),
    queryFn: ({ pageParam }) => search.topics(trimmed, pageParam),
    initialPageParam: 1,
    getNextPageParam: (lastPage) => (lastPage.hasMore ? lastPage.page + 1 : undefined),
    enabled: trimmed.length > 0,
    staleTime: QUERY_STALE_TIME.FEED,
  });
}

/** 与某位用户的私信会话（停留在会话页时每 15 秒轮询一次） */
export function useMessageThread(peerUid: number) {
  const { hasWebSession } = useAuth();
  const queryClient = useQueryClient();
  const invalidateTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (invalidateTimerRef.current) {
        clearTimeout(invalidateTimerRef.current);
        invalidateTimerRef.current = null;
      }
    };
  }, []);

  return useQuery({
    queryKey: queryKeys.messageThread(peerUid),
    queryFn: async ({ signal }) => {
      const data = await messages.thread(peerUid);
      if (!signal.aborted && data.messages.some((m) => !m.isMine && !m.viewed)) {
        noteUnreadStateMutated();
        if (invalidateTimerRef.current) {
          clearTimeout(invalidateTimerRef.current);
        }
        invalidateTimerRef.current = setTimeout(() => {
          invalidateTimerRef.current = null;
          void queryClient.invalidateQueries({ queryKey: queryKeys.notificationUnreadCounts() });
          void queryClient.invalidateQueries({ queryKey: queryKeys.notifications() });
        }, 600);
      }
      return data;
    },
    enabled: hasWebSession && peerUid > 0,
    refetchInterval: 15_000,
    refetchIntervalInBackground: false,
    staleTime: 5_000,
  });
}

/** 发送私信：乐观插入一条「发送中」消息，成功后重新拉取会话 */
export function useSendMessage(peerUid: number) {
  const queryClient = useQueryClient();
  const key = queryKeys.messageThread(peerUid);

  return useMutation({
    mutationFn: (content: string) => messages.send(peerUid, content),
    onMutate: async (content: string) => {
      await queryClient.cancelQueries({ queryKey: key });
      const previous = queryClient.getQueryData<PrivateMessageThread>(key);
      if (previous) {
        const optimistic: PrivateMessage = {
          id: -Date.now(),
          senderId: 0,
          receiverId: peerUid,
          senderName: '',
          receiverName: previous.peer.username,
          content,
          created: Math.floor(Date.now() / 1000),
          viewed: false,
          isMine: true,
          pending: true,
        };
        queryClient.setQueryData<PrivateMessageThread>(key, {
          ...previous,
          messages: [...previous.messages, optimistic],
        });
      }
      return { previous };
    },
    onError: (_err, _content, ctx) => {
      if (ctx?.previous) {
        queryClient.setQueryData(key, ctx.previous);
      }
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: key });
      void queryClient.invalidateQueries({ queryKey: queryKeys.notifications() });
    },
  });
}
