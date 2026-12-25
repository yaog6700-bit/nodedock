import { useSyncExternalStore } from 'react';

import { getPrefItem, setPrefItem, STORAGE_KEYS } from '@/store/storage';

const CLIENT_BADGE_TTL_MS = 60 * 24 * 60 * 60 * 1000;
const CLIENT_BADGE_MAX_USERS = 1000;

type ClientBadgeUserMap = Record<string, number>;

const EMPTY_MAP: ClientBadgeUserMap = {};
let snapshot: ClientBadgeUserMap = EMPTY_MAP;
let loaded = false;
let loadPromise: Promise<ClientBadgeUserMap> | null = null;
let persistTimer: ReturnType<typeof setTimeout> | null = null;
const listeners = new Set<() => void>();

function normalizeKey(username?: string | null): string {
  return (username ?? '').trim().toLowerCase();
}

function emit() {
  for (const listener of listeners) {
    listener();
  }
}

export function parseClientBadgeUsers(raw: string | null, nowMs = Date.now()): ClientBadgeUserMap {
  if (!raw) return EMPTY_MAP;
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return EMPTY_MAP;
    }
    const entries: [string, number][] = [];
    for (const [rawName, ts] of Object.entries(parsed as Record<string, unknown>)) {
      const key = normalizeKey(rawName);
      if (!key || typeof ts !== 'number' || !Number.isFinite(ts) || ts <= 0) continue;
      if (nowMs - ts > CLIENT_BADGE_TTL_MS) continue;
      entries.push([key, ts]);
    }
    if (entries.length === 0) return EMPTY_MAP;
    entries.sort((a, b) => b[1] - a[1]);
    return Object.fromEntries(entries.slice(0, CLIENT_BADGE_MAX_USERS));
  } catch {
    return EMPTY_MAP;
  }
}

export function loadClientBadgeUsers(): Promise<ClientBadgeUserMap> {
  if (loadPromise) return loadPromise;
  loadPromise = (async () => {
    const raw = await getPrefItem(STORAGE_KEYS.CLIENT_BADGE_USERS);
    const parsed = parseClientBadgeUsers(raw);
    snapshot = Object.keys(snapshot).length > 0 ? { ...parsed, ...snapshot } : parsed;
    loaded = true;
    emit();
    return snapshot;
  })();
  return loadPromise;
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  if (!loaded) {
    loaded = true;
    void loadClientBadgeUsers();
  }
  return () => {
    listeners.delete(listener);
  };
}

function schedulePersist() {
  if (persistTimer) return;
  persistTimer = setTimeout(() => {
    persistTimer = null;
    void setPrefItem(STORAGE_KEYS.CLIENT_BADGE_USERS, JSON.stringify(snapshot));
  }, 500);
  (persistTimer as unknown as { unref?: () => void }).unref?.();
}

export function recordClientBadgeUser(username?: string | null, nowMs = Date.now()): void {
  const key = normalizeKey(username);
  if (!key || key === '我' || key === 'nodeseek' || key === '匿名') return;
  const prev = snapshot[key];
  if (prev && nowMs - prev < 60_000) return;

  const next: ClientBadgeUserMap = { ...snapshot, [key]: nowMs };
  const keys = Object.keys(next);
  if (keys.length > CLIENT_BADGE_MAX_USERS) {
    const trimmed = Object.entries(next)
      .sort((a, b) => b[1] - a[1])
      .slice(0, CLIENT_BADGE_MAX_USERS);
    snapshot = Object.fromEntries(trimmed);
  } else {
    snapshot = next;
  }
  emit();
  schedulePersist();
}

export function hasRecordedClientBadgeUser(username?: string | null, nowMs = Date.now()): boolean {
  const key = normalizeKey(username);
  if (!key) return false;
  const ts = snapshot[key];
  if (!ts) return false;
  return nowMs - ts <= CLIENT_BADGE_TTL_MS;
}

export function useRecordedClientBadgeUser(username?: string | null): boolean {
  const key = normalizeKey(username);
  return useSyncExternalStore(
    subscribe,
    () => (key ? Boolean(snapshot[key]) : false),
    () => (key ? Boolean(snapshot[key]) : false),
  );
}
