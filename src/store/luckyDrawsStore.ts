import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';
import { useSyncExternalStore } from 'react';

import { queryLuckyDrawResult } from '@/services/luckyDrawQuery';
import { getPrefItem, setPrefItem, STORAGE_KEYS } from '@/store/storage';
import {
  computeRecordStatusFromWinners,
  extractLuckyDraws,
  type LuckyDrawLink,
  type LuckyDrawWinner,
  type LuckyRecordStatus,
} from '@/utils/luckyDrawMarker';

export { computeRecordStatusFromWinners, type LuckyRecordStatus };

export interface LuckyDrawRecord {
  key: string;
  postId: number;
  topicTitle?: string;
  authorUsername?: string;
  luckyUrl: string;
  drawTimeMs: number;
  prizeCount: number;
  startFloor: number;
  allowDuplicate: boolean;
  /** 用户在该帖针对本轮抽奖有效参与的最新楼层号（兼容展示） */
  myReplyFloor?: number;
  /** 用户在本轮抽奖有效期内（`floor >= startFloor` 且回帖早于 `drawTimeMs`）的所有参与楼层 */
  myReplyFloors?: number[];
  /** 已调度的 iOS 本地定时开奖提醒通知 ID */
  notificationId?: string;
  status: LuckyRecordStatus;
  /** 是否已经向用户弹出过开奖/中奖结果提醒，防止重复打扰 */
  notifiedResult?: boolean;
  winners?: LuckyDrawWinner[];
  summaryText?: string;
  lastCheckedAt?: number;
  createdAt: number;
}

const MAX_LUCKY_RECORDS = 150;
const EMPTY_LIST: LuckyDrawRecord[] = [];

let snapshot: LuckyDrawRecord[] = EMPTY_LIST;
let loaded = false;
let loadPromise: Promise<LuckyDrawRecord[]> | null = null;
let persistQueue: Promise<void> = Promise.resolve();
const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) {
    listener();
  }
}

function mergeQualifyingFloors(
  existing: readonly number[] | undefined,
  added: readonly (number | undefined)[],
  startFloor: number,
): number[] {
  const minFloor = Math.max(1, startFloor);
  const set = new Set<number>();
  for (const f of existing ?? []) {
    if (typeof f === 'number' && Number.isSafeInteger(f) && f >= minFloor) {
      set.add(f);
    }
  }
  for (const f of added) {
    if (typeof f === 'number' && Number.isSafeInteger(f) && f >= minFloor) {
      set.add(f);
    }
  }
  return Array.from(set).sort((a, b) => a - b);
}

export function parseLuckyDrawRecords(raw: string | null): LuckyDrawRecord[] {
  if (!raw) return EMPTY_LIST;
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return EMPTY_LIST;
    const out: LuckyDrawRecord[] = [];
    const seen = new Set<string>();
    for (const item of parsed) {
      if (!item || typeof item !== 'object') continue;
      const r = item as Partial<LuckyDrawRecord>;
      if (
        typeof r.key !== 'string' ||
        !r.key ||
        seen.has(r.key) ||
        typeof r.postId !== 'number' ||
        typeof r.drawTimeMs !== 'number' ||
        typeof r.luckyUrl !== 'string'
      ) {
        continue;
      }
      seen.add(r.key);
      const startFloor = typeof r.startFloor === 'number' && r.startFloor > 0 ? r.startFloor : 1;
      const rawFloors = Array.isArray(r.myReplyFloors)
        ? r.myReplyFloors
        : typeof r.myReplyFloor === 'number'
          ? [r.myReplyFloor]
          : [];
      const validFloors = mergeQualifyingFloors([], rawFloors, startFloor);
      out.push({
        key: r.key,
        postId: r.postId,
        topicTitle: typeof r.topicTitle === 'string' ? r.topicTitle : undefined,
        authorUsername: typeof r.authorUsername === 'string' ? r.authorUsername : undefined,
        luckyUrl: r.luckyUrl,
        drawTimeMs: r.drawTimeMs,
        prizeCount: typeof r.prizeCount === 'number' && r.prizeCount > 0 ? r.prizeCount : 1,
        startFloor,
        allowDuplicate: Boolean(r.allowDuplicate),
        myReplyFloor: validFloors.length > 0 ? validFloors[validFloors.length - 1] : undefined,
        myReplyFloors: validFloors.length > 0 ? validFloors : undefined,
        notificationId: typeof r.notificationId === 'string' ? r.notificationId : undefined,
        status:
          r.status === 'won' || r.status === 'lost' || r.status === 'drawn' ? r.status : 'waiting',
        notifiedResult: typeof r.notifiedResult === 'boolean' ? r.notifiedResult : undefined,
        winners: Array.isArray(r.winners) ? r.winners : undefined,
        summaryText: typeof r.summaryText === 'string' ? r.summaryText : undefined,
        lastCheckedAt: typeof r.lastCheckedAt === 'number' ? r.lastCheckedAt : undefined,
        createdAt: typeof r.createdAt === 'number' ? r.createdAt : Date.now(),
      });
    }
    return out.slice(0, MAX_LUCKY_RECORDS);
  } catch {
    return EMPTY_LIST;
  }
}

