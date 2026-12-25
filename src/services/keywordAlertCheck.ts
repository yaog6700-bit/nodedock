import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';

import { getWebSession } from '@/api/client';
import type { TopicSummary, WebSession } from '@/api/types';
import { web } from '@/api/web';
import { withoutSilentVerify } from '@/services/cloudflareSilentVerify';
import { loadModerationSnapshot } from '@/store/moderationSnapshot';
import { readKeywordAlertSettings } from '@/store/keywordAlerts';
import {
  deletePrefItem,
  getPrefItem,
  getScopedPrefItem,
  setPrefItem,
  STORAGE_KEYS,
} from '@/store/storage';
import {
  buildKeywordNotification,
  KEYWORD_GAP_FILL_MAX_EXTRA_PAGES,
  KEYWORD_GAP_FILL_SPACING_MS,
  mergeNotifiedIds,
  needsKeywordGapFill,
  sanitizeIdList,
  selectKeywordMatches,
  shouldRunKeywordCheck,
  type ExclusionRules,
} from '@/utils/keywordAlerts';
import { logger } from '@/utils/logger';
import { compileTitleFilters, sanitizeTitleFilterRules } from '@/utils/titleFilter';

export interface KeywordAlertCheckOptions {
  /** 后台任务里会重新读取登录信息；前台沿用当前的 API 配置，不重复配置。 */
  source: 'foreground' | 'background';
  /** 前台传入当前账号 key，用来读取该账号的标题屏蔽规则。 */
  accountKey?: string;
  /** 后台任务：读取登录信息并配置 API 客户端。 */
  hydrate?: () => Promise<WebSession | null>;
  ensureChannel?: () => Promise<void>;
  isQuietHours?: () => Promise<boolean>;
}

let running: Promise<boolean> | null = null;

function accountKeyOf(session: WebSession | null): string {
  return session?.username ? `user:${session.username.toLowerCase()}` : 'guest';
}

async function readNumber(key: string): Promise<number | null> {
  const raw = await getPrefItem(key);
  if (raw === null) return null;
  const value = Number(raw);
  return Number.isFinite(value) ? value : null;
}

async function readIdList(key: string): Promise<number[]> {
  const raw = await getPrefItem(key);
  if (!raw) return [];
  try {
    return sanitizeIdList(JSON.parse(raw));
  } catch {
    return [];
  }
}

async function loadExclusionRules(accountKey: string): Promise<ExclusionRules> {
  const moderation = await loadModerationSnapshot();
  let rules: ReturnType<typeof sanitizeTitleFilterRules> = [];
  try {
    const raw = await getScopedPrefItem(STORAGE_KEYS.TITLE_FILTER_RULES, accountKey);
    rules = raw ? sanitizeTitleFilterRules(JSON.parse(raw)) : [];
  } catch {
    rules = [];
  }
  const compiled = compileTitleFilters(rules);
  return {
    blockedUsers: moderation.blockedUsers,
    hiddenTopicIds: moderation.hiddenTopicIds,
    isTitleBlocked: (title) => compiled.test(title),
  };
}

/** 清掉「已检查到的最大主题 ID」等记录，下一次检查重新记录基线（重新打开开关时用）。 */
export async function resetKeywordAlertBaseline(): Promise<void> {
  await Promise.all([
    deletePrefItem(STORAGE_KEYS.KEYWORD_ALERT_LAST_TOPIC_ID),
    deletePrefItem(STORAGE_KEYS.KEYWORD_ALERT_LAST_CHECK_AT),
    deletePrefItem(STORAGE_KEYS.KEYWORD_ALERT_NOTIFIED_IDS),
  ]);
}

