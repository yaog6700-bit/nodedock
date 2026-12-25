import AsyncStorage from '@react-native-async-storage/async-storage';
import type { InfiniteData, QueryClient, QueryKey } from '@tanstack/react-query';

import type { PaginatedResult, TopicSummary } from '@/api/types';

export const HOME_SNAPSHOT_STORAGE_KEY = 'ns2_home_snapshot_v1';
export const HOME_SNAPSHOT_VERSION = 1 as const;
export const HOME_SNAPSHOT_MAX_AGE_MS = 24 * 60 * 60 * 1000;
export const SNAPSHOT_STALE_UPDATED_AT = 1;
export const MAX_FEED_SNAPSHOT_ITEMS = 30;
export const MAX_TRENDING_SNAPSHOT_ITEMS = 15;
export const MAX_PREVIEW_CHARS = 320;
export const SAVE_DEBOUNCE_MS = 1_000;
export const SAVE_TOUCH_INTERVAL_MS = 60 * 60 * 1000;

const MAX_FUTURE_SKEW_MS = 5 * 60 * 1000;

const HTML_ENTITY_MAP: Record<string, string> = {
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&#39;': "'",
  '&apos;': "'",
  '&nbsp;': ' ',
};

export interface HomeSnapshotScope {
  accountKey: string;
  isAuthenticated: boolean;
  webUsername?: string;
}

export interface HomeSnapshotV1 {
  version: 1;
  savedAt: number;
  accountKey: string;
  isAuthenticated: boolean;
  webUsername?: string;
  defaultTabKey: string;
  feed?: {
    feedKey: string;
    page: PaginatedResult<TopicSummary>;
  };
  trending?: PaginatedResult<TopicSummary>;
}

export interface HomeSnapshotKeyBuilders {
  trendingKey: QueryKey;
  feedKey: (feedKey: string, scope: { isAuthenticated: boolean; accountKey: string }) => QueryKey;
}

function decodePreviewEntities(input: string): string {
  return input
    .replace(/&(?:amp|lt|gt|quot|#39|apos|nbsp);/g, (match) => HTML_ENTITY_MAP[match] ?? match)
    .replace(/&#(\d+);/g, (_, num: string) => {
      const code = Number(num);
      return Number.isInteger(code) && code >= 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : '';
    })
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex: string) => {
      const code = Number.parseInt(hex, 16);
      return Number.isInteger(code) && code >= 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : '';
    });
}

function sanitizePreviewText(rawContent?: string, rawHtml?: string): string | undefined {
  let text = '';
  if (typeof rawContent === 'string' && rawContent.trim()) {
    text = rawContent;
  } else if (typeof rawHtml === 'string' && rawHtml.trim()) {
    text = decodePreviewEntities(
      rawHtml
        .replace(/<br\s*\/?>/gi, ' ')
        .replace(/<\/p>/gi, ' ')
        .replace(/<[^>]+>/g, ''),
    );
  }
  if (!text) return undefined;
  const compact = text.replace(/\s+/g, ' ').trim();
  if (!compact) return undefined;
  return compact.slice(0, MAX_PREVIEW_CHARS);
}

function finiteNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function optionalNonEmptyString(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed ? trimmed : undefined;
}

