import { useQueryClient } from '@tanstack/react-query';
import * as BackgroundTask from 'expo-background-task';
import * as Notifications from 'expo-notifications';
import { AndroidImportance } from 'expo-notifications';
import { router, useNavigationContainerRef } from 'expo-router';
import * as TaskManager from 'expo-task-manager';
import { useEffect, useRef, useState } from 'react';
import { AppState, type AppStateStatus, Platform } from 'react-native';

import { configureApiClient, getWebSession } from '@/api/client';
import { queryKeys } from '@/api/queryKeys';
import type {
  NotificationItem,
  NotificationTabCategory,
  NotificationUnreadCounts,
  WebSession,
} from '@/api/types';
import { invalidatePostPageCache, web } from '@/api/web';
import { resetKeywordAlertBaseline, runKeywordAlertCheck } from '@/services/keywordAlertCheck';
import { dispatchNotificationNavigation } from '@/services/notificationNavigation';
import {
  DEFAULT_QUIET_END_MINUTES,
  DEFAULT_QUIET_HOURS_SETTINGS,
  DEFAULT_QUIET_START_MINUTES,
  isInQuietHours,
  normalizeMinutesOfDay,
  parseQuietMinutes,
  type QuietHoursSettings,
} from '@/services/quietHours';
import { readKeywordAlertSettings, saveKeywordAlertEnabled } from '@/store/keywordAlerts';
import {
  deletePrefItem,
  getPrefItem,
  getSecureItem,
  setPrefItem,
  STORAGE_KEYS,
} from '@/store/storage';
import { logger } from '@/utils/logger';

// 保留历史字符串值不改，避免已安装用户的后台任务注册或 Android 通知渠道失效
export const NOTIFICATION_BG_TASK = 'V2EX_BACKGROUND_NOTIFICATIONS_TASK';
const ANDROID_CHANNEL_ID = 'v2ex-messages';

if (Platform.OS !== 'web') {
  Notifications.setNotificationHandler({
    handleNotification: async () => ({
      shouldShowBanner: true,
      shouldShowList: true,
      shouldPlaySound: true,
      shouldSetBadge: true,
    }),
  });
}

async function ensureAndroidChannel(): Promise<void> {
  if (Platform.OS !== 'android') return;
  try {
    await Notifications.setNotificationChannelAsync(ANDROID_CHANNEL_ID, {
      name: '消息提醒',
      importance: AndroidImportance.DEFAULT,
      vibrationPattern: [0, 200, 150, 200],
    });
  } catch {
    // Ignore channel setup failures
  }
}

export async function syncAppBadgeCount(count: number): Promise<void> {
  if (Platform.OS === 'web') return;
  try {
    await Notifications.setBadgeCountAsync(Math.max(0, Math.floor(count)));
  } catch {
    // Ignore badge API errors on unsupported devices
  }
}

export async function getBackgroundNotificationsEnabled(): Promise<boolean> {
  const saved = await getPrefItem(STORAGE_KEYS.BG_NOTIFICATIONS_ENABLED);
  return saved === '1';
}

type QuietHoursListener = (settings: QuietHoursSettings) => void;
const quietHoursListeners = new Set<QuietHoursListener>();
let cachedQuietHours: QuietHoursSettings | null = null;

function notifyQuietHoursListeners(settings: QuietHoursSettings): void {
  cachedQuietHours = settings;
  for (const listener of quietHoursListeners) {
    listener(settings);
  }
}

export async function getQuietHoursSettings(): Promise<QuietHoursSettings> {
  const [quietRaw, startRaw, endRaw] = await Promise.all([
    getPrefItem(STORAGE_KEYS.NOTIFY_QUIET_HOURS_ENABLED),
    getPrefItem(STORAGE_KEYS.NOTIFY_QUIET_HOURS_START_MINUTES),
    getPrefItem(STORAGE_KEYS.NOTIFY_QUIET_HOURS_END_MINUTES),
  ]);

  const settings: QuietHoursSettings = {
    enabled: quietRaw === null ? DEFAULT_QUIET_HOURS_SETTINGS.enabled : quietRaw === '1',
    startMinutes: parseQuietMinutes(startRaw, DEFAULT_QUIET_START_MINUTES),
    endMinutes: parseQuietMinutes(endRaw, DEFAULT_QUIET_END_MINUTES),
  };

  cachedQuietHours = settings;
  return settings;
}

