import type { OnViewableItemsChangedInfo } from '@legendapp/list/react-native';
import * as Haptics from 'expo-haptics';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import type { JumpReason } from '@/components/topic-detail/types';
import { getMaxSeenFloor, saveMaxSeenFloor } from '@/store/readingPosition';
import { getReadingDivider, maxVisibleFloor, type ReadingDivider } from '@/utils/readingProgress';

interface ReadingProgressOptions {
  accountKey: string;
  topicId: number;
  /** 主题已加载完整（不是预览、不是被屏蔽），可以开始读取 / 记录。 */
  ready: boolean;
  opOnly: boolean;
  /** 帖子当前的回复总数（= 最高楼层号）。 */
  totalReplies: number;
  /** 已加载（并显示）的楼层。 */
  floors: readonly number[];
  requestJumpToFloor: (floor: number, reason: JumpReason) => void;
  /** 原有的可见项回调（记住阅读位置），这里包一层后再传给列表。 */
  onViewableItemsChanged: (
    info: OnViewableItemsChangedInfo<{ floor: number; reply?: { isPinnedCopy?: boolean } }>,
  ) => void;
}

interface Baseline {
  topicId: number;
  maxFloor: number | null;
}

interface BannerState {
  topicId: number;
  dismissed: boolean;
  reached: boolean;
}

/**
 * 再进帖子直达新回复：
 * - 打开帖子时读一次「上次看到的最大楼层」作为基准（本次打开期间不变），之后继续记录新的最大楼层；
 * - 当前回复总数超过基准时，给出分界线（插在第一条新回复之前）和「有 N 条新回复」提示；
 * - 第一次打开的帖子、旧格式数据（没有最大楼层）、只看楼主时都不显示；
 * - 点提示：只在已加载页里直接跳；不在已加载页里就走跳楼层的加载流程（有页数上限和进度条）。
 */
export function useReadingProgress({
  accountKey,
  topicId,
  ready,
  opOnly,
  totalReplies,
  floors,
  requestJumpToFloor,
  onViewableItemsChanged,
}: ReadingProgressOptions) {
  const [baseline, setBaseline] = useState<Baseline | null>(null);
  const [banner, setBanner] = useState<BannerState>({
    topicId,
    dismissed: false,
    reached: false,
  });
  const loadedTopicRef = useRef<number | null>(null);
  const trackingTopicRef = useRef<number | null>(null);
  const lastSavedRef = useRef(0);

  // 读取基准：每个主题只读一次，读完之后才开始记录，避免把本次看到的楼层写进基准
  useEffect(() => {
    if (!ready || loadedTopicRef.current === topicId) return;
    loadedTopicRef.current = topicId;
    trackingTopicRef.current = null;
    lastSavedRef.current = 0;
    const targetTopicId = topicId;
    void getMaxSeenFloor(accountKey, targetTopicId).then((maxFloor) => {
      if (loadedTopicRef.current !== targetTopicId) return;
      setBaseline({ topicId: targetTopicId, maxFloor });
      trackingTopicRef.current = targetTopicId;
    });
  }, [accountKey, ready, topicId]);

  const baselineMax = baseline?.topicId === topicId ? baseline.maxFloor : null;
  const divider = useMemo<ReadingDivider | null>(
    () => getReadingDivider({ maxSeenFloor: baselineMax, totalReplies, floors, opOnly }),
    [baselineMax, floors, opOnly, totalReplies],
  );

  const dismissed = banner.topicId === topicId && banner.dismissed;
  const reached = banner.topicId === topicId && banner.reached;

  const handleViewableItemsChanged = useCallback(
    (info: OnViewableItemsChangedInfo<{ floor: number; reply?: { isPinnedCopy?: boolean } }>) => {
      onViewableItemsChanged(info);
      // 只看楼主时看不全所有回复，不记录；基准读完之前也不记录
      if (opOnly || trackingTopicRef.current !== topicId) return;
      const seen = maxVisibleFloor(
        info.viewableItems
          .filter((token) => token.isViewable && token.item && !token.item.reply?.isPinnedCopy)
          .map((t) => t.item.floor),
      );
      if (seen === null) return;
      if (divider && seen >= divider.firstNewFloor && !reached) {
        setBanner({ topicId, dismissed, reached: true });
      }
      if (seen > lastSavedRef.current) {
        lastSavedRef.current = seen;
        saveMaxSeenFloor(accountKey, topicId, seen);
      }
    },
    [accountKey, dismissed, divider, onViewableItemsChanged, opOnly, reached, topicId],
  );

  const jumpToNewReplies = useCallback(() => {
    if (!divider) return;
    void Haptics.selectionAsync();
    requestJumpToFloor(divider.firstNewFloor, 'user');
  }, [divider, requestJumpToFloor]);

  const dismiss = useCallback(
    () => setBanner({ topicId, dismissed: true, reached }),
    [reached, topicId],
  );

  const showBanner = Boolean(divider) && !dismissed && !reached;

  return {
    /** 分界线：插在 dividerFloor 这一楼之前，显示「以下为 N 条新回复」；null 表示不显示。 */
    divider: divider && divider.dividerFloor !== null ? divider : null,
    /** 「有 N 条新回复」提示；null 表示不显示。 */
    newReplies:
      showBanner && divider
        ? { count: divider.count, onPress: jumpToNewReplies, onDismiss: dismiss }
        : null,
    onViewableItemsChanged: handleViewableItemsChanged,
  };
}
