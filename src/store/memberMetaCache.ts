import { useSyncExternalStore } from 'react';

import { getPrefItem, setPrefItem, STORAGE_KEYS } from '@/store/storage';

export interface CachedMemberMeta {
  username: string;
  uid?: number;
  rank?: number;
  /** Unix timestamp in seconds when the account was registered */
  created?: number;
  coin?: number;
  nPost?: number;
  nComment?: number;
  bio?: string;
  updatedAt: number;
}

/** 7 天有效期，上限 600 条（超出按最近更新时间淘汰），零主动批量请求以彻底规避 429 限流 */
export const MEMBER_META_CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const MEMBER_META_CACHE_MAX_ENTRIES = 600;

type MemberMetaMap = Record<string, CachedMemberMeta>;

const EMPTY_MAP: MemberMetaMap = {};
let snapshot: MemberMetaMap = EMPTY_MAP;
let loaded = false;
let loadPromise: Promise<MemberMetaMap> | null = null;
let persistTimer: ReturnType<typeof setTimeout> | null = null;
const listeners = new Set<() => void>();

function normalizeUserKey(username?: string | null): string {
  return (username ?? '').trim().toLowerCase();
}

function emit() {
  for (const listener of listeners) {
    listener();
  }
}

export function parseMemberMetaCache(raw: string | null, nowMs = Date.now()): MemberMetaMap {
  if (!raw) return EMPTY_MAP;
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return EMPTY_MAP;
    }
    const entries: [string, CachedMemberMeta][] = [];
    for (const [, val] of Object.entries(parsed as Record<string, unknown>)) {
      if (!val || typeof val !== 'object') continue;
      const item = val as Partial<CachedMemberMeta>;
      const key = normalizeUserKey(item.username);
      if (!key) continue;
      const updatedAt = typeof item.updatedAt === 'number' ? item.updatedAt : 0;
      if (!updatedAt || nowMs - updatedAt > MEMBER_META_CACHE_TTL_MS) continue;
      const hasUsefulField =
        typeof item.rank === 'number' ||
        (typeof item.created === 'number' && item.created > 0) ||
        typeof item.nPost === 'number' ||
        typeof item.nComment === 'number';
      if (!hasUsefulField) continue;
      entries.push([
        key,
        {
          username: String(item.username).trim(),
          uid: typeof item.uid === 'number' && item.uid > 0 ? item.uid : undefined,
          rank: typeof item.rank === 'number' ? item.rank : undefined,
          created: typeof item.created === 'number' && item.created > 0 ? item.created : undefined,
          coin: typeof item.coin === 'number' ? item.coin : undefined,
          nPost: typeof item.nPost === 'number' ? item.nPost : undefined,
          nComment: typeof item.nComment === 'number' ? item.nComment : undefined,
          bio: typeof item.bio === 'string' && item.bio.trim() ? item.bio.trim() : undefined,
          updatedAt,
        },
      ]);
    }
    if (entries.length === 0) return EMPTY_MAP;
    entries.sort((a, b) => b[1].updatedAt - a[1].updatedAt);
    const trimmed = entries.slice(0, MEMBER_META_CACHE_MAX_ENTRIES);
    return Object.fromEntries(trimmed);
  } catch {
    return EMPTY_MAP;
  }
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  if (!loaded) {
    loaded = true;
    void loadMemberMetaCache();
  }
  return () => {
    listeners.delete(listener);
  };
}

export function loadMemberMetaCache(): Promise<MemberMetaMap> {
  if (loadPromise) return loadPromise;
  loadPromise = (async () => {
    const raw = await getPrefItem(STORAGE_KEYS.MEMBER_META_CACHE);
    const parsed = parseMemberMetaCache(raw);
    // Merge any entries recorded before hydration completed
    snapshot = Object.keys(snapshot).length > 0 ? { ...parsed, ...snapshot } : parsed;
    loaded = true;
    emit();
    return snapshot;
  })();
  return loadPromise;
}