export async function setQuietHoursSettings(
  partial: Partial<QuietHoursSettings>,
): Promise<QuietHoursSettings> {
  const prev = cachedQuietHours ?? (await getQuietHoursSettings());
  const next: QuietHoursSettings = {
    enabled: partial.enabled ?? prev.enabled,
    startMinutes:
      partial.startMinutes !== undefined
        ? normalizeMinutesOfDay(partial.startMinutes, prev.startMinutes)
        : prev.startMinutes,
    endMinutes:
      partial.endMinutes !== undefined
        ? normalizeMinutesOfDay(partial.endMinutes, prev.endMinutes)
        : prev.endMinutes,
  };

  notifyQuietHoursListeners(next);

  await Promise.all([
    setPrefItem(STORAGE_KEYS.NOTIFY_QUIET_HOURS_ENABLED, next.enabled ? '1' : '0'),
    setPrefItem(STORAGE_KEYS.NOTIFY_QUIET_HOURS_START_MINUTES, String(next.startMinutes)),
    setPrefItem(STORAGE_KEYS.NOTIFY_QUIET_HOURS_END_MINUTES, String(next.endMinutes)),
  ]);

  return next;
}

export function useQuietHoursSettings(): {
  settings: QuietHoursSettings;
  isLoaded: boolean;
} {
  const [settings, setSettings] = useState<QuietHoursSettings>(
    () => cachedQuietHours ?? DEFAULT_QUIET_HOURS_SETTINGS,
  );
  const [isLoaded, setIsLoaded] = useState<boolean>(() => cachedQuietHours !== null);

  useEffect(() => {
    let active = true;
    const listener: QuietHoursListener = (next) => {
      setSettings(next);
      setIsLoaded(true);
    };
    quietHoursListeners.add(listener);

    void getQuietHoursSettings().then((loaded) => {
      if (!active) return;
      setSettings(loaded);
      setIsLoaded(true);
    });

    return () => {
      active = false;
      quietHoursListeners.delete(listener);
    };
  }, []);

  return { settings, isLoaded };
}

async function isCurrentlyInQuietHours(now = new Date()): Promise<boolean> {
  const settings = await getQuietHoursSettings();
  return isInQuietHours(now, settings);
}

async function hydrateCredentialsForBackground(): Promise<WebSession | null> {
  const existing = getWebSession();
  if (existing?.username) {
    return existing;
  }

  const savedWebJson = await getSecureItem(STORAGE_KEYS.WEB_SESSION);

  // 读取安全存储期间若前台已完成登录或刷新会话，直接沿用内存最新态，绝不用磁盘旧快照覆盖
  const afterRead = getWebSession();
  if (afterRead?.username) {
    return afterRead;
  }

  let webSession: WebSession | null = null;
  let csrfToken: string | undefined;
  if (savedWebJson) {
    try {
      const parsed = JSON.parse(savedWebJson) as Partial<WebSession> & { csrfToken?: string };
      if (parsed.username) {
        csrfToken = parsed.csrfToken ?? parsed.once;
        webSession = {
          username: parsed.username,
          uid: parsed.uid,
          avatar: parsed.avatar,
          cookie: parsed.cookie,
          once: parsed.once,
          rank: parsed.rank,
          coin: parsed.coin,
          stardust: parsed.stardust,
          loggedInAt: parsed.loggedInAt ?? Date.now(),
        };
      }
    } catch {
      webSession = null;
    }
  }

  if (webSession) {
    configureApiClient({
      webSession,
      ...(csrfToken ? { csrfToken } : {}),
    });
  }

  return webSession;
}

interface NotificationWatermark {
  reply: number;
  atMe: number;
  message: number;
}

function classifyNotificationTab(
  item: Pick<NotificationItem, 'id' | 'tab' | 'kind'>,
): NotificationTabCategory {
  if (item.tab) return item.tab;
  if (item.kind === 'mention' || (item.id >= 100_000_000 && item.id < 200_000_000)) return 'atMe';
  if (item.id >= 200_000_000) return 'message';
  return 'reply';
}

export function parseNotificationWatermark(raw: string | null | undefined): NotificationWatermark {
  const empty: NotificationWatermark = { reply: 0, atMe: 0, message: 0 };
  if (!raw) return empty;
  const trimmed = raw.trim();
  if (!trimmed) return empty;

  if (trimmed.startsWith('{')) {
    try {
      const parsed = JSON.parse(trimmed) as Partial<NotificationWatermark>;
      return {
        reply: Number.isFinite(parsed.reply) && (parsed.reply ?? 0) > 0 ? Number(parsed.reply) : 0,
        atMe: Number.isFinite(parsed.atMe) && (parsed.atMe ?? 0) > 0 ? Number(parsed.atMe) : 0,
        message:
          Number.isFinite(parsed.message) && (parsed.message ?? 0) > 0 ? Number(parsed.message) : 0,
      };
    } catch {
      return empty;
    }
  }

  // 兼容旧版单一数值格式的 LAST_NOTIFIED_ID
  const legacyId = Number(trimmed);
  if (Number.isFinite(legacyId) && legacyId > 0) {
    if (legacyId >= 200_000_000) return { ...empty, message: legacyId };
    if (legacyId >= 100_000_000) return { ...empty, atMe: legacyId };
    return { ...empty, reply: legacyId };
  }
  return empty;
}