export function loadLuckyDrawRecords(): Promise<LuckyDrawRecord[]> {
  if (loaded) {
    return Promise.resolve(snapshot);
  }
  if (loadPromise) return loadPromise;
  loadPromise = (async () => {
    try {
      const raw = await getPrefItem(STORAGE_KEYS.LUCKY_DRAWS);
      const parsed = parseLuckyDrawRecords(raw);
      if (snapshot.length === 0) {
        snapshot = parsed;
      } else {
        const merged = new Map<string, LuckyDrawRecord>();
        for (const item of parsed) merged.set(item.key, item);
        for (const item of snapshot) merged.set(item.key, item);
        snapshot = Array.from(merged.values())
          .sort((a, b) => b.createdAt - a.createdAt)
          .slice(0, MAX_LUCKY_RECORDS);
      }
      loaded = true;
      emit();
      return snapshot;
    } finally {
      loadPromise = null;
    }
  })();
  return loadPromise;
}

export function subscribeLuckyDrawRecords(listener: () => void): () => void {
  listeners.add(listener);
  if (!loaded && !loadPromise) {
    void loadLuckyDrawRecords();
  }
  return () => {
    listeners.delete(listener);
  };
}

const subscribe = subscribeLuckyDrawRecords;

async function persistNow(next: LuckyDrawRecord[]) {
  snapshot = next.slice(0, MAX_LUCKY_RECORDS);
  const serialized = JSON.stringify(snapshot);
  emit();
  const writeTask = persistQueue.then(
    () => setPrefItem(STORAGE_KEYS.LUCKY_DRAWS, serialized),
    () => setPrefItem(STORAGE_KEYS.LUCKY_DRAWS, serialized),
  );
  persistQueue = writeTask.then(
    () => undefined,
    () => undefined,
  );
  await writeTask;
}

async function scheduleDrawLocalNotification(
  draw: LuckyDrawLink,
  topicTitle?: string,
): Promise<string | undefined> {
  if (Platform.OS === 'web') return undefined;
  const now = Date.now();
  if (draw.drawTimeMs <= now + 3_000) {
    return undefined;
  }
  try {
    const perm = await Notifications.getPermissionsAsync();
    let granted = perm.granted;
    if (!granted && perm.canAskAgain) {
      const asked = await Notifications.requestPermissionsAsync();
      granted = asked.granted;
    }
    if (!granted) return undefined;

    const id = await Notifications.scheduleNotificationAsync({
      content: {
        title: '🎁 抽奖已到开奖时间',
        body: topicTitle
          ? `「${topicTitle}」正在开奖（共抽 ${draw.prizeCount} 份），点击查看中奖结果`
          : `主题 #${draw.postId} 抽奖已到点（共抽 ${draw.prizeCount} 份），点击查看是否中奖`,
        sound: 'default',
        data: {
          route: `/topic/${draw.postId}`,
          luckyKey: draw.key,
        },
      },
      trigger: {
        type: Notifications.SchedulableTriggerInputTypes.DATE,
        date: new Date(draw.drawTimeMs),
      },
    });
    return id;
  } catch {
    return undefined;
  }
}

async function cancelDrawNotification(notificationId?: string): Promise<void> {
  if (!notificationId || Platform.OS === 'web') return;
  try {
    await Notifications.cancelScheduledNotificationAsync(notificationId);
  } catch {
    // 忽略已触发或已失效的定时通知
  }
}

