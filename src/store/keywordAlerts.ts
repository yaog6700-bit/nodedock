import { useSyncExternalStore } from 'react';

import { getPrefItem, setPrefItem, STORAGE_KEYS } from '@/store/storage';
import {
  sanitizeKeywords,
  sanitizeNodeScope,
  validateKeyword,
  normalizeKeyword,
} from '@/utils/keywordAlerts';

/**
 * 关键词提醒的设置（设备级，不分账号）：
 * - enabled：总开关（只是存储的开关值；权限和后台任务注册由 backgroundNotifications 负责）
 * - keywords：关键词列表
 * - nodeScope：版块范围（版块英文名，空表示全部版块）
 * - highlight：是否在列表里高亮命中关键词的标题（默认开启）
 */
export interface KeywordAlertSettings {
  enabled: boolean;
  keywords: string[];
  nodeScope: string[];
  highlight: boolean;
}

const DEFAULT_SETTINGS: KeywordAlertSettings = {
  enabled: false,
  keywords: [],
  nodeScope: [],
  highlight: true,
};

const EMPTY_KEYWORDS: readonly string[] = [];

let snapshot: KeywordAlertSettings = DEFAULT_SETTINGS;
/** 给列表高亮用：保持引用稳定，只在设置变化时更新。 */
let highlightKeywords: readonly string[] = EMPTY_KEYWORDS;
let loaded = false;
let loadPromise: Promise<KeywordAlertSettings> | null = null;
let mutationQueue: Promise<unknown> = Promise.resolve();
const listeners = new Set<() => void>();

function emit() {
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  if (!loaded && !loadPromise) {
    void loadKeywordAlertSettings();
  }
  return () => {
    listeners.delete(listener);
  };
}

function parseList(raw: string | null): unknown {
  if (!raw) return [];
  try {
    return JSON.parse(raw);
  } catch {
    return [];
  }
}

/** 直接从存储读取（后台任务用，不碰界面状态）。 */
export async function readKeywordAlertSettings(): Promise<KeywordAlertSettings> {
  const [enabled, keywords, nodes, highlight] = await Promise.all([
    getPrefItem(STORAGE_KEYS.KEYWORD_ALERT_ENABLED),
    getPrefItem(STORAGE_KEYS.KEYWORD_ALERT_KEYWORDS),
    getPrefItem(STORAGE_KEYS.KEYWORD_ALERT_NODES),
    getPrefItem(STORAGE_KEYS.KEYWORD_ALERT_HIGHLIGHT),
  ]);
  return {
    enabled: enabled === '1',
    keywords: sanitizeKeywords(parseList(keywords)),
    nodeScope: sanitizeNodeScope(parseList(nodes)),
    highlight: highlight !== '0',
  };
}

function apply(next: KeywordAlertSettings) {
  snapshot = next;
  highlightKeywords = next.highlight && next.keywords.length > 0 ? next.keywords : EMPTY_KEYWORDS;
  emit();
}

export function loadKeywordAlertSettings(): Promise<KeywordAlertSettings> {
  if (loaded) return Promise.resolve(snapshot);
  if (loadPromise) return loadPromise;
  loadPromise = readKeywordAlertSettings()
    .then((settings) => {
      loaded = true;
      apply(settings);
      return settings;
    })
    .catch((err) => {
      loadPromise = null;
      throw err;
    });
  return loadPromise;
}

export function getKeywordAlertSettings(): KeywordAlertSettings {
  return snapshot;
}

export function useKeywordAlertSettings(): KeywordAlertSettings {
  return useSyncExternalStore(subscribe, getKeywordAlertSettings, getKeywordAlertSettings);
}

/** 列表高亮用的关键词；高亮关闭或没有关键词时是同一个空数组。 */
export function useHighlightKeywords(): readonly string[] {
  return useSyncExternalStore(
    subscribe,
    () => highlightKeywords,
    () => highlightKeywords,
  );
}

function enqueueKeywordMutation<T>(fn: () => Promise<T>): Promise<T> {
  const next = mutationQueue.then(fn, fn);
  mutationQueue = next.then(
    () => undefined,
    () => undefined,
  );
  return next;
}

/** 只保存总开关的值；请求权限、注册后台任务见 backgroundNotifications.enableKeywordAlerts。 */
export async function saveKeywordAlertEnabled(enabled: boolean): Promise<void> {
  await enqueueKeywordMutation(async () => {
    await loadKeywordAlertSettings();
    apply({ ...snapshot, enabled });
    await setPrefItem(STORAGE_KEYS.KEYWORD_ALERT_ENABLED, enabled ? '1' : '0');
  });
}

/** 添加关键词；返回错误信息，成功返回 null。 */
export async function addKeywordAlertKeyword(raw: string): Promise<string | null> {
  return enqueueKeywordMutation(async () => {
    await loadKeywordAlertSettings();
    const error = validateKeyword(raw, snapshot.keywords);
    if (error) return error;
    const keywords = [...snapshot.keywords, normalizeKeyword(raw)];
    apply({ ...snapshot, keywords });
    await setPrefItem(STORAGE_KEYS.KEYWORD_ALERT_KEYWORDS, JSON.stringify(keywords));
    return null;
  });
}

export async function removeKeywordAlertKeyword(keyword: string): Promise<void> {
  await enqueueKeywordMutation(async () => {
    await loadKeywordAlertSettings();
    const keywords = snapshot.keywords.filter((item) => item !== keyword);
    apply({ ...snapshot, keywords });
    await setPrefItem(STORAGE_KEYS.KEYWORD_ALERT_KEYWORDS, JSON.stringify(keywords));
  });
}

export async function saveKeywordAlertNodeScope(nodes: readonly string[]): Promise<void> {
  await enqueueKeywordMutation(async () => {
    await loadKeywordAlertSettings();
    const nodeScope = sanitizeNodeScope([...nodes]);
    apply({ ...snapshot, nodeScope });
    await setPrefItem(STORAGE_KEYS.KEYWORD_ALERT_NODES, JSON.stringify(nodeScope));
  });
}

export async function saveKeywordHighlight(highlight: boolean): Promise<void> {
  await enqueueKeywordMutation(async () => {
    await loadKeywordAlertSettings();
    apply({ ...snapshot, highlight });
    await setPrefItem(STORAGE_KEYS.KEYWORD_ALERT_HIGHLIGHT, highlight ? '1' : '0');
  });
}