async function runCheck(options: KeywordAlertCheckOptions, force: boolean): Promise<boolean> {
  const settings = await readKeywordAlertSettings();
  if (!settings.enabled || settings.keywords.length === 0) return false;

  const now = Date.now();
  if (!force) {
    const lastCheckAt = await readNumber(STORAGE_KEYS.KEYWORD_ALERT_LAST_CHECK_AT);
    if (!shouldRunKeywordCheck(now, lastCheckAt)) return false;
  }
  // 先记下检查时间：请求失败也要等下一个间隔再试，避免被限流后反复请求
  await setPrefItem(STORAGE_KEYS.KEYWORD_ALERT_LAST_CHECK_AT, String(now));

  let accountKey = options.accountKey ?? 'guest';
  if (options.source === 'background') {
    const existingSession = getWebSession();
    if (existingSession?.username) {
      accountKey = accountKeyOf(existingSession);
    } else if (options.hydrate) {
      accountKey = accountKeyOf(await options.hydrate());
    }
  }

  const lastMaxIdRaw = await getPrefItem(STORAGE_KEYS.KEYWORD_ALERT_LAST_TOPIC_ID);
  const lastMaxIdNumber = lastMaxIdRaw ? Number(lastMaxIdRaw) : NaN;
  const lastMaxId =
    Number.isSafeInteger(lastMaxIdNumber) && lastMaxIdNumber > 0 ? lastMaxIdNumber : null;

  // 先请求「新帖子」第一页（按发帖时间排序）；失败、遇到验证或限流都静默跳过，
  // 也不触发静默 Cloudflare 验证
  let topics: TopicSummary[];
  let fromRss = false;
  try {
    const result = await withoutSilentVerify(() => web.topics.list(null, 1, 'postTime'));
    if (result.source === 'rss') {
      // RSS 兜底的列表没有版块信息：只有「全部版块」时才能用它做关键词检查
      if (settings.nodeScope.length > 0) return false;
      fromRss = true;
    }
    topics = result.items;
  } catch (err) {
    logger.info('[KeywordAlert] fetch skipped:', err);
    return false;
  }

  // 和上次检查之间有空档（新帖超过一页，例如免打扰时段较长）时，最多再补拉两页；
  // RSS 不能翻页，不补。补拉失败就用已拿到的部分，不影响本次检查。
  for (
    let page = 2;
    !fromRss &&
    page <= 1 + KEYWORD_GAP_FILL_MAX_EXTRA_PAGES &&
    needsKeywordGapFill(topics, lastMaxId);
    page += 1
  ) {
    await new Promise((resolve) => setTimeout(resolve, KEYWORD_GAP_FILL_SPACING_MS));
    try {
      const more = await withoutSilentVerify(() => web.topics.list(null, page, 'postTime'));
      if (more.source === 'rss' || more.items.length === 0) break;
      topics = [...topics, ...more.items];
    } catch (err) {
      logger.info('[KeywordAlert] gap fill stopped:', err);
      break;
    }
  }

  const notifiedIds = await readIdList(STORAGE_KEYS.KEYWORD_ALERT_NOTIFIED_IDS);

  const result = selectKeywordMatches({
    topics,
    keywords: settings.keywords,
    nodeScope: settings.nodeScope,
    lastMaxId,
    notifiedIds,
    rules: await loadExclusionRules(accountKey),
  });

  if (result.isBaseline) {
    if (result.newMaxId > 0) {
      await setPrefItem(STORAGE_KEYS.KEYWORD_ALERT_LAST_TOPIC_ID, String(result.newMaxId));
    }
    return false;
  }

  // 免打扰时段不发通知，也先不推进记录，等时段结束后的下一次检查再通知
  if (result.matches.length > 0 && (await options.isQuietHours?.())) return false;

  if (result.newMaxId > (lastMaxId ?? 0)) {
    await setPrefItem(STORAGE_KEYS.KEYWORD_ALERT_LAST_TOPIC_ID, String(result.newMaxId));
  }
  const content = buildKeywordNotification(result.matches);
  if (!content) return false;

  // 先记录再发通知：即使发送中途被系统终止，也不会重复通知
  await setPrefItem(
    STORAGE_KEYS.KEYWORD_ALERT_NOTIFIED_IDS,
    JSON.stringify(
      mergeNotifiedIds(
        notifiedIds,
        result.matches.map((m) => m.topic.id),
      ),
    ),
  );
  await options.ensureChannel?.();
  await Notifications.scheduleNotificationAsync({
    content: {
      title: content.title,
      body: content.body,
      sound: true,
      data: { route: content.route },
    },
    trigger: null,
  });
  return true;
}

/**
 * 关键词检查（后台任务与回到前台共用）：
 * 请求「新帖子」第一页 → 与上次记住的最大主题 ID 比较 → 命中关键词的新帖推送本地通知。
 * 任何失败都静默返回 false。同一时间只会跑一次。
 */
export function runKeywordAlertCheck(
  options: KeywordAlertCheckOptions,
  force = false,
): Promise<boolean> {
  if (Platform.OS === 'web') return Promise.resolve(false);
  if (running) return running;
  running = runCheck(options, force)
    .catch((err) => {
      logger.info('[KeywordAlert] check failed:', err);
      return false;
    })
    .finally(() => {
      running = null;
    });
  return running;
}
