import { DEFAULT_API_HOST, getNodeSeekCategory } from '@/api/config';
import type { TopicSummary } from '@/api/types';

export type HotListKind = 'realtime' | 'daily' | 'weekly';

export interface HotListTopicItem extends TopicSummary {
  /** 热度分（来自社区热榜或本地热度回退算法） */
  hotScore: number;
  /** 原始正文摘要预览 */
  summaryText?: string;
}

export interface HotListSnapshot {
  kind: HotListKind;
  items: HotListTopicItem[];
  /** Unix 秒（榜单服务端生成时间，回退模式下为本地生成时间） */
  updatedAt: number;
  /** 本地拉取毫秒时间戳 */
  fetchedAtMs: number;
  source: 'remote' | 'fallback';
}

export interface HotListKindMeta {
  kind: HotListKind;
  shortLabel: string;
  title: string;
  rangeDescription: string;
  defaultUrl: string;
  cacheTtlMs: number;
}

export const HOT_LIST_KINDS: readonly HotListKindMeta[] = [
  {
    kind: 'realtime',
    shortLabel: '实时',
    title: '实时榜',
    rangeDescription: '近 2 小时全站热度排行',
    defaultUrl: 'https://api.bimg.eu.org/hot.json',
    cacheTtlMs: 60 * 1000,
  },
  {
    kind: 'daily',
    shortLabel: '日榜',
    title: '今日热榜',
    rangeDescription: '近 24 小时全站热度排行',
    defaultUrl: 'https://api.bimg.eu.org/daily.json',
    cacheTtlMs: 5 * 60 * 1000,
  },
  {
    kind: 'weekly',
    shortLabel: '周榜',
    title: '本周热榜',
    rangeDescription: '近 7 天全站热度排行',
    defaultUrl: 'https://api.bimg.eu.org/weekly.json',
    cacheTtlMs: 10 * 60 * 1000,
  },
] as const;

export const HOT_LIST_META_MAP: Record<HotListKind, HotListKindMeta> = {
  realtime: HOT_LIST_KINDS[0],
  daily: HOT_LIST_KINDS[1],
  weekly: HOT_LIST_KINDS[2],
};

/** 手动下拉刷新的最小节流间隔，避免高频重复请求社区 CDN */
const MIN_MANUAL_REFRESH_INTERVAL_MS = 15 * 1000;
const REMOTE_TIMEOUT_MS = 6_500;

/**
 * 排除靠「回复参与」刷高回复数的抽奖 / 送福利水帖（与 web.ts 保持一致）。
 */
const LOTTERY_TITLE_REGEX =
  /抽奖|开奖|中奖|抽\s*[0-9一二两三四五六七八九十百千]+\s*[个位名份枚台只人楼]|[评回]论?\s*抽|回复\s*抽|楼层?\s*抽|抽\s*(?:鸡腿|红包|码|key|会员|兑换|激活)|送\s*[0-9一二两三四五六七八九十百千]*\s*(?:个|份)?\s*(?:鸡腿|红包)|鸡腿\s*抽|福利\s*抽|抽\s*福利|lucky\s*draw|giveaway/i;

export function isHotListLotteryTitle(title?: string | null): boolean {
  if (!title) return false;
  return LOTTERY_TITLE_REGEX.test(title);
}

const memorySnapshots = new Map<HotListKind, HotListSnapshot>();
const inFlightRequests = new Map<HotListKind, Promise<HotListSnapshot>>();

export function resetHotListCacheForTests(): void {
  memorySnapshots.clear();
  inFlightRequests.clear();
}

function toSafeInt(value: unknown, fallback = 0): number {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return Math.trunc(value);
  }
  if (typeof value === 'string' && value.trim().length > 0) {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return Math.trunc(parsed);
  }
  return fallback;
}

function toSafeFloat(value: unknown, fallback = 0): number {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === 'string' && value.trim().length > 0) {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return fallback;
}

/**
 * 容错解码社区热榜 JSON：单条缺关键字段（id / title）仅跳过该条，不让整份榜单失败。
 */
export function decodeHotListResponse(
  raw: unknown,
  kind: HotListKind,
  options?: { excludeLottery?: boolean },
): HotListSnapshot {
  if (!raw || typeof raw !== 'object') {
    throw new Error('Invalid hot list response payload');
  }
  const record = raw as Record<string, unknown>;
  const rawPosts = record.posts;
  if (!Array.isArray(rawPosts)) {
    throw new Error('Hot list response missing posts array');
  }

  const excludeLottery = options?.excludeLottery ?? true;
  const nowSec = Math.floor(Date.now() / 1000);
  const updatedAt = toSafeInt(record.updated_at, nowSec) || nowSec;
  const seen = new Set<number>();
  const items: HotListTopicItem[] = [];

  for (const entry of rawPosts) {
    if (!entry || typeof entry !== 'object') continue;
    const entryObj = entry as Record<string, unknown>;
    const postObj =
      entryObj.post && typeof entryObj.post === 'object'
        ? (entryObj.post as Record<string, unknown>)
        : entryObj;

    const id = toSafeInt(postObj.id, 0);
    const title = typeof postObj.title === 'string' ? postObj.title.trim() : '';
    if (id <= 0 || !title || seen.has(id)) continue;
    if (excludeLottery && isHotListLotteryTitle(title)) continue;

    seen.add(id);

    const author = typeof postObj.author === 'string' ? postObj.author.trim() : '';
    const authorId = toSafeInt(postObj.author_id, 0);
    const created = toSafeInt(postObj.post_timestamp, updatedAt) || updatedAt;
    const views = Math.max(0, toSafeInt(postObj.views, 0));
    const replies = Math.max(0, toSafeInt(postObj.comments, 0));
    const summaryRaw = typeof postObj.summary === 'string' ? postObj.summary.trim() : '';
    const categorySlug = typeof postObj.category === 'string' ? postObj.category.trim() : '';
    const catMeta = categorySlug ? getNodeSeekCategory(categorySlug) : undefined;
    const score = Math.max(0, toSafeFloat(entryObj.score, replies * 10 + views / 20));

    items.push({
      id,
      title,
      content: summaryRaw || undefined,
      summaryText: summaryRaw || undefined,
      url: `${DEFAULT_API_HOST}/post-${id}-1`,
      replies,
      views,
      created,
      lastTouched: created,
      hotScore: score,
      member: author
        ? {
            id: authorId > 0 ? authorId : undefined,
            username: author,
            avatar: authorId > 0 ? `${DEFAULT_API_HOST}/avatar/${authorId}.png` : undefined,
          }
        : undefined,
      node: catMeta
        ? { name: catMeta.name, title: catMeta.title }
        : categorySlug
          ? { name: categorySlug, title: categorySlug }
          : undefined,
    });
  }

  return {
    kind,
    items,
    updatedAt,
    fetchedAtMs: Date.now(),
    source: 'remote',
  };
}

