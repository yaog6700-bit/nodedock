import { useQueryClient } from '@tanstack/react-query';
import { router, useIsFocused } from 'expo-router';
import { useCallback, useEffect, useId, useRef } from 'react';

import { prefetchTopic } from '@/api/readingQueries';
import type { TopicSummary } from '@/api/types';
import { useDuoSplitLayout } from '@/hooks/useDuo';
import { useAuth } from '@/store/AuthProvider';
import {
  clearSplitSelection,
  getSplitSelection,
  registerSplitOwner,
  setSplitSelection,
  useSplitSelection,
} from '@/store/splitSelection';
import {
  buildSplitTopicParams,
  decideOwnerTransition,
  type SplitSelection,
} from '@/utils/splitSelection';

export interface OpenTopicOptions {
  /** 打开后定位到的楼层。 */
  floor?: number | null;
  /** 强制清理该帖的页面缓存与旧楼层缓存（如从消息提醒点进刚产生新回复的帖子）。 */
  forceRefresh?: boolean;
}

/**
 * 双栏选中状态的键：页面名 + 本页面实例的唯一 id。
 * 同一种页面（例如浏览历史、节点详情）可能同时在多个标签页的栈里打开，
 * 只用页面名做键会让它们共用选中状态，折叠时还可能被另一个实例先清掉。
 */
export function useSplitOwnerKey(page: string): string {
  // useId 的值带 «» 或 : 等符号，会作为路由参数传给帖子页，这里只保留安全字符
  const instanceId = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  return `${page}~${instanceId}`;
}

/**
 * 列表页的双栏接入：
 * - 双栏时，openTopic 在右栏打开帖子（记录选中状态用来高亮）；单栏时照旧推入 /topic/[id]；
 * - 窗口从双栏折叠成单栏时，右栏正打开的帖子自动进入单栏帖子页；
 * - 反方向（单栏展开成双栏）由帖子页的 useReturnToSplitOwner 处理。
 * owner 用 useSplitOwnerKey 生成（页面名 + 实例 id），例如 useSplitOwnerKey('history')。
 */
export function useSplitTopicPane(owner: string) {
  const { isSplitMode, width } = useDuoSplitLayout();
  const isFocused = useIsFocused();
  const selection = useSplitSelection(owner);
  const client = useQueryClient();
  const { isHydrated, isAuthenticated, accountKey } = useAuth();

  useEffect(() => registerSplitOwner(owner), [owner]);

  const prevSplitRef = useRef(isSplitMode);
  useEffect(() => {
    const wasSplit = prevSplitRef.current;
    prevSplitRef.current = isSplitMode;
    const action = decideOwnerTransition({
      wasSplit,
      isSplit: isSplitMode,
      isFocused,
      selection: getSplitSelection(owner),
    });
    if (action.type === 'none') return;
    clearSplitSelection(owner);
    if (action.type === 'open-topic-page') {
      router.push({
        pathname: '/topic/[id]',
        params: buildSplitTopicParams(action.selection, owner),
      });
    }
  }, [isSplitMode, isFocused, owner]);

  const openTopic = useCallback(
    (topic: TopicSummary | number, options?: OpenTopicOptions) => {
      if (isHydrated) {
        prefetchTopic(client, topic, { isAuthenticated, accountKey }, options);
      }
      const next: SplitSelection = {
        topicId: typeof topic === 'number' ? topic : topic.id,
        floor: options?.floor ?? null,
      };
      if (isSplitMode) {
        setSplitSelection(owner, next);
        return;
      }
      router.push({ pathname: '/topic/[id]', params: buildSplitTopicParams(next, owner) });
    },
    [client, isHydrated, isAuthenticated, accountKey, isSplitMode, owner],
  );

  const closeTopic = useCallback(() => clearSplitSelection(owner), [owner]);

  return {
    isSplitMode,
    width,
    selection,
    selectedTopicId: isSplitMode ? (selection?.topicId ?? null) : null,
    openTopic,
    closeTopic,
  };
}