export function advanceNotificationWatermark(
  prevRaw: string | null | undefined,
  items: readonly NotificationItem[],
): string {
  const next = { ...parseNotificationWatermark(prevRaw) };
  for (const item of items) {
    if (!Number.isFinite(item.id) || item.id <= 0) continue;
    const tab = classifyNotificationTab(item);
    if (item.id > next[tab]) {
      next[tab] = item.id;
    }
  }
  return JSON.stringify(next);
}

export function findNewUnreadItemsBeyondWatermark(
  items: readonly NotificationItem[],
  prevRaw: string | null | undefined,
): NotificationItem[] {
  const wm = parseNotificationWatermark(prevRaw);
  return items.filter((item) => {
    if (item.isUnread === false) return false;
    const tab = classifyNotificationTab(item);
    return item.id > wm[tab];
  });
}

export function isStructuredWatermark(raw: string | null | undefined): boolean {
  if (!raw) return false;
  const trimmed = raw.trim();
  if (!trimmed.startsWith('{')) return false;
  try {
    const parsed = JSON.parse(trimmed) as unknown;
    return Boolean(parsed && typeof parsed === 'object' && !Array.isArray(parsed));
  } catch {
    return false;
  }
}

export interface UnreadCountsBaseline extends NotificationUnreadCounts {
  totalOnly?: boolean;
  /** 上一轮因列表拉取失败发送过兜底通知、等待下一轮列表恢复时静默补齐 ID 水位线而不重复推送 */
  pendingWatermarkSync?: boolean;
}

export function parseUnreadCountsBaseline(raw: string | null | undefined): UnreadCountsBaseline {
  const empty: UnreadCountsBaseline = { reply: 0, atMe: 0, message: 0, total: 0, totalOnly: true };
  if (!raw) return empty;
  const trimmed = raw.trim();
  if (!trimmed) return empty;

  if (trimmed.startsWith('{')) {
    try {
      const parsed = JSON.parse(trimmed) as Partial<UnreadCountsBaseline>;
      const reply = Math.max(0, Number(parsed.reply ?? 0) || 0);
      const atMe = Math.max(0, Number(parsed.atMe ?? 0) || 0);
      const message = Math.max(0, Number(parsed.message ?? 0) || 0);
      const total = Math.max(Number(parsed.total ?? 0) || 0, reply + atMe + message);
      return {
        reply,
        atMe,
        message,
        total,
        totalOnly: Boolean(parsed.totalOnly),
        pendingWatermarkSync: Boolean(parsed.pendingWatermarkSync),
      };
    } catch {
      return empty;
    }
  }

  const legacyTotal = Number(trimmed);
  if (Number.isFinite(legacyTotal) && legacyTotal >= 0) {
    return { reply: 0, atMe: 0, message: 0, total: legacyTotal, totalOnly: true };
  }
  return empty;
}

export function serializeUnreadCountsBaseline(
  counts: NotificationUnreadCounts,
  options?: { totalOnly?: boolean; pendingWatermarkSync?: boolean },
): string {
  return JSON.stringify({
    reply: Math.max(0, Math.floor(counts.reply)),
    atMe: Math.max(0, Math.floor(counts.atMe)),
    message: Math.max(0, Math.floor(counts.message)),
    total: Math.max(0, Math.floor(counts.total)),
    ...(options?.totalOnly ? { totalOnly: true } : {}),
    ...(options?.pendingWatermarkSync ? { pendingWatermarkSync: true } : {}),
  });
}

export interface NotificationCheckOutcome {
  notified: boolean;
  unread: number;
  unreadChanged: boolean;
}

let inflightNotificationCheck: Promise<NotificationCheckOutcome> | null = null;
let notificationTrackingGeneration = 0;

/**
 * 检查 NodeSeek 新消息并发送本地通知：
 * - 模块级单飞互斥锁串行化前台轮询、切回前台与后台任务，防止并发读取同一旧基线导致重复弹窗；
 * - `source === 'foreground'` 时直接复用内存会话，绝不覆盖内存 `webSession` 或清空 `csrfToken`；
 * - 联合比对分项未读数（`reply / atMe / message / total`）与分栏最新未读 ID 水位线，
 *   即使某一路列表接口偶发失败且总未读数不变，也能精准捕捉分项增长或不推进失败分栏基线以便下轮重试；
 * - 仅在 `scheduleNotificationAsync` 成功后才持久化新基线，保证发送失败可自动重试。
 */
