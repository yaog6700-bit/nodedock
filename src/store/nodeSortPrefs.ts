import { useSyncExternalStore } from 'react';

import { getPrefItem, setPrefItem, STORAGE_KEYS } from '@/store/storage';

export type NodeSortMode = 'replyTime' | 'postTime';

export type NodeSortPrefsMap = Record<string, NodeSortMode>;

const EMPTY_PREFS: NodeSortPrefsMap = {};

let snapshot: NodeSortPrefsMap = EMPTY_PREFS;
let loaded = false;
let loadPromise: Promise<NodeSortPrefsMap> | null = null;
const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) {
    listener();
  }
}

export function normalizeNodeSlugForSort(nodeName?: string | null): string {
  const raw = (nodeName ?? '').trim().toLowerCase();
  if (!raw) return '';
  return raw === 'df' ? 'dev' : raw;
}

export function supportsNodeSortToggle(nodeName?: string | null): boolean {
  const slug = normalizeNodeSlugForSort(nodeName);
  return Boolean(slug) && slug !== 'award' && slug !== 'all';
}

export function parseNodeSortPrefs(raw: string | null): NodeSortPrefsMap {
  if (!raw) return EMPTY_PREFS;
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return EMPTY_PREFS;
    }
    const clean: NodeSortPrefsMap = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      const slug = normalizeNodeSlugForSort(k);
      if (!slug || !supportsNodeSortToggle(slug)) continue;
      if (v === 'postTime') {
        clean[slug] = 'postTime';
      }
    }
    return Object.keys(clean).length > 0 ? clean : EMPTY_PREFS;
  } catch {
    return EMPTY_PREFS;
  }
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  if (!loaded) {
    loaded = true;
    void loadNodeSortPrefs();
  }
  return () => {
    listeners.delete(listener);
  };
}

export function loadNodeSortPrefs(): Promise<NodeSortPrefsMap> {
  if (loadPromise) return loadPromise;
  loadPromise = (async () => {
    const raw = await getPrefItem(STORAGE_KEYS.NODE_SORT_PREFS);
    snapshot = parseNodeSortPrefs(raw);
    loaded = true;
    emit();
    return snapshot;
  })();
  return loadPromise;
}

export function getNodeSortPrefs(): NodeSortPrefsMap {
  return snapshot;
}

export function getNodeSortMode(
  nodeName?: string | null,
  prefs: NodeSortPrefsMap = snapshot,
): NodeSortMode {
  const slug = normalizeNodeSlugForSort(nodeName);
  if (!slug || !supportsNodeSortToggle(slug)) return 'replyTime';
  return prefs[slug] === 'postTime' ? 'postTime' : 'replyTime';
}

export function getFeedSortMode(feedKey: string, prefs: NodeSortPrefsMap = snapshot): NodeSortMode {
  if (feedKey === 'hot') return 'postTime';
  if (feedKey === 'latest') return 'replyTime';
  const nodeName = feedKey.startsWith('node:') ? feedKey.slice(5) : feedKey;
  return getNodeSortMode(nodeName, prefs);
}

function persist(next: NodeSortPrefsMap) {
  const clean: NodeSortPrefsMap = {};
  for (const [k, v] of Object.entries(next)) {
    const slug = normalizeNodeSlugForSort(k);
    if (slug && supportsNodeSortToggle(slug) && v === 'postTime') {
      clean[slug] = 'postTime';
    }
  }
  snapshot = Object.keys(clean).length > 0 ? clean : EMPTY_PREFS;
  emit();
  void setPrefItem(STORAGE_KEYS.NODE_SORT_PREFS, JSON.stringify(snapshot));
}

export function setNodeSortMode(nodeName: string, mode: NodeSortMode): void {
  const slug = normalizeNodeSlugForSort(nodeName);
  if (!slug || !supportsNodeSortToggle(slug)) return;
  const current = getNodeSortMode(slug);
  if (current === mode) return;
  const next = { ...snapshot };
  if (mode === 'postTime') {
    next[slug] = 'postTime';
  } else {
    delete next[slug];
  }
  persist(next);
}

export function setNodeSortPrefsBatch(nextMap: NodeSortPrefsMap): void {
  persist(nextMap);
}

export function useNodeSortPrefs(): NodeSortPrefsMap {
  return useSyncExternalStore(subscribe, getNodeSortPrefs, getNodeSortPrefs);
}

export function useNodeSortMode(nodeName?: string | null): NodeSortMode {
  const prefs = useNodeSortPrefs();
  return getNodeSortMode(nodeName, prefs);
}