export async function trackLuckyDraw(
  draw: LuckyDrawLink,
  meta?: {
    topicTitle?: string;
    authorUsername?: string;
    myReplyFloor?: number;
    scheduleNotification?: boolean;
  },
): Promise<{ record: LuckyDrawRecord; scheduledNotification: boolean }> {
  await loadLuckyDrawRecords();
  const initialExisting = snapshot.find((item) => item.key === draw.key);
  if (initialExisting?.notificationId) {
    await cancelDrawNotification(initialExisting.notificationId);
  }

  const shouldSchedule = meta?.scheduleNotification !== false;
  const notificationId = shouldSchedule
    ? await scheduleDrawLocalNotification(draw, meta?.topicTitle ?? initialExisting?.topicTitle)
    : undefined;

  // 重新读取等待权限/调度通知期间可能已被开奖检查或回帖楼层更新过的最新记录，避免旧快照覆盖新字段
  const existing = snapshot.find((item) => item.key === draw.key) ?? initialExisting;
  const mergedFloors = mergeQualifyingFloors(
    existing?.myReplyFloors ?? (existing?.myReplyFloor ? [existing.myReplyFloor] : undefined),
    [meta?.myReplyFloor],
    draw.startFloor,
  );

  const record: LuckyDrawRecord = {
    key: draw.key,
    postId: draw.postId,
    topicTitle: meta?.topicTitle ?? existing?.topicTitle,
    authorUsername: meta?.authorUsername ?? existing?.authorUsername,
    luckyUrl: draw.luckyUrl,
    drawTimeMs: draw.drawTimeMs,
    prizeCount: draw.prizeCount,
    startFloor: draw.startFloor,
    allowDuplicate: draw.allowDuplicate,
    myReplyFloor: mergedFloors.length > 0 ? mergedFloors[mergedFloors.length - 1] : undefined,
    myReplyFloors: mergedFloors.length > 0 ? mergedFloors : undefined,
    notificationId,
    status: existing?.status ?? 'waiting',
    notifiedResult: existing?.notifiedResult,
    winners: existing?.winners,
    summaryText: existing?.summaryText,
    lastCheckedAt: existing?.lastCheckedAt,
    createdAt: existing?.createdAt ?? Date.now(),
  };

  const next = [record, ...snapshot.filter((item) => item.key !== draw.key)];
  await persistNow(next);
  return { record, scheduledNotification: Boolean(notificationId) };
}

export async function untrackLuckyDraw(key: string): Promise<void> {
  await loadLuckyDrawRecords();
  const existing = snapshot.find((item) => item.key === key);
  if (existing?.notificationId) {
    await cancelDrawNotification(existing.notificationId);
  }
  await persistNow(snapshot.filter((item) => item.key !== key));
}

export async function attachReplyFloorToTrackedDraws(
  postId: number,
  floor?: number,
  repliedAtMs = Date.now(),
): Promise<number> {
  if (!postId || !floor || floor <= 0) return 0;
  await loadLuckyDrawRecords();
  let updatedCount = 0;
  const next = snapshot.map((item) => {
    if (item.postId !== postId) return item;
    // 仅将本次回帖楼层绑定到「尚未截止」且「楼层达到起始要求」的本轮抽奖，严禁串绑到同帖已截止或更高起始楼层的其他抽奖
    if (item.status !== 'waiting' || item.drawTimeMs <= repliedAtMs) {
      return item;
    }
    if (floor < Math.max(1, item.startFloor)) {
      return item;
    }
    const prevFloors = item.myReplyFloors ?? (item.myReplyFloor ? [item.myReplyFloor] : []);
    const merged = mergeQualifyingFloors(prevFloors, [floor], item.startFloor);
    const latestFloor = merged[merged.length - 1];
    if (
      merged.length === prevFloors.length &&
      merged.every((v, idx) => v === prevFloors[idx]) &&
      item.myReplyFloor === latestFloor
    ) {
      return item;
    }
    updatedCount += 1;
    return {
      ...item,
      myReplyFloor: latestFloor,
      myReplyFloors: merged,
    };
  });
  if (updatedCount > 0) {
    await persistNow(next);
  }
  return updatedCount;
}

/**
 * 用户在含有官方抽奖链接的帖子里发表回复后：
 * - 仅针对回帖时刻尚未截止（`drawTimeMs > repliedAtMs`）且楼层符合起始条件（`floor >= startFloor`）的抽奖自动追踪并绑定楼层；
 * - 同帖内已经开过奖的旧抽奖或更高起始楼层的后续抽奖不会被误追踪，也不会被串绑楼层。
 */