export async function checkAndNotifyNewMessagesWithDetail(
  source: 'foreground' | 'background' = 'background',
): Promise<NotificationCheckOutcome> {
  if (Platform.OS === 'web') {
    return { notified: false, unread: 0, unreadChanged: false };
  }
  if (inflightNotificationCheck) {
    return inflightNotificationCheck;
  }
  const task = runNotificationCheckInternal(source).finally(() => {
    if (inflightNotificationCheck === task) {
      inflightNotificationCheck = null;
    }
  });
  inflightNotificationCheck = task;
  return task;
}

async function runNotificationCheckInternal(
  source: 'foreground' | 'background',
): Promise<NotificationCheckOutcome> {
  const startGeneration = notificationTrackingGeneration;

  const enabled = await getBackgroundNotificationsEnabled();
  if (!enabled || notificationTrackingGeneration !== startGeneration) {
    return { notified: false, unread: 0, unreadChanged: false };
  }

  const webSession =
    source === 'foreground'
      ? getWebSession()
      : (getWebSession() ?? (await hydrateCredentialsForBackground()));
  if (!webSession) {
    return { notified: false, unread: 0, unreadChanged: false };
  }

  await ensureAndroidChannel();

  let counts: UnreadCountsBaseline;
  try {
    const detailedCounts = await web.notifications.unreadCount();
    counts = { ...detailedCounts, totalOnly: false };
  } catch {
    const balance = await web.members.balance();
    // 若两个接口均未能解析出明确数字（网络异常 / 未认证 HTML），直接中止本轮，绝不归零基线
    if (typeof balance?.unreadNotifications !== 'number') {
      return { notified: false, unread: 0, unreadChanged: false };
    }
    counts = {
      reply: 0,
      atMe: 0,
      message: 0,
      total: Math.max(0, balance.unreadNotifications),
      totalOnly: true,
    };
  }

  const unread = counts.total;
  await syncAppBadgeCount(unread);

  const [prevRaw, prevWatermarkRaw] = await Promise.all([
    getPrefItem(STORAGE_KEYS.LAST_NOTIFIED_UNREAD_COUNT),
    getPrefItem(STORAGE_KEYS.LAST_NOTIFIED_ID),
  ]);
  const hasPrevUnreadBaseline = prevRaw !== null && prevRaw.trim().length > 0;
  const hasModernWatermark = isStructuredWatermark(prevWatermarkRaw);
  const prevCounts = parseUnreadCountsBaseline(prevRaw);
  const canCompareCategories = !counts.totalOnly && !prevCounts.totalOnly;
  const replyIncreased = canCompareCategories && counts.reply > prevCounts.reply;
  const atMeIncreased = canCompareCategories && counts.atMe > prevCounts.atMe;
  const messageIncreased = canCompareCategories && counts.message > prevCounts.message;
  const countIncreased =
    hasPrevUnreadBaseline &&
    (counts.total > prevCounts.total || replyIncreased || atMeIncreased || messageIncreased);
  const unreadChanged =
    !hasPrevUnreadBaseline ||
    counts.total !== prevCounts.total ||
    (canCompareCategories &&
      (counts.reply !== prevCounts.reply ||
        counts.atMe !== prevCounts.atMe ||
        counts.message !== prevCounts.message));

  if (unread <= 0) {
    if (unreadChanged || prevCounts.pendingWatermarkSync) {
      await setPrefItem(
        STORAGE_KEYS.LAST_NOTIFIED_UNREAD_COUNT,
        serializeUnreadCountsBaseline({ reply: 0, atMe: 0, message: 0, total: 0 }),
      );
    }
    return { notified: false, unread: 0, unreadChanged };
  }

  let latestItems: NotificationItem[] = [];
  let freshUnreadItems: NotificationItem[] = [];
  let listFetchSucceeded = false;

  try {
    const latestPage = await web.notifications.list(1);
    latestItems = latestPage.items;
    listFetchSucceeded = true;
    freshUnreadItems = findNewUnreadItemsBeyondWatermark(latestItems, prevWatermarkRaw);
  } catch {
    // 明细获取失败（含任一子接口失败）时回退为分项/总未读数量增长判断
  }

  // 场景 A：首次安装或从旧版单数字 LAST_NOTIFIED_ID 升级迁移，且未读数并未比旧基线增加 ——
  // 仅静默初始化三栏分栏水位线与分项计数，绝不把账号里原有的历史旧未读当成新消息推一遍
  if (!hasModernWatermark && !countIncreased) {
    const writes: Promise<unknown>[] = [
      setPrefItem(
        STORAGE_KEYS.LAST_NOTIFIED_UNREAD_COUNT,
        serializeUnreadCountsBaseline(counts, {
          totalOnly: counts.totalOnly,
          pendingWatermarkSync: !listFetchSucceeded,
        }),
      ),
    ];
    if (listFetchSucceeded && latestItems.length > 0) {
      writes.push(
        setPrefItem(
          STORAGE_KEYS.LAST_NOTIFIED_ID,
          advanceNotificationWatermark(prevWatermarkRaw, latestItems),
        ),
      );
    }
    await Promise.all(writes);
    return { notified: false, unread, unreadChanged: false };
  }

  // 场景 B：上一轮列表失败已发过兜底通知（pendingWatermarkSync=true），本轮列表恢复且未读数未再继续增长 ——
  // 仅静默补齐 ID 水位线并清除标记，防止同一条消息重复推送第二次
  if (prevCounts.pendingWatermarkSync && listFetchSucceeded && !countIncreased) {
    const writes: Promise<unknown>[] = [
      setPrefItem(
        STORAGE_KEYS.LAST_NOTIFIED_UNREAD_COUNT,
        serializeUnreadCountsBaseline(counts, { totalOnly: counts.totalOnly }),
      ),
    ];
    if (latestItems.length > 0) {
      writes.push(
        setPrefItem(
          STORAGE_KEYS.LAST_NOTIFIED_ID,
          advanceNotificationWatermark(prevWatermarkRaw, latestItems),
        ),
      );
    }
    await Promise.all(writes);
    return { notified: false, unread, unreadChanged };
  }

  const shouldNotify = countIncreased || (hasModernWatermark && freshUnreadItems.length > 0);
  if (!shouldNotify) {
    // 仅在列表完整拉取成功时才下调/同步未读基线，若列表失败则保留旧基线给下一轮重试
    if (listFetchSucceeded && unreadChanged) {
      await setPrefItem(
        STORAGE_KEYS.LAST_NOTIFIED_UNREAD_COUNT,
        serializeUnreadCountsBaseline(counts, { totalOnly: counts.totalOnly }),
      );
    }
    return { notified: false, unread, unreadChanged };
  }

  if (await isCurrentlyInQuietHours()) {
    return { notified: false, unread, unreadChanged };
  }
  if (notificationTrackingGeneration !== startGeneration) {
    return { notified: false, unread: 0, unreadChanged: false };
  }

  let notifTitle = replyIncreased
    ? 'NodeSeek 新回复提醒'
    : atMeIncreased
      ? 'NodeSeek 新 @ 提及'
      : messageIncreased
        ? 'NodeSeek 新私信'
        : 'NodeSeek 新消息';
  let notifBody = `你有 ${unread} 条未读提醒`;
  let notifRoute = '/notifications';

  // 若单路失败导致 freshUnreadItems 为空，仅在与增长分类匹配时才采用 latestItems 里的条目，防止拿旧私信冒充新回复
  const preferredTab: NotificationTabCategory | null = replyIncreased
    ? 'reply'
    : atMeIncreased
      ? 'atMe'
      : messageIncreased
        ? 'message'
        : null;
  const latestUnread = preferredTab
    ? (freshUnreadItems.find((item) => classifyNotificationTab(item) === preferredTab) ??
      latestItems.find(
        (item) => classifyNotificationTab(item) === preferredTab && item.isUnread !== false,
      ))
    : (freshUnreadItems[0] ??
      latestItems.find((item) => item.isUnread !== false) ??
      latestItems[0]);

  if (latestUnread) {
    const actor = latestUnread.actorUsername ? `@${latestUnread.actorUsername}` : '站友';
    if (latestUnread.kind === 'mention' || latestUnread.tab === 'atMe') {
      notifTitle = `${actor} 在帖子中 @ 了你`;
    } else if (latestUnread.tab === 'message') {
      notifTitle = `${actor} 发来一条新私信`;
    } else {
      notifTitle = `${actor} 回复了你`;
    }
    const snippet = (latestUnread.payload || latestUnread.topicTitle || latestUnread.summary || '')
      .replace(/\s+/g, ' ')
      .trim();
    if (snippet) {
      notifBody =
        unread > 1 ? `${snippet.slice(0, 72)}（另有 ${unread - 1} 条未读）` : snippet.slice(0, 88);
    }
    if (latestUnread.topicId && latestUnread.topicId > 0) {
      notifRoute = latestUnread.floor
        ? `/topic/${latestUnread.topicId}?floor=${latestUnread.floor}`
        : `/topic/${latestUnread.topicId}`;
    } else if (latestUnread.tab === 'message' && latestUnread.actorUid) {
      const encodedName = encodeURIComponent(latestUnread.actorUsername || '');
      notifRoute = `/message/${latestUnread.actorUid}?name=${encodedName}&username=${encodedName}`;
    }
  }

  await Notifications.scheduleNotificationAsync({
    content: {
      title: notifTitle,
      body: notifBody,
      sound: true,
      badge: unread,
      data: { route: notifRoute },
    },
    trigger: null,
  });

  if (notificationTrackingGeneration !== startGeneration) {
    return { notified: false, unread: 0, unreadChanged: false };
  }

  // 仅在系统通知调度成功后才推进基线；函数本身已通过模块级单飞锁互斥，直接基于本轮 prevWatermarkRaw 原子推进水位线
  const writes: Promise<unknown>[] = [
    setPrefItem(
      STORAGE_KEYS.LAST_NOTIFIED_UNREAD_COUNT,
      serializeUnreadCountsBaseline(counts, {
        totalOnly: counts.totalOnly,
        pendingWatermarkSync: !listFetchSucceeded,
      }),
    ),
  ];
  if (listFetchSucceeded && latestItems.length > 0) {
    writes.push(
      setPrefItem(
        STORAGE_KEYS.LAST_NOTIFIED_ID,
        advanceNotificationWatermark(prevWatermarkRaw, latestItems),
      ),
    );
  }
  await Promise.all(writes);

  return { notified: true, unread, unreadChanged: true };
}

