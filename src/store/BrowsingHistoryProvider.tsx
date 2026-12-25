import React, {
  createContext,
  startTransition,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';

import type { TopicSummary } from '@/api';
import { useAuth } from '@/store/AuthProvider';
import { getScopedPrefItem, setScopedPrefItem, STORAGE_KEYS } from '@/store/storage';

export interface BrowsingHistoryItem extends TopicSummary {
  /** Unix timestamp in milliseconds when the user last viewed this topic. */
  viewedAt: number;
}

interface BrowsingHistoryContextValue {
  items: BrowsingHistoryItem[];
  isLoaded: boolean;
  recordTopicView: (topic: TopicSummary) => void;
  removeHistoryItem: (topicId: number) => void;
  clearHistory: () => Promise<void>;
}

type BrowsingHistoryActionsContextValue = Pick<
  BrowsingHistoryContextValue,
  'recordTopicView' | 'removeHistoryItem' | 'clearHistory'
>;

const MAX_HISTORY_ITEMS = 200;

const BrowsingHistoryContext = createContext<BrowsingHistoryContextValue>({
  items: [],
  isLoaded: false,
  recordTopicView: () => {},
  removeHistoryItem: () => {},
  clearHistory: async () => {},
});

export interface ViewedTopicIdsStore {
  isViewed: (topicId: number) => boolean;
  subscribe: (topicId: number, listener: () => void) => () => void;
  syncFromItems: (items: readonly { id: number }[]) => void;
}

/**
 * 按 topicId 粒度维护已读集合与订阅者：
 * 只有状态真正发生切换（未读 <-> 已读）的单个 topicId 订阅者会被通知，
 * 避免点开一篇帖子导致整个列表 50+ 张卡片全部重渲染。
 */
export function createViewedTopicIdsStore(
  initialItems: readonly { id: number }[] = [],
): ViewedTopicIdsStore {
  let viewedIds = new Set<number>();
  for (const item of initialItems) {
    if (item.id > 0) {
      viewedIds.add(item.id);
    }
  }
  const listenersById = new Map<number, Set<() => void>>();

  const notifyId = (topicId: number) => {
    const listeners = listenersById.get(topicId);
    if (!listeners || listeners.size === 0) return;
    for (const listener of Array.from(listeners)) {
      listener();
    }
  };

  return {
    isViewed(topicId: number) {
      return topicId > 0 && viewedIds.has(topicId);
    },
    subscribe(topicId: number, listener: () => void) {
      if (topicId <= 0) {
        return () => {};
      }
      let listeners = listenersById.get(topicId);
      if (!listeners) {
        listeners = new Set();
        listenersById.set(topicId, listeners);
      }
      listeners.add(listener);
      return () => {
        const current = listenersById.get(topicId);
        if (!current) return;
        current.delete(listener);
        if (current.size === 0) {
          listenersById.delete(topicId);
        }
      };
    },
    syncFromItems(items: readonly { id: number }[]) {
      const nextIds = new Set<number>();
      for (const item of items) {
        if (item.id > 0) {
          nextIds.add(item.id);
        }
      }

      const changedIds: number[] = [];
      for (const id of nextIds) {
        if (!viewedIds.has(id)) {
          changedIds.push(id);
        }
      }
      for (const id of viewedIds) {
        if (!nextIds.has(id)) {
          changedIds.push(id);
        }
      }

      viewedIds = nextIds;
      for (const id of changedIds) {
        notifyId(id);
      }
    },
  };
}

const EMPTY_VIEWED_STORE: ViewedTopicIdsStore = {
  isViewed: () => false,
  subscribe: () => () => {},
  syncFromItems: () => {},
};

const ViewedTopicIdsContext = createContext<ViewedTopicIdsStore>(EMPTY_VIEWED_STORE);
const noopUnsubscribe = () => {};

const BrowsingHistoryActionsContext = createContext<BrowsingHistoryActionsContextValue>({
  recordTopicView: () => {},
  removeHistoryItem: () => {},
  clearHistory: async () => {},
});

function toHistoryItem(topic: TopicSummary, viewedAt: number): BrowsingHistoryItem {
  return {
    id: topic.id,
    title: topic.title,
    url: topic.url,
    replies:
      typeof topic.replies === 'number' && Number.isFinite(topic.replies) ? topic.replies : 0,
    created:
      typeof topic.created === 'number' && Number.isFinite(topic.created) ? topic.created : 0,
    lastModified: topic.lastModified,
    lastTouched: topic.lastTouched,
    lastReplyBy: topic.lastReplyBy,
    member: topic.member
      ? {
          id: topic.member.id,
          username: topic.member.username,
          avatar: topic.member.avatar,
          isPro: topic.member.isPro,
        }
      : undefined,
    node: topic.node
      ? {
          name: topic.node.name,
          title: topic.node.title,
          avatar: topic.node.avatar,
        }
      : undefined,
    viewedAt,
  };
}

function sanitizeHistory(raw: unknown): BrowsingHistoryItem[] {
  if (!Array.isArray(raw)) return [];

  const seen = new Set<number>();
  const valid: BrowsingHistoryItem[] = [];

  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue;
    const candidate = entry as Partial<BrowsingHistoryItem>;
    const id = typeof candidate.id === 'number' && Number.isFinite(candidate.id) ? candidate.id : 0;
    const title = typeof candidate.title === 'string' ? candidate.title.trim() : '';
    if (id <= 0 || !title || seen.has(id)) continue;
    seen.add(id);

    const viewedAt =
      typeof candidate.viewedAt === 'number' && Number.isFinite(candidate.viewedAt)
        ? candidate.viewedAt
        : Date.now();

    const member =
      candidate.member &&
      typeof candidate.member === 'object' &&
      typeof candidate.member.username === 'string' &&
      candidate.member.username.trim()
        ? {
            id: typeof candidate.member.id === 'number' ? candidate.member.id : undefined,
            username: candidate.member.username.trim(),
            avatar:
              typeof candidate.member.avatar === 'string' ? candidate.member.avatar : undefined,
            isPro: typeof candidate.member.isPro === 'boolean' ? candidate.member.isPro : undefined,
          }
        : undefined;

    const node =
      candidate.node &&
      typeof candidate.node === 'object' &&
      typeof candidate.node.name === 'string' &&
      candidate.node.name.trim()
        ? {
            name: candidate.node.name.trim(),
            title:
              typeof candidate.node.title === 'string' && candidate.node.title.trim()
                ? candidate.node.title.trim()
                : candidate.node.name.trim(),
            avatar: typeof candidate.node.avatar === 'string' ? candidate.node.avatar : undefined,
          }
        : undefined;

    valid.push({
      id,
      title,
      url: typeof candidate.url === 'string' ? candidate.url : undefined,
      replies:
        typeof candidate.replies === 'number' && Number.isFinite(candidate.replies)
          ? candidate.replies
          : 0,
      created:
        typeof candidate.created === 'number' && Number.isFinite(candidate.created)
          ? candidate.created
          : 0,
      lastModified: typeof candidate.lastModified === 'number' ? candidate.lastModified : undefined,
      lastTouched: typeof candidate.lastTouched === 'number' ? candidate.lastTouched : undefined,
      lastReplyBy: typeof candidate.lastReplyBy === 'string' ? candidate.lastReplyBy : undefined,
      member,
      node,
      viewedAt,
    });

    if (valid.length >= MAX_HISTORY_ITEMS) break;
  }

  return valid;
}

