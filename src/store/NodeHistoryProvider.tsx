import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';

import { getPrefItem, setPrefItem, STORAGE_KEYS } from '@/store/storage';
import {
  mergeNodeHistoryLists,
  parseRawNodeHistory,
  sanitizeNodeHistory,
  upsertNodeHistory,
  type NodeHistoryItem,
} from '@/utils/nodeHistory';

export type { NodeHistoryItem };

export interface NodeVisitInput {
  name: string;
  title?: string;
  avatar?: string;
}

interface NodeHistoryContextValue {
  items: NodeHistoryItem[];
  isLoaded: boolean;
  recordNodeVisit: (node: NodeVisitInput) => void;
  enrichNodeVisit: (node: NodeVisitInput) => void;
  removeNodeHistoryItem: (nodeName: string) => void;
  clearNodeHistory: () => Promise<void>;
}

type NodeHistoryActionsContextValue = Pick<
  NodeHistoryContextValue,
  'recordNodeVisit' | 'enrichNodeVisit' | 'removeNodeHistoryItem' | 'clearNodeHistory'
>;

const NodeHistoryContext = createContext<NodeHistoryContextValue>({
  items: [],
  isLoaded: false,
  recordNodeVisit: () => {},
  enrichNodeVisit: () => {},
  removeNodeHistoryItem: () => {},
  clearNodeHistory: async () => {},
});

const NodeHistoryActionsContext = createContext<NodeHistoryActionsContextValue>({
  recordNodeVisit: () => {},
  enrichNodeVisit: () => {},
  removeNodeHistoryItem: () => {},
  clearNodeHistory: async () => {},
});

export function NodeHistoryProvider({ children }: { children: React.ReactNode }) {
  const [items, setItems] = useState<NodeHistoryItem[]>([]);
  const [isLoaded, setIsLoaded] = useState(false);
  const itemsRef = useRef<NodeHistoryItem[]>([]);
  const clearedBeforeLoadRef = useRef(false);
  const persistQueueRef = useRef<Promise<void>>(Promise.resolve());

  const enqueuePersist = useCallback((serialized: string) => {
    const task = persistQueueRef.current.then(
      () => setPrefItem(STORAGE_KEYS.RECENT_VISITED_NODES, serialized),
      () => setPrefItem(STORAGE_KEYS.RECENT_VISITED_NODES, serialized),
    );
    persistQueueRef.current = task.then(
      () => undefined,
      () => undefined,
    );
    return task;
  }, []);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const raw = await getPrefItem(STORAGE_KEYS.RECENT_VISITED_NODES);
        const loadedItems = sanitizeNodeHistory(parseRawNodeHistory(raw));
        if (!active) return;

        if (clearedBeforeLoadRef.current) {
          return;
        }
        const current = itemsRef.current;
        if (current.length === 0) {
          itemsRef.current = loadedItems;
          setItems(loadedItems);
        } else {
          const merged = mergeNodeHistoryLists(current, loadedItems);
          itemsRef.current = merged;
          setItems(merged);
          void enqueuePersist(JSON.stringify(merged));
        }
      } catch {
        // Keep current in-memory items on storage error
      } finally {
        if (active) {
          setIsLoaded(true);
        }
      }
    })();

    return () => {
      active = false;
    };
  }, [enqueuePersist]);

  const recordNodeVisit = useCallback(
    (node: NodeVisitInput) => {
      if (!node || !node.name?.trim()) return;
      const prev = itemsRef.current;
      const next = upsertNodeHistory(prev, node, Date.now());
      if (next === prev) return;
      itemsRef.current = next;
      setItems(next);
      void enqueuePersist(JSON.stringify(next));
    },
    [enqueuePersist],
  );

  const enrichNodeVisit = useCallback(
    (node: NodeVisitInput) => {
      if (!node || !node.name?.trim()) return;
      const prev = itemsRef.current;
      const next = upsertNodeHistory(prev, node, Date.now(), { preserveOrderIfExisting: true });
      if (next === prev) return;
      itemsRef.current = next;
      setItems(next);
      void enqueuePersist(JSON.stringify(next));
    },
    [enqueuePersist],
  );

  const removeNodeHistoryItem = useCallback(
    (nodeName: string) => {
      const trimmed = nodeName.trim();
      if (!trimmed) return;
      const lower = trimmed.toLowerCase();
      const prev = itemsRef.current;
      const next = prev.filter((item) => item.name.toLowerCase() !== lower);
      if (next.length === prev.length) return;
      itemsRef.current = next;
      setItems(next);
      void enqueuePersist(JSON.stringify(next));
    },
    [enqueuePersist],
  );

  const clearNodeHistory = useCallback(async () => {
    clearedBeforeLoadRef.current = true;
    itemsRef.current = [];
    setItems([]);
    await enqueuePersist(JSON.stringify([]));
  }, [enqueuePersist]);

  const actionsValue = useMemo<NodeHistoryActionsContextValue>(
    () => ({
      recordNodeVisit,
      enrichNodeVisit,
      removeNodeHistoryItem,
      clearNodeHistory,
    }),
    [recordNodeVisit, enrichNodeVisit, removeNodeHistoryItem, clearNodeHistory],
  );

  const value = useMemo<NodeHistoryContextValue>(
    () => ({
      items,
      isLoaded,
      recordNodeVisit,
      enrichNodeVisit,
      removeNodeHistoryItem,
      clearNodeHistory,
    }),
    [items, isLoaded, recordNodeVisit, enrichNodeVisit, removeNodeHistoryItem, clearNodeHistory],
  );

  return (
    <NodeHistoryActionsContext.Provider value={actionsValue}>
      <NodeHistoryContext.Provider value={value}>{children}</NodeHistoryContext.Provider>
    </NodeHistoryActionsContext.Provider>
  );
}

export function useNodeHistory() {
  return useContext(NodeHistoryContext);
}

export function useNodeHistoryActions() {
  return useContext(NodeHistoryActionsContext);
}