/** Trim a topic item down to lightweight fields needed for HomeFeed / HotTopicsHeader first-paint. */
export function trimTopicForSnapshot(topic: unknown): TopicSummary | null {
  if (!topic || typeof topic !== 'object') return null;
  const candidate = topic as Partial<TopicSummary>;
  const id = candidate.id;
  if (typeof id !== 'number' || !Number.isSafeInteger(id) || id <= 0) {
    return null;
  }
  const title = optionalNonEmptyString(candidate.title);
  if (!title) return null;

  const content = sanitizePreviewText(candidate.content, candidate.contentRendered);
  const replies = finiteNumber(candidate.replies);
  const created = finiteNumber(candidate.created);
  const lastModified = finiteNumber(candidate.lastModified);
  const lastTouched = finiteNumber(candidate.lastTouched);
  const url = optionalNonEmptyString(candidate.url);
  const lastReplyBy = optionalNonEmptyString(candidate.lastReplyBy);

  let member: TopicSummary['member'];
  if (candidate.member && typeof candidate.member === 'object') {
    const username = optionalNonEmptyString(candidate.member.username);
    if (username) {
      const memberId = finiteNumber(candidate.member.id);
      const avatar = optionalNonEmptyString(candidate.member.avatar);
      const badges = Array.isArray(candidate.member.badges)
        ? candidate.member.badges.filter(
            (b): b is string => typeof b === 'string' && b.trim().length > 0,
          )
        : undefined;
      member = {
        username,
        ...(memberId !== undefined ? { id: memberId } : {}),
        ...(avatar ? { avatar } : {}),
        ...(candidate.member.isPro === true ? { isPro: true } : {}),
        ...(badges && badges.length > 0 ? { badges } : {}),
      };
    }
  }

  let node: TopicSummary['node'];
  if (candidate.node && typeof candidate.node === 'object') {
    const name = optionalNonEmptyString(candidate.node.name);
    if (name) {
      const nodeTitle = optionalNonEmptyString(candidate.node.title) ?? name;
      const avatar = optionalNonEmptyString(candidate.node.avatar);
      node = {
        name,
        title: nodeTitle,
        ...(avatar ? { avatar } : {}),
      };
    }
  }

  return {
    id,
    title,
    replies: replies !== undefined && replies >= 0 ? replies : 0,
    created: created !== undefined && created >= 0 ? created : 0,
    ...(candidate.isPinned === true ? { isPinned: true } : {}),
    ...(content ? { content } : {}),
    ...(url ? { url } : {}),
    ...(lastModified !== undefined ? { lastModified } : {}),
    ...(lastTouched !== undefined ? { lastTouched } : {}),
    ...(lastReplyBy ? { lastReplyBy } : {}),
    ...(member ? { member } : {}),
    ...(node ? { node } : {}),
  };
}

/** Validate, deduplicate, and cap a first-page feed payload for disk persistence. */
export function trimPageForSnapshot(
  raw: unknown,
  maxItems: number,
): PaginatedResult<TopicSummary> | null {
  if (!raw || typeof raw !== 'object') return null;
  const candidate = raw as Partial<PaginatedResult<TopicSummary>>;
  if (!Array.isArray(candidate.items) || candidate.items.length === 0) {
    return null;
  }

  const seen = new Set<number>();
  const items: TopicSummary[] = [];
  for (const entry of candidate.items) {
    const trimmed = trimTopicForSnapshot(entry);
    if (!trimmed || seen.has(trimmed.id)) continue;
    seen.add(trimmed.id);
    items.push(trimmed);
    if (items.length >= maxItems) break;
  }

  if (items.length === 0) {
    return null;
  }

  const source: PaginatedResult<TopicSummary>['source'] =
    candidate.source === 'rss' ? 'rss' : 'web';

  return {
    items,
    page: 1,
    hasMore: Boolean(candidate.hasMore),
    source,
  };
}

/** Parse and validate a serialized Home snapshot from storage, rejecting stale or malformed payloads. */
export function parseHomeSnapshot(raw: string | null, now = Date.now()): HomeSnapshotV1 | null {
  if (!raw) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object') return null;

  const candidate = parsed as Partial<HomeSnapshotV1>;
  if (candidate.version !== HOME_SNAPSHOT_VERSION) return null;
  if (typeof candidate.isAuthenticated !== 'boolean') return null;

  const accountKey = optionalNonEmptyString(candidate.accountKey);
  const defaultTabKey = optionalNonEmptyString(candidate.defaultTabKey);
  if (!accountKey || !defaultTabKey) return null;

  const savedAt = finiteNumber(candidate.savedAt);
  if (
    savedAt === undefined ||
    savedAt <= 0 ||
    now - savedAt > HOME_SNAPSHOT_MAX_AGE_MS ||
    savedAt > now + MAX_FUTURE_SKEW_MS
  ) {
    return null;
  }

  const webUsername = optionalNonEmptyString(candidate.webUsername);

  let feed: HomeSnapshotV1['feed'];
  if (candidate.feed && typeof candidate.feed === 'object') {
    const feedKey = optionalNonEmptyString(candidate.feed.feedKey);
    const page = feedKey ? trimPageForSnapshot(candidate.feed.page, MAX_FEED_SNAPSHOT_ITEMS) : null;
    if (feedKey && page) {
      feed = { feedKey, page };
    }
  }

  const trending =
    trimPageForSnapshot(candidate.trending, MAX_TRENDING_SNAPSHOT_ITEMS) ?? undefined;

  if (!feed && !trending) {
    return null;
  }

  return {
    version: HOME_SNAPSHOT_VERSION,
    savedAt,
    accountKey,
    isAuthenticated: candidate.isAuthenticated,
    ...(webUsername ? { webUsername } : {}),
    defaultTabKey,
    ...(feed ? { feed } : {}),
    ...(trending ? { trending } : {}),
  };
}

