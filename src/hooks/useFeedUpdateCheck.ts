import { onlineManager } from '@tanstack/react-query';
import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { useIsTabFocused } from 'react-native-collapsible-tab';

import { topics, type TopicSummary } from '@/api';
import { canPrefetchFeed } from '@/api/client';
import { countFeedUpdates, type FeedUpdateCount } from '@/utils/feedUpdates';

/** 后台轻量检查首页第一页是否有新帖 / 新回复的间隔。 */
export const FEED_UPDATE_CHECK_INTERVAL_MS = 2 * 60 * 1000;

/** 顶部「有新内容」胶囊提示停留时长（5 秒后自动收起，避免持续遮挡阅读）。 */
export const FEED_UPDATE_AUTO_DISMISS_MS = 5 * 1000;

interface FeedUpdateState {
  /** 计数基于哪一次列表数据（dataUpdatedAt）；列表刷新后旧计数自动失效。 */
  baseline: number;
  count: FeedUpdateCount;
  fetchedAt: number;
}

export interface ActiveFeedUpdateInfo {
  count: FeedUpdateCount;
  fetchedAt: number;
  dismiss: () => void;
}

/**
 * 只在当前标签可见、App 在前台、网络在线、且没有被限流时轮询第一页，
 * 拉到的数据不写入缓存，只用来计数，点击提示后再由列表正常刷新。
 */
export function useFeedUpdateCheck(
  feedKey: string,
  firstPage: readonly TopicSummary[] | undefined,
  dataUpdatedAt: number,
  enabled: boolean,
): ActiveFeedUpdateInfo | null {
  const focused = useIsTabFocused(feedKey);
  const [state, setState] = useState<FeedUpdateState | null>(null);
  const [dismissedFetchedAt, setDismissedFetchedAt] = useState<number | null>(null);
  const firstPageRef = useRef(firstPage);
  useEffect(() => {
    firstPageRef.current = firstPage;
  }, [firstPage]);

  useFocusEffect(
    useCallback(() => {
      if (!focused || !enabled || !dataUpdatedAt) return;
      let controller: AbortController | null = null;
      const check = async () => {
        if (AppState.currentState !== 'active') return;
        if (!onlineManager.isOnline() || !canPrefetchFeed()) return;
        const current = firstPageRef.current;
        if (!current?.length) return;
        controller?.abort();
        controller = new AbortController();
        try {
          const fresh = await topics.feed(feedKey, 1, controller.signal);
          const count = countFeedUpdates(current, fresh.items);
          setState((prev) => {
            if (
              prev &&
              prev.baseline === dataUpdatedAt &&
              prev.count.total === count.total &&
              prev.count.newTopics === count.newTopics &&
              prev.count.newReplies === count.newReplies
            ) {
              return prev;
            }
            return { baseline: dataUpdatedAt, count, fetchedAt: Date.now() };
          });
        } catch {
          // 静默失败：下一轮再试，不打扰用户
        }
      };
      const timer = setInterval(() => void check(), FEED_UPDATE_CHECK_INTERVAL_MS);
      return () => {
        clearInterval(timer);
        controller?.abort();
      };
    }, [dataUpdatedAt, enabled, feedKey, focused]),
  );

  const fetchedAt = state?.fetchedAt ?? 0;
  const dismiss = useCallback(() => {
    if (fetchedAt > 0) {
      setDismissedFetchedAt(fetchedAt);
    }
  }, [fetchedAt]);

  if (
    !state ||
    state.baseline !== dataUpdatedAt ||
    state.count.total === 0 ||
    dismissedFetchedAt === state.fetchedAt
  ) {
    return null;
  }

  return {
    count: state.count,
    fetchedAt: state.fetchedAt,
    dismiss,
  };
}