function schedulePersist() {
  if (persistTimer) return;
  persistTimer = setTimeout(() => {
    persistTimer = null;
    void setPrefItem(STORAGE_KEYS.MEMBER_META_CACHE, JSON.stringify(snapshot));
  }, 500);
  (persistTimer as unknown as { unref?: () => void }).unref?.();
}

export function recordCachedMemberMeta(input: {
  username?: string | null;
  uid?: number;
  rank?: number;
  created?: number;
  coin?: number;
  nPost?: number;
  nComment?: number;
  bio?: string;
}): void {
  const cleanName = (input.username ?? '').trim();
  const key = normalizeUserKey(cleanName);
  if (!key) return;

  const prev = snapshot[key];
  const rank = typeof input.rank === 'number' ? input.rank : prev?.rank;
  const created =
    typeof input.created === 'number' && input.created > 0 ? input.created : prev?.created;

  if (rank === undefined && created === undefined) {
    return;
  }

  const nextEntry: CachedMemberMeta = {
    username: cleanName,
    uid: typeof input.uid === 'number' && input.uid > 0 ? input.uid : prev?.uid,
    rank,
    created,
    coin: typeof input.coin === 'number' ? input.coin : prev?.coin,
    nPost: typeof input.nPost === 'number' ? input.nPost : prev?.nPost,
    nComment: typeof input.nComment === 'number' ? input.nComment : prev?.nComment,
    bio: typeof input.bio === 'string' && input.bio.trim() ? input.bio.trim() : prev?.bio,
    updatedAt: Date.now(),
  };

  if (
    prev &&
    prev.rank === nextEntry.rank &&
    prev.created === nextEntry.created &&
    prev.coin === nextEntry.coin &&
    prev.nPost === nextEntry.nPost &&
    prev.nComment === nextEntry.nComment &&
    prev.bio === nextEntry.bio &&
    nextEntry.updatedAt - prev.updatedAt < 60_000
  ) {
    return;
  }

  const nextMap: MemberMetaMap = { ...snapshot, [key]: nextEntry };
  const keys = Object.keys(nextMap);
  if (keys.length > MEMBER_META_CACHE_MAX_ENTRIES) {
    const sorted = Object.entries(nextMap)
      .sort((a, b) => b[1].updatedAt - a[1].updatedAt)
      .slice(0, MEMBER_META_CACHE_MAX_ENTRIES);
    snapshot = Object.fromEntries(sorted);
  } else {
    snapshot = nextMap;
  }

  emit();
  schedulePersist();
}

export function getCachedMemberMeta(
  username?: string | null,
  nowMs = Date.now(),
): CachedMemberMeta | undefined {
  const key = normalizeUserKey(username);
  if (!key) return undefined;
  const hit = snapshot[key];
  if (!hit) return undefined;
  if (nowMs - hit.updatedAt > MEMBER_META_CACHE_TTL_MS) return undefined;
  return hit;
}

export function formatJoinDays(createdUnixSec?: number, nowMs = Date.now()): string | null {
  if (
    typeof createdUnixSec !== 'number' ||
    !Number.isFinite(createdUnixSec) ||
    createdUnixSec <= 0
  ) {
    return null;
  }
  const diffMs = nowMs - createdUnixSec * 1000;
  if (diffMs < 0) return '1天';
  const days = Math.max(1, Math.floor(diffMs / 86_400_000));
  return `${days}天`;
}

export function formatMemberTrustSummary(
  meta?: { rank?: number; created?: number } | null,
  nowMs = Date.now(),
): string | null {
  if (!meta) return null;
  const parts: string[] = [];
  if (typeof meta.rank === 'number' && Number.isFinite(meta.rank)) {
    parts.push(`Lv.${meta.rank}`);
  }
  const days = formatJoinDays(meta.created, nowMs);
  if (days) {
    parts.push(days);
  }
  return parts.length > 0 ? parts.join(' · ') : null;
}

export function useCachedMemberMeta(username?: string | null): CachedMemberMeta | undefined {
  const key = normalizeUserKey(username);
  return useSyncExternalStore(
    subscribe,
    () => (key ? snapshot[key] : undefined),
    () => (key ? snapshot[key] : undefined),
  );
}