export async function checkAndNotifyNewMessages(
  source: 'foreground' | 'background' = 'background',
): Promise<boolean> {
  const res = await checkAndNotifyNewMessagesWithDetail(source);
  return res.notified;
}

if (Platform.OS !== 'web' && !TaskManager.isTaskDefined(NOTIFICATION_BG_TASK)) {
  TaskManager.defineTask(NOTIFICATION_BG_TASK, async () => {
    let result = BackgroundTask.BackgroundTaskResult.Success;
    try {
      await checkAndNotifyNewMessages();
    } catch (err) {
      logger.warn('[BackgroundNotifications] task failed:', err);
      result = BackgroundTask.BackgroundTaskResult.Failed;
    }
    // 关键词检查放在私信/提醒检查之后；两者互不影响，各自只在自己的开关打开时执行
    try {
      await checkKeywordAlerts('background');
    } catch (err) {
      logger.warn('[BackgroundNotifications] keyword check failed:', err);
    }
    return result;
  });
}

/**
 * 关键词检查：后台任务和回到前台共用（前台由 useKeywordAlertForegroundCheck 调用）。
 * 开关没开、间隔不足 5 分钟、请求失败都会静默返回 false。
 */
export function checkKeywordAlerts(
  source: 'foreground' | 'background',
  accountKey?: string,
): Promise<boolean> {
  return runKeywordAlertCheck({
    source,
    accountKey,
    // 前台沿用当前的 API 配置；后台任务从安全存储读取登录信息
    hydrate: source === 'background' ? hydrateCredentialsForBackground : undefined,
    ensureChannel: ensureAndroidChannel,
    isQuietHours: () => isCurrentlyInQuietHours(),
  });
}