/**
 * 纯匿名无状态拉取公开 CDN 热榜 JSON：
 * 显式 credentials: 'omit'，绝不携带任何 Cookie 或会话请求头，也不占用 nodeseek.com 请求配额。
 */
export async function fetchRemoteHotList(
  kind: HotListKind,
  options?: {
    userInitiated?: boolean;
    excludeLottery?: boolean;
    signal?: AbortSignal;
    customFetch?: typeof fetch;
  },
): Promise<HotListSnapshot> {
  if (options?.signal?.aborted) {
    const abortErr = new Error('The operation was aborted.');
    abortErr.name = 'AbortError';
    return Promise.reject(abortErr);
  }

  const meta = HOT_LIST_META_MAP[kind];
  const cached = memorySnapshots.get(kind);
  const nowMs = Date.now();

  if (cached && cached.source === 'remote') {
    const ageMs = nowMs - cached.fetchedAtMs;
    const ttlMs = options?.userInitiated ? MIN_MANUAL_REFRESH_INTERVAL_MS : meta.cacheTtlMs;
    if (ageMs >= 0 && ageMs < ttlMs) {
      return cached;
    }
  }

  const existingInFlight = inFlightRequests.get(kind);
  if (existingInFlight && !options?.signal) {
    return existingInFlight;
  }

  const task = (async (): Promise<HotListSnapshot> => {
    const fetchImpl = options?.customFetch ?? fetch;
    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, REMOTE_TIMEOUT_MS);

    const onExternalAbort = () => controller.abort();
    options?.signal?.addEventListener('abort', onExternalAbort, { once: true });

    try {
      const parsedUrl = new URL(meta.defaultUrl);
      if (parsedUrl.protocol !== 'https:') {
        throw new Error('Hot list endpoint must use HTTPS');
      }

      const response = await fetchImpl(parsedUrl.toString(), {
        method: 'GET',
        credentials: 'omit',
        headers: {
          Accept: 'application/json',
        },
        signal: controller.signal,
      });

      if (!response.ok) {
        throw new Error(`Hot list HTTP ${response.status}`);
      }

      const json: unknown = await response.json();
      const snapshot = decodeHotListResponse(json, kind, {
        excludeLottery: options?.excludeLottery ?? true,
      });
      if (snapshot.items.length === 0) {
        throw new Error('Hot list returned zero valid entries');
      }

      memorySnapshots.set(kind, snapshot);
      return snapshot;
    } catch (err) {
      // 如果外部主动取消，直接向上抛出；否则若内存已有旧远程快照，优先保留旧数据不闪白屏
      if (options?.signal?.aborted) {
        throw err;
      }
      if (cached && cached.source === 'remote' && cached.items.length > 0) {
        return cached;
      }
      if (timedOut) {
        throw new Error(`Hot list request timed out after ${REMOTE_TIMEOUT_MS}ms`);
      }
      throw err;
    } finally {
      clearTimeout(timer);
      options?.signal?.removeEventListener('abort', onExternalAbort);
      inFlightRequests.delete(kind);
    }
  })();

  if (!options?.signal) {
    inFlightRequests.set(kind, task);
  }
  return task;
}

/**
 * 将本地抓取的活跃主题列表打分转换为兜底热榜快照（对超过 48 小时的远古顶帖做衰减降权）。
 */
export function buildLocalFallbackHotList(
  candidates: TopicSummary[],
  kind: HotListKind = 'daily',
): HotListSnapshot {
  const nowSec = Math.floor(Date.now() / 1000);
  const seen = new Set<number>();
  const scored: HotListTopicItem[] = [];

  for (const item of candidates) {
    if (!item || item.id <= 0 || seen.has(item.id)) continue;
    if (item.isPinned || isHotListLotteryTitle(item.title)) continue;
    seen.add(item.id);

    const ageHours = item.created > 0 ? Math.max(0, (nowSec - item.created) / 3600) : 0;
    const recencyWeight =
      kind === 'realtime'
        ? ageHours > 12
          ? 0.2
          : 1.0
        : kind === 'daily'
          ? ageHours > 48
            ? 0.25
            : 1.0
          : 1.0;

    const rawScore = ((item.replies ?? 0) * 10 + (item.views ?? 0) / 20) * recencyWeight;
    scored.push({
      ...item,
      summaryText: item.content,
      hotScore: Math.round(rawScore * 10) / 10,
    });
  }

  scored.sort((a, b) => b.hotScore - a.hotScore);

  return {
    kind,
    items: scored,
    updatedAt: nowSec,
    fetchedAtMs: Date.now(),
    source: 'fallback',
  };
}