/** Build a trimmed Home snapshot object for the active read scope and default tab. */
export function buildHomeSnapshot(input: {
  scope: HomeSnapshotScope;
  defaultTabKey: string;
  feedPage?: PaginatedResult<TopicSummary>;
  trendingPage?: PaginatedResult<TopicSummary>;
  now?: number;
}): HomeSnapshotV1 | null {
  const accountKey = optionalNonEmptyString(input.scope.accountKey);
  const defaultTabKey = optionalNonEmptyString(input.defaultTabKey);
  if (!accountKey || !defaultTabKey) return null;

  const webUsername = optionalNonEmptyString(input.scope.webUsername);
  const trending =
    trimPageForSnapshot(input.trendingPage, MAX_TRENDING_SNAPSHOT_ITEMS) ?? undefined;
  const feedPage = trimPageForSnapshot(input.feedPage, MAX_FEED_SNAPSHOT_ITEMS) ?? undefined;
  const feed = feedPage ? { feedKey: defaultTabKey, page: feedPage } : undefined;

  if (!feed && !trending) {
    return null;
  }

  return {
    version: HOME_SNAPSHOT_VERSION,
    savedAt: input.now ?? Date.now(),
    accountKey,
    isAuthenticated: input.scope.isAuthenticated,
    ...(webUsername ? { webUsername } : {}),
    defaultTabKey,
    ...(feed ? { feed } : {}),
    ...(trending ? { trending } : {}),
  };
}

/** Seed a validated Home snapshot into TanStack Query with stale timestamps for background SWR. */
export function seedHomeSnapshotToQueryClient(
  queryClient: QueryClient,
  snapshot: HomeSnapshotV1,
  scope: HomeSnapshotScope,
  keys: HomeSnapshotKeyBuilders,
): { seededFeed: boolean; seededTrending: boolean } {
  const outcome = { seededFeed: false, seededTrending: false };
  if (snapshot.accountKey !== scope.accountKey) {
    return outcome;
  }

  if (snapshot.trending?.items.length && queryClient.getQueryData(keys.trendingKey) === undefined) {
    queryClient.setQueryData<PaginatedResult<TopicSummary>>(keys.trendingKey, snapshot.trending, {
      updatedAt: SNAPSHOT_STALE_UPDATED_AT,
    });
    outcome.seededTrending = true;
  }

  if (snapshot.feed?.page.items.length && snapshot.isAuthenticated === scope.isAuthenticated) {
    const { feedKey, page } = snapshot.feed;
    const feedQueryKey = keys.feedKey(feedKey, {
      isAuthenticated: scope.isAuthenticated,
      accountKey: scope.accountKey,
    });
    if (queryClient.getQueryData(feedQueryKey) === undefined) {
      queryClient.setQueryData<InfiniteData<PaginatedResult<TopicSummary>>>(
        feedQueryKey,
        { pages: [page], pageParams: [1] },
        { updatedAt: SNAPSHOT_STALE_UPDATED_AT },
      );
      outcome.seededFeed = true;
    }
  }

  return outcome;
}

let preloadPromise: Promise<HomeSnapshotV1 | null> | null = null;
let loadedSnapshot: HomeSnapshotV1 | null = null;
let hasPreloaded = false;
let saveTimer: ReturnType<typeof setTimeout> | null = null;
let pendingSnapshot: HomeSnapshotV1 | null = null;
let lastSavedSignature = '';
let lastSavedAt = 0;
let generation = 0;