async function isKeywordAlertsEnabled(): Promise<boolean> {
  return (await readKeywordAlertSettings()).enabled;
}

/**
 * 同一个后台任务服务「后台通知」和「关键词提醒」：任意一个打开就注册，两个都关才注销。
 * 返回系统当前是否允许后台任务。
 */
async function syncBackgroundTaskRegistration(): Promise<boolean> {
  if (Platform.OS === 'web') return false;
  try {
    const wanted = (await getBackgroundNotificationsEnabled()) || (await isKeywordAlertsEnabled());
    const isRegistered = await TaskManager.isTaskRegisteredAsync(NOTIFICATION_BG_TASK);
    if (!wanted) {
      if (isRegistered) await BackgroundTask.unregisterTaskAsync(NOTIFICATION_BG_TASK);
      return false;
    }
    const bgStatus = await BackgroundTask.getStatusAsync();
    const available = bgStatus === BackgroundTask.BackgroundTaskStatus.Available;
    if (available && !isRegistered) {
      await BackgroundTask.registerTaskAsync(NOTIFICATION_BG_TASK, {
        minimumInterval: 15,
      });
    }
    return available;
  } catch (err) {
    logger.warn('[BackgroundNotifications] sync registration failed:', err);
    return false;
  }
}

async function ensureNotificationPermission(): Promise<boolean> {
  const currentPerm = await Notifications.getPermissionsAsync();
  let status = currentPerm.status;
  if (status !== 'granted') {
    const requested = await Notifications.requestPermissionsAsync();
    status = requested.status;
  }
  return status === 'granted';
}

/**
 * 打开「关键词提醒」：先确保通知权限（被拒绝则保持关闭），再记录基线并注册后台任务。
 */