export async function autoTrackTopicDrawsOnReply(
  postId: number,
  params: {
    content?: string | null;
    contentRendered?: string | null;
    topicTitle?: string;
    authorUsername?: string;
    myReplyFloor?: number;
    repliedAtMs?: number;
  },
): Promise<{ newlyTracked: number; updatedFloors: number }> {
  if (!postId || postId <= 0) {
    return { newlyTracked: 0, updatedFloors: 0 };
  }
  const repliedAtMs = params.repliedAtMs ?? Date.now();
  const floor = params.myReplyFloor && params.myReplyFloor > 0 ? params.myReplyFloor : undefined;
  const allDraws = extractLuckyDraws([params.content, params.contentRendered], postId);
  const eligibleDraws = allDraws.filter(
    (draw) =>
      draw.drawTimeMs > repliedAtMs &&
      (floor === undefined || floor >= Math.max(1, draw.startFloor)),
  );

  if (eligibleDraws.length === 0) {
    const updatedFloors = floor
      ? await attachReplyFloorToTrackedDraws(postId, floor, repliedAtMs)
      : 0;
    return { newlyTracked: 0, updatedFloors };
  }

  await loadLuckyDrawRecords();
  let newlyTracked = 0;

  for (const draw of eligibleDraws) {
    const existing = snapshot.find((item) => item.key === draw.key);
    if (!existing) {
      await trackLuckyDraw(draw, {
        topicTitle: params.topicTitle,
        authorUsername: params.authorUsername,
        myReplyFloor: floor,
        scheduleNotification: draw.drawTimeMs > repliedAtMs,
      });
      newlyTracked += 1;
    }
  }

  const updatedFloors = floor
    ? await attachReplyFloorToTrackedDraws(postId, floor, repliedAtMs)
    : 0;

  return { newlyTracked, updatedFloors };
}

export async function markLuckyDrawNotified(key: string): Promise<void> {
  if (!key) return;
  await loadLuckyDrawRecords();
  let changed = false;
  const next = snapshot.map((item) => {
    if (item.key !== key || item.notifiedResult) return item;
    changed = true;
    return { ...item, notifiedResult: true };
  });
  if (changed) {
    await persistNow(next);
  }
}

export async function checkAndSaveLuckyDrawResult(
  draw: LuckyDrawLink,
  options?: {
    activeUsername?: string | null;
    topicTitle?: string;
    authorUsername?: string;
    persistIfUntracked?: boolean;
  },
): Promise<{
  status: LuckyRecordStatus | 'pending';
  winners: LuckyDrawWinner[];
  summaryText?: string;
  isWinner: boolean;
}> {
  await loadLuckyDrawRecords();
  const res = await queryLuckyDrawResult(draw);
  if (res.status === 'pending') {
    return {
      status: 'pending',
      winners: [],
      summaryText: res.summaryText,
      isWinner: false,
    };
  }

  const existing = snapshot.find((item) => item.key === draw.key);
  const existingFloors =
    existing?.myReplyFloors ?? (existing?.myReplyFloor ? [existing.myReplyFloor] : undefined);
  const status = computeRecordStatusFromWinners(
    res.winners,
    options?.activeUsername,
    existingFloors,
  );
  const isWinner = status === 'won';

  if (existing || options?.persistIfUntracked) {
    const updated: LuckyDrawRecord = {
      key: draw.key,
      postId: draw.postId,
      topicTitle: options?.topicTitle ?? existing?.topicTitle,
      authorUsername: options?.authorUsername ?? existing?.authorUsername,
      luckyUrl: draw.luckyUrl,
      drawTimeMs: draw.drawTimeMs,
      prizeCount: draw.prizeCount,
      startFloor: draw.startFloor,
      allowDuplicate: draw.allowDuplicate,
      myReplyFloor: existing?.myReplyFloor,
      myReplyFloors: existing?.myReplyFloors,
      notificationId: existing?.notificationId,
      status,
      notifiedResult: existing?.notifiedResult,
      winners: res.winners,
      summaryText: res.summaryText,
      lastCheckedAt: res.checkedAt,
      createdAt: existing?.createdAt ?? Date.now(),
    };
    const next = existing
      ? snapshot.map((item) => (item.key === draw.key ? updated : item))
      : [updated, ...snapshot];
    await persistNow(next);
  }

  return {
    status,
    winners: res.winners,
    summaryText: res.summaryText,
    isWinner,
  };
}

export function useLuckyDrawRecords(): LuckyDrawRecord[] {
  return useSyncExternalStore(
    subscribe,
    () => snapshot,
    () => snapshot,
  );
}

export function useLuckyDrawRecord(key: string): LuckyDrawRecord | undefined {
  return useSyncExternalStore(
    subscribe,
    () => snapshot.find((item) => item.key === key),
    () => snapshot.find((item) => item.key === key),
  );
}

/** Reset module-level hydration state (for unit tests only). */
export function __resetLuckyDrawsStoreForTests(): void {
  snapshot = EMPTY_LIST;
  loaded = false;
  loadPromise = null;
  persistQueue = Promise.resolve();
  listeners.clear();
}