export function BrowsingHistoryProvider({ children }: { children: React.ReactNode }) {
  const { accountKey, isHydrated } = useAuth();
  const [scopedState, setScopedState] = useState<{
    accountKey: string;
    items: BrowsingHistoryItem[];
    isLoaded: boolean;
  }>({ accountKey, items: [], isLoaded: false });
  const [viewedStore] = useState(() => createViewedTopicIdsStore());
  const stateRef = useRef<{
    accountKey: string;
    items: BrowsingHistoryItem[];
    clearedBeforeLoad: boolean;
    removedIdsBeforeLoad: Set<number>;
  }>({
    accountKey,
    items: [],
    clearedBeforeLoad: false,
    removedIdsBeforeLoad: new Set(),
  });
  const persistQueueRef = useRef<Promise<void>>(Promise.resolve());

  // 账号切换时立即隔离内存状态与已读标记集合，绝不短暂暴露上一账号的已读态
  if (scopedState.accountKey !== accountKey) {
    setScopedState({ accountKey, items: [], isLoaded: false });
  }
  if (stateRef.current.accountKey !== accountKey) {
    stateRef.current = {
      accountKey,
      items: [],
      clearedBeforeLoad: false,
      removedIdsBeforeLoad: new Set(),
    };
  }

  const enqueueScopedPersist = useCallback((targetAccountKey: string, serialized: string) => {
    const task = persistQueueRef.current.then(
      () => setScopedPrefItem(STORAGE_KEYS.BROWSING_HISTORY, targetAccountKey, serialized),
      () => setScopedPrefItem(STORAGE_KEYS.BROWSING_HISTORY, targetAccountKey, serialized),
    );
    persistQueueRef.current = task.then(
      () => undefined,
      () => undefined,
    );
    return task;
  }, []);

  useEffect(() => {
    if (stateRef.current.accountKey === accountKey) {
      viewedStore.syncFromItems(stateRef.current.items);
    } else {
      viewedStore.syncFromItems([]);
    }
  }, [accountKey, viewedStore]);

  useEffect(() => {
    if (!isHydrated) return;
    let active = true;
    const loadingAccountKey = accountKey;
    (async () => {
      try {
        const saved = await getScopedPrefItem(STORAGE_KEYS.BROWSING_HISTORY, loadingAccountKey);
        if (!active || stateRef.current.accountKey !== loadingAccountKey) return;
        const parsed = saved ? sanitizeHistory(JSON.parse(saved)) : [];
        const cur = stateRef.current;
        if (cur.clearedBeforeLoad) {
          viewedStore.syncFromItems(cur.items);
          setScopedState({ accountKey: loadingAccountKey, items: cur.items, isLoaded: true });
          return;
        }
        if (cur.items.length > 0 || cur.removedIdsBeforeLoad.size > 0) {
          const seen = new Set<number>(cur.items.map((it) => it.id));
          for (const removedId of cur.removedIdsBeforeLoad) {
            seen.add(removedId);
          }
          const merged = [...cur.items, ...parsed.filter((it) => !seen.has(it.id))].slice(
            0,
            MAX_HISTORY_ITEMS,
          );
          cur.items = merged;
          viewedStore.syncFromItems(merged);
          setScopedState({ accountKey: loadingAccountKey, items: merged, isLoaded: true });
          void enqueueScopedPersist(loadingAccountKey, JSON.stringify(merged));
          return;
        }
        cur.items = parsed;
        viewedStore.syncFromItems(parsed);
        setScopedState({ accountKey: loadingAccountKey, items: parsed, isLoaded: true });
      } catch {
        if (active && stateRef.current.accountKey === loadingAccountKey) {
          const curItems = stateRef.current.items;
          viewedStore.syncFromItems(curItems);
          setScopedState({ accountKey: loadingAccountKey, items: curItems, isLoaded: true });
        }
      }
    })();
    return () => {
      active = false;
    };
  }, [accountKey, enqueueScopedPersist, isHydrated, viewedStore]);

  const recordTopicView = useCallback(
    (topic: TopicSummary) => {
      if (!topic || !topic.id || !topic.title?.trim()) return;
      const nextItem = toHistoryItem(topic, Date.now());
      const cur = stateRef.current;
      cur.removedIdsBeforeLoad.delete(topic.id);
      const next = [nextItem, ...cur.items.filter((item) => item.id !== topic.id)].slice(
        0,
        MAX_HISTORY_ITEMS,
      );
      cur.items = next;
      viewedStore.syncFromItems(next);
      void enqueueScopedPersist(accountKey, JSON.stringify(next));
      startTransition(() => {
        setScopedState((prev) =>
          prev.accountKey === accountKey ? { ...prev, items: next } : prev,
        );
      });
    },
    [accountKey, enqueueScopedPersist, viewedStore],
  );

  const removeHistoryItem = useCallback(
    (topicId: number) => {
      const cur = stateRef.current;
      cur.removedIdsBeforeLoad.add(topicId);
      const next = cur.items.filter((item) => item.id !== topicId);
      cur.items = next;
      viewedStore.syncFromItems(next);
      setScopedState((prev) => (prev.accountKey === accountKey ? { ...prev, items: next } : prev));
      void enqueueScopedPersist(accountKey, JSON.stringify(next));
    },
    [accountKey, enqueueScopedPersist, viewedStore],
  );

  const clearHistory = useCallback(async () => {
    const cur = stateRef.current;
    cur.clearedBeforeLoad = true;
    cur.items = [];
    viewedStore.syncFromItems([]);
    setScopedState((prev) => (prev.accountKey === accountKey ? { ...prev, items: [] } : prev));
    await enqueueScopedPersist(accountKey, JSON.stringify([]));
  }, [accountKey, enqueueScopedPersist, viewedStore]);

  const items = scopedState.accountKey === accountKey ? scopedState.items : [];
  const isLoaded = scopedState.accountKey === accountKey ? scopedState.isLoaded : false;

  const actionsValue = useMemo<BrowsingHistoryActionsContextValue>(
    () => ({
      recordTopicView,
      removeHistoryItem,
      clearHistory,
    }),
    [recordTopicView, removeHistoryItem, clearHistory],
  );

  const value = useMemo<BrowsingHistoryContextValue>(
    () => ({
      items,
      isLoaded,
      recordTopicView,
      removeHistoryItem,
      clearHistory,
    }),
    [items, isLoaded, recordTopicView, removeHistoryItem, clearHistory],
  );

  return (
    <ViewedTopicIdsContext.Provider value={viewedStore}>
      <BrowsingHistoryActionsContext.Provider value={actionsValue}>
        <BrowsingHistoryContext.Provider value={value}>{children}</BrowsingHistoryContext.Provider>
      </BrowsingHistoryActionsContext.Provider>
    </ViewedTopicIdsContext.Provider>
  );
}

export function useBrowsingHistory() {
  return useContext(BrowsingHistoryContext);
}

/** 主题是否在当前账号的浏览记录里（按单帖 ID 细粒度订阅），用于列表的已读标题变淡。 */
export function useIsTopicRead(topicId: number, enabled = true): boolean {
  const viewedStore = useContext(ViewedTopicIdsContext);
  const subscribe = useCallback(
    (onStoreChange: () => void) => {
      if (!enabled || topicId <= 0) {
        return noopUnsubscribe;
      }
      return viewedStore.subscribe(topicId, onStoreChange);
    },
    [enabled, topicId, viewedStore],
  );
  const getSnapshot = useCallback(
    () => (enabled && topicId > 0 ? viewedStore.isViewed(topicId) : false),
    [enabled, topicId, viewedStore],
  );
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

export function useBrowsingHistoryActions() {
  return useContext(BrowsingHistoryActionsContext);
}