export async function enableKeywordAlerts(): Promise<{
  granted: boolean;
  backgroundAvailable: boolean;
}> {
  if (Platform.OS === 'web') {
    return { granted: false, backgroundAvailable: false };
  }
  if (!(await ensureNotificationPermission())) {
    await saveKeywordAlertEnabled(false);
    return { granted: false, backgroundAvailable: false };
  }

  await ensureAndroidChannel();
  // 重新打开时从头记录基线，避免把关着期间的帖子一次全推出来
  await resetKeywordAlertBaseline();
  await saveKeywordAlertEnabled(true);
  try {
    await checkKeywordAlerts('foreground');
  } catch {
    // Best-effort baseline seeding
  }
  const backgroundAvailable = await syncBackgroundTaskRegistration();
  return { granted: true, backgroundAvailable };
}

export async function disableKeywordAlerts(): Promise<void> {
  await saveKeywordAlertEnabled(false);
  await syncBackgroundTaskRegistration();
}

export async function enableBackgroundNotifications(): Promise<{
  granted: boolean;
  backgroundAvailable: boolean;
}> {
  if (Platform.OS === 'web') {
    return { granted: false, backgroundAvailable: false };
  }

  if (!(await ensureNotificationPermission())) {
    await setPrefItem(STORAGE_KEYS.BG_NOTIFICATIONS_ENABLED, '0');
    return { granted: false, backgroundAvailable: false };
  }

  await ensureAndroidChannel();
  await setPrefItem(STORAGE_KEYS.BG_NOTIFICATIONS_ENABLED, '1');

  // 初始化基线，避免首次开启把历史消息全部弹出来（前台直接复用内存会话，不清空 csrfToken）
  try {
    const webSession = getWebSession() ?? (await hydrateCredentialsForBackground());
    if (webSession) {
      const [detailedCounts, latestPage] = await Promise.all([
        web.notifications.unreadCount().catch(() => null),
        web.notifications.list(1).catch(() => null),
      ]);
      if (detailedCounts) {
        await setPrefItem(
          STORAGE_KEYS.LAST_NOTIFIED_UNREAD_COUNT,
          serializeUnreadCountsBaseline(detailedCounts),
        );
        await syncAppBadgeCount(detailedCounts.total);
      } else {
        const balance = await web.members.balance();
        const unread = balance?.unreadNotifications ?? 0;
        await setPrefItem(STORAGE_KEYS.LAST_NOTIFIED_UNREAD_COUNT, String(unread));
        await syncAppBadgeCount(unread);
      }
      if (latestPage && latestPage.items.length > 0) {
        const prevWm = await getPrefItem(STORAGE_KEYS.LAST_NOTIFIED_ID);
        await setPrefItem(
          STORAGE_KEYS.LAST_NOTIFIED_ID,
          advanceNotificationWatermark(prevWm, latestPage.items),
        );
      }
    }
  } catch {
    // Best-effort baseline seeding
  }

  const backgroundAvailable = await syncBackgroundTaskRegistration();

  return { granted: true, backgroundAvailable };
}

export async function disableBackgroundNotifications(): Promise<void> {
  await setPrefItem(STORAGE_KEYS.BG_NOTIFICATIONS_ENABLED, '0');
  if (Platform.OS === 'web') return;

  // 关键词提醒还开着时任务要保留，两个都关才注销
  await syncBackgroundTaskRegistration();

  await syncAppBadgeCount(0);
}

export async function clearNotificationTrackingState(): Promise<void> {
  notificationTrackingGeneration += 1;
  await Promise.all([
    deletePrefItem(STORAGE_KEYS.LAST_NOTIFIED_ID),
    deletePrefItem(STORAGE_KEYS.LAST_NOTIFIED_UNREAD_COUNT),
  ]);
  await syncAppBadgeCount(0);
}

export async function sendTestLocalNotification(): Promise<void> {
  if (Platform.OS === 'web') return;
  await ensureAndroidChannel();
  await Notifications.scheduleNotificationAsync({
    content: {
      title: 'NodeDock 消息通知已开启',
      body: '当后台检测到 NodeSeek 新消息时，将会通过系统通知提醒你。',
      sound: true,
      data: { route: '/notifications' },
    },
    trigger: null,
  });
}

/**
 * 前台与切回前台时的消息提醒、后台任务补注册及应用内红点联动同步：
 * - App 冷启动时自动同步注册 iOS 后台任务（修复重启/升级后后台任务丢失问题）；
 * - 切回前台及前台每 90s 自动刷新应用内底部「消息」Tab 红点与通知列表缓存；
 * - 若用户在设置中开启了「后台消息提醒」，检测到新消息时同步发送系统通知横幅。
 */