function clearScheduledTimer(): void {
  if (saveTimer !== null) {
    clearTimeout(saveTimer);
    saveTimer = null;
  }
}

function buildSnapshotSignature(snapshot: HomeSnapshotV1): string {
  return JSON.stringify({ ...snapshot, savedAt: 0 });
}

/** Kick off or await the initial AsyncStorage read for the Home snapshot. */
export function preloadHomeSnapshot(): Promise<HomeSnapshotV1 | null> {
  if (hasPreloaded) {
    return Promise.resolve(loadedSnapshot);
  }
  if (preloadPromise) {
    return preloadPromise;
  }

  const startGeneration = generation;
  let task!: Promise<HomeSnapshotV1 | null>;
  task = (async () => {
    try {
      const raw = await AsyncStorage?.getItem?.(HOME_SNAPSHOT_STORAGE_KEY);
      if (generation !== startGeneration) {
        return loadedSnapshot;
      }
      const parsed = parseHomeSnapshot(raw ?? null);
      loadedSnapshot = parsed;
      hasPreloaded = true;
      return parsed;
    } catch {
      if (generation === startGeneration) {
        loadedSnapshot = null;
        hasPreloaded = true;
      }
      return null;
    } finally {
      if (preloadPromise === task) {
        preloadPromise = null;
      }
    }
  })();

  preloadPromise = task;
  return task;
}

/** Synchronously inspect whether the disk snapshot preload has finished. */
export function getPreloadedHomeSnapshot(): {
  loaded: boolean;
  snapshot: HomeSnapshotV1 | null;
} {
  return {
    loaded: hasPreloaded,
    snapshot: loadedSnapshot,
  };
}

/** Debounce persistence of the latest Home snapshot to AsyncStorage. */
export function scheduleHomeSnapshotSave(
  snapshot: HomeSnapshotV1,
  delayMs = SAVE_DEBOUNCE_MS,
): void {
  pendingSnapshot = snapshot;
  loadedSnapshot = snapshot;
  hasPreloaded = true;
  clearScheduledTimer();
  saveTimer = setTimeout(() => {
    saveTimer = null;
    void flushHomeSnapshotSave();
  }, delayMs);
}

/** Immediately flush any pending Home snapshot write to AsyncStorage. */
export async function flushHomeSnapshotSave(): Promise<void> {
  clearScheduledTimer();
  const snapshot = pendingSnapshot;
  pendingSnapshot = null;
  if (!snapshot) return;

  const signature = buildSnapshotSignature(snapshot);
  if (signature === lastSavedSignature && snapshot.savedAt - lastSavedAt < SAVE_TOUCH_INTERVAL_MS) {
    return;
  }

  const writeGeneration = generation;
  try {
    await AsyncStorage?.setItem?.(HOME_SNAPSHOT_STORAGE_KEY, JSON.stringify(snapshot));
    if (generation === writeGeneration) {
      lastSavedSignature = signature;
      lastSavedAt = snapshot.savedAt;
    }
  } catch {
    // Best-effort local snapshot persistence
  }
}

/** Cancel pending snapshot writes and remove the cached Home snapshot from memory and disk. */
export async function clearHomeSnapshot(): Promise<void> {
  generation += 1;
  clearScheduledTimer();
  pendingSnapshot = null;
  loadedSnapshot = null;
  hasPreloaded = true;
  preloadPromise = null;
  lastSavedSignature = '';
  lastSavedAt = 0;

  try {
    await AsyncStorage?.removeItem?.(HOME_SNAPSHOT_STORAGE_KEY);
  } catch {
    // Ignore storage removal failures
  }
}

/** Reset module-level snapshot state (for unit tests only). */
export function resetHomeSnapshotCacheForTests(): void {
  generation += 1;
  clearScheduledTimer();
  pendingSnapshot = null;
  loadedSnapshot = null;
  hasPreloaded = false;
  preloadPromise = null;
  lastSavedSignature = '';
  lastSavedAt = 0;
}
