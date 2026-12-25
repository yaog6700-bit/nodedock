import { useSyncExternalStore } from 'react';

import { getPrefItem, setPrefItem, STORAGE_KEYS } from '@/store/storage';

export type UserTagColorKey = 'blue' | 'green' | 'orange' | 'red' | 'purple' | 'gray';

export interface UserTagColorPreset {
  key: UserTagColorKey;
  label: string;
  hex: string;
  darkHex: string;
}

export const USER_TAG_COLOR_PRESETS: readonly UserTagColorPreset[] = [
  { key: 'green', label: '可信绿', hex: '#248A3D', darkHex: '#32D74B' },
  { key: 'blue', label: '熟人蓝', hex: '#0066CC', darkHex: '#409CFF' },
  { key: 'purple', label: '大佬紫', hex: '#8944AB', darkHex: '#BF5AF2' },
  { key: 'orange', label: '留意橙', hex: '#C95E00', darkHex: '#FF9F0A' },
  { key: 'red', label: '避坑红', hex: '#D70015', darkHex: '#FF453A' },
  { key: 'gray', label: '备注灰', hex: '#636366', darkHex: '#98989D' },
] as const;

export const USER_TAG_QUICK_TEMPLATES: readonly {
  label: string;
  color: UserTagColorKey;
}[] = [
  { label: '靠谱卖家', color: 'green' },
  { label: '交易过', color: 'blue' },
  { label: '技术大佬', color: 'purple' },
  { label: '溢价党', color: 'orange' },
  { label: '谨慎交易', color: 'red' },
] as const;

export interface UserTagEntry {
  username: string;
  uid?: number;
  /** 显示在帖子与楼层昵称旁的简短标签（最多 16 字） */
  label: string;
  /** 仅在资料卡与管理页可见的详细私密备注（最多 120 字） */
  note?: string;
  color: UserTagColorKey;
  updatedAt: number;
}

type UserTagsMap = Record<string, UserTagEntry>;

const VALID_COLORS = new Set<UserTagColorKey>(['blue', 'green', 'orange', 'red', 'purple', 'gray']);
const EMPTY_TAGS: UserTagsMap = {};
const EMPTY_LIST: UserTagEntry[] = [];

let snapshot: UserTagsMap = EMPTY_TAGS;
let cachedList: UserTagEntry[] = EMPTY_LIST;
let loaded = false;
let loadPromise: Promise<UserTagsMap> | null = null;
const listeners = new Set<() => void>();

function normalizeKey(username?: string | null): string {
  return (username ?? '').trim().toLowerCase();
}

function rebuildList(map: UserTagsMap): UserTagEntry[] {
  const values = Object.values(map);
  if (values.length === 0) return EMPTY_LIST;
  return values.sort((a, b) => b.updatedAt - a.updatedAt);
}

function emit() {
  for (const listener of listeners) {
    listener();
  }
}

export function getUserTagColorPreset(color?: UserTagColorKey): UserTagColorPreset {
  return USER_TAG_COLOR_PRESETS.find((item) => item.key === color) ?? USER_TAG_COLOR_PRESETS[1];
}

export function parseUserTagsMap(raw: string | null): UserTagsMap {
  if (!raw) return EMPTY_TAGS;
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return EMPTY_TAGS;
    }
    const out: UserTagsMap = {};
    for (const [, val] of Object.entries(parsed as Record<string, unknown>)) {
      if (!val || typeof val !== 'object') continue;
      const candidate = val as Partial<UserTagEntry>;
      const username = typeof candidate.username === 'string' ? candidate.username.trim() : '';
      const label = typeof candidate.label === 'string' ? candidate.label.trim().slice(0, 16) : '';
      const key = normalizeKey(username);
      if (!key || !label) continue;
      const color: UserTagColorKey =
        candidate.color && VALID_COLORS.has(candidate.color) ? candidate.color : 'blue';
      const note =
        typeof candidate.note === 'string' && candidate.note.trim()
          ? candidate.note.trim().slice(0, 120)
          : undefined;
      out[key] = {
        username,
        uid: typeof candidate.uid === 'number' && candidate.uid > 0 ? candidate.uid : undefined,
        label,
        note,
        color,
        updatedAt: typeof candidate.updatedAt === 'number' ? candidate.updatedAt : Date.now(),
      };
    }
    return Object.keys(out).length > 0 ? out : EMPTY_TAGS;
  } catch {
    return EMPTY_TAGS;
  }
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  if (!loaded) {
    loaded = true;
    void loadUserTags();
  }
  return () => {
    listeners.delete(listener);
  };
}

export function loadUserTags(): Promise<UserTagsMap> {
  if (loadPromise) return loadPromise;
  loadPromise = (async () => {
    const raw = await getPrefItem(STORAGE_KEYS.USER_TAGS);
    const parsed = parseUserTagsMap(raw);
    snapshot = Object.keys(snapshot).length > 0 ? { ...parsed, ...snapshot } : parsed;
    cachedList = rebuildList(snapshot);
    loaded = true;
    emit();
    return snapshot;
  })();
  return loadPromise;
}

function persist(nextMap: UserTagsMap) {
  snapshot = Object.keys(nextMap).length > 0 ? nextMap : EMPTY_TAGS;
  cachedList = rebuildList(snapshot);
  emit();
  void setPrefItem(STORAGE_KEYS.USER_TAGS, JSON.stringify(snapshot));
}

export function setUserTag(input: {
  username: string;
  uid?: number;
  label: string;
  note?: string;
  color?: UserTagColorKey;
}): UserTagEntry | null {
  const cleanUsername = input.username.trim();
  const key = normalizeKey(cleanUsername);
  const cleanLabel = input.label.trim().slice(0, 16);
  if (!key || !cleanLabel) return null;

  const cleanNote = input.note?.trim().slice(0, 120) || undefined;
  const color: UserTagColorKey =
    input.color && VALID_COLORS.has(input.color) ? input.color : 'blue';

  const prev = snapshot[key];
  const entry: UserTagEntry = {
    username: cleanUsername,
    uid: input.uid ?? prev?.uid,
    label: cleanLabel,
    note: cleanNote,
    color,
    updatedAt: Date.now(),
  };

  persist({ ...snapshot, [key]: entry });
  return entry;
}

export function removeUserTag(username: string): void {
  const key = normalizeKey(username);
  if (!key || !snapshot[key]) return;
  const next = { ...snapshot };
  delete next[key];
  persist(next);
}

export function clearAllUserTags(): void {
  if (Object.keys(snapshot).length === 0) return;
  persist(EMPTY_TAGS);
}

export function getUserTag(username?: string | null): UserTagEntry | undefined {
  const key = normalizeKey(username);
  return key ? snapshot[key] : undefined;
}

export function useUserTag(username?: string | null): UserTagEntry | undefined {
  const key = normalizeKey(username);
  return useSyncExternalStore(
    subscribe,
    () => (key ? snapshot[key] : undefined),
    () => (key ? snapshot[key] : undefined),
  );
}

export function useAllUserTags(): UserTagEntry[] {
  return useSyncExternalStore(
    subscribe,
    () => cachedList,
    () => cachedList,
  );
}