export function useForegroundNotificationSync(): void {
  const runningRef = useRef(false);
  const queryClient = useQueryClient();

  useEffect(() => {
    if (Platform.OS === 'web') return;

    void syncBackgroundTaskRegistration();

    const refreshInAppNotificationQueries = (forceList: boolean) => {
      if (!getWebSession()) return;
      void queryClient.invalidateQueries({ queryKey: queryKeys.balance() });
      if (
        forceList ||
        queryClient.getQueryState(queryKeys.notificationUnreadCounts()) !== undefined
      ) {
        void queryClient.invalidateQueries({ queryKey: queryKeys.notificationUnreadCounts() });
      }
      if (forceList || queryClient.getQueryState(queryKeys.notifications()) !== undefined) {
        void queryClient.invalidateQueries({ queryKey: queryKeys.notifications() });
      }
    };

    const run = async (isResume: boolean) => {
      if (runningRef.current) return;
      if (AppState.currentState !== 'active') return;
      if (!getWebSession()) return;
      runningRef.current = true;
      try {
        const bgEnabled = await getBackgroundNotificationsEnabled();
        if (bgEnabled) {
          const outcome = await checkAndNotifyNewMessagesWithDetail('foreground');
          if (outcome.notified || outcome.unreadChanged || isResume) {
            refreshInAppNotificationQueries(outcome.notified || outcome.unreadChanged);
          }
        } else if (isResume) {
          // 后台消息通知关闭时，仅在从后台切回 App 那一刻刷新一次应用内红点，不跑 90s 高频轮询
          refreshInAppNotificationQueries(false);
        }
      } catch {
        // 静默忽略网络抖动
      } finally {
        runningRef.current = false;
      }
    };

    const initTimer = setTimeout(() => {
      void run(false);
    }, 3500);

    const pollTimer = setInterval(() => {
      void run(false);
    }, 90 * 1000);

    const sub = AppState.addEventListener('change', (next: AppStateStatus) => {
      if (next === 'active') {
        void syncBackgroundTaskRegistration();
        void run(true);
      }
    });

    return () => {
      clearTimeout(initTimer);
      clearInterval(pollTimer);
      sub.remove();
    };
  }, [queryClient]);
}

/**
 * 监听系统通知点击事件，跳转到对应主题或消息页
 */
export function useNotificationResponseHandler(): void {
  const handledIdsRef = useRef(new Set<string>());
  const pendingTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const navigationRef = useNavigationContainerRef();
  const queryClient = useQueryClient();

  useEffect(() => {
    if (Platform.OS === 'web') return;

    const clearPendingTimer = () => {
      if (pendingTimerRef.current !== null) {
        clearTimeout(pendingTimerRef.current);
        pendingTimerRef.current = null;
      }
    };

    const invalidateNotificationTopic = (route?: string) => {
      if (!route) return;
      const match = route.match(/^\/topic\/(\d+)/);
      if (!match) return;
      const id = Number(match[1]);
      if (!Number.isSafeInteger(id) || id <= 0) return;
      invalidatePostPageCache(id);
      queryClient.removeQueries({ queryKey: queryKeys.topic(id) });
      queryClient.removeQueries({ queryKey: queryKeys.topicRepliesAll(id) });
    };

    const handleResponse = (response: Notifications.NotificationResponse | null) => {
      if (!response) return;
      const identifier = response.notification.request.identifier;
      if (identifier) {
        if (handledIdsRef.current.has(identifier)) return;
        handledIdsRef.current.add(identifier);
      }

      const data = response.notification.request.content.data as
        { route?: string; homeTab?: string } | undefined;
      if (typeof data?.route === 'string' && data.route.startsWith('/')) {
        clearPendingTimer();
        invalidateNotificationTopic(data.route);
      }

      let rootState;
      try {
        rootState = navigationRef.isReady() ? navigationRef.getRootState() : undefined;
      } catch {
        rootState = undefined;
      }

      dispatchNotificationNavigation(data, {
        rootState,
        dismissDelayMs: Platform.OS === 'ios' ? 400 : 140,
        navigator: {
          dismissAll: () => router.dismissAll(),
          navigate: (route) => router.navigate(route),
          push: (route) => router.push(route as `/topic/${string}`),
        },
        schedule: (fn, delayMs) => {
          clearPendingTimer();
          pendingTimerRef.current = setTimeout(() => {
            pendingTimerRef.current = null;
            fn();
          }, delayMs);
        },
      });
    };

    const subscription = Notifications.addNotificationResponseReceivedListener(handleResponse);

    const lastResponse = Notifications.getLastNotificationResponse();
    if (lastResponse) {
      handleResponse(lastResponse);
      Notifications.clearLastNotificationResponse();
    }

    return () => {
      clearPendingTimer();
      subscription.remove();
    };
  }, [navigationRef, queryClient]);
}
