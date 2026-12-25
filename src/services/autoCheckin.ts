import { useQueryClient } from '@tanstack/react-query';
import * as Linking from 'expo-linking';
import * as Network from 'expo-network';
import { router } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, type AppStateStatus } from 'react-native';

import {
  members,
  useMyBalance,
  queryKeys,
  NodeSeekApiError,
  type BalanceInfo,
  type DailyCheckinResult,
  type DailyCheckinStatus,
  type Member,
} from '@/api';
import { useAuth } from '@/store/AuthProvider';
import {
  getPrefItem,
  getScopedPrefItem,
  setPrefItem,
  setScopedPrefItem,
  STORAGE_KEYS,
} from '@/store/storage';
import { useAppTheme } from '@/theme/ThemeProvider';
import { logger } from '@/utils/logger';
import { toastError, toastInfo, toastSuccess } from '@/utils/toast';
import { syncDailyCheckinWidget } from '@/widgets/syncDailyCheckinWidget';

const RETRY_COOLDOWN_MS = 60 * 1000;
/**
 * 北京时间（UTC+8）00:00 后的缓冲分钟数。
 * 防止设备时钟略快于 NodeSeek 服务器时，在 00:00 刚过拿到上一天的「已签到」结果并误判为新一天已完成。
 */
const CST_ROLLOVER_GRACE_MINUTES = 2;

type EnabledListener = (enabled: boolean) => void;
type RandomModeListener = (randomMode: boolean) => void;

interface InFlightCheckin {
  accountKey: string;
  promise: Promise<DailyCheckinResult>;
  notified: boolean;
}

const enabledListeners = new Set<EnabledListener>();
const randomModeListeners = new Set<RandomModeListener>();
let cachedEnabled: boolean | null = null;
let cachedRandomMode: boolean | null = null;
let inFlightCheckin: InFlightCheckin | null = null;
let inFlightStatusSync: Promise<void> | null = null;
let hasHandledInitialUrl = false;

/** 记录每个账号已完成签到确认的北京时间日期（YYYY-MM-DD） */
const completedUtcDayByAccount = new Map<string, string>();
/** 记录每个账号上次失败或边界待复查时间，避免短时间内重复重试 */
const lastCooldownAtByAccount = new Map<string, number>();

/**
 * NodeSeek 每日签到按北京时间（UTC+8 00:00）刷新。
 */
function getUtcDateKey(now = new Date()): string {
  const cst = new Date(now.getTime() + 8 * 3600 * 1000);
  const year = cst.getUTCFullYear();
  const month = String(cst.getUTCMonth() + 1).padStart(2, '0');
  const day = String(cst.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function isInUtcRolloverGraceWindow(now = new Date()): boolean {
  const cst = new Date(now.getTime() + 8 * 3600 * 1000);
  return cst.getUTCHours() === 0 && cst.getUTCMinutes() < CST_ROLLOVER_GRACE_MINUTES;
}

function isNetworkOnline(state: Network.NetworkState): boolean {
  return Boolean(state.isConnected) && state.isInternetReachable !== false;
}

function notifyEnabledListeners(enabled: boolean): void {
  cachedEnabled = enabled;
  for (const listener of enabledListeners) {
    listener(enabled);
  }
}

/** 判断深链 URL 是否为小组件触发的「立即签到」动作（如 nodedock://?checkin=1） */
export function isWidgetCheckinUrl(url: string | null | undefined): boolean {
  if (!url) return false;
  try {
    const parsed = Linking.parse(url);
    const flag = parsed.queryParams?.checkin;
    if (Array.isArray(flag)) {
      return flag.some((v) => v === '1' || v === 'true');
    }
    return flag === '1' || flag === 'true';
  } catch (err) {
    // Linking.parse 异常时退化到正则匹配 checkin 参数（安全兜底）
    logger.debug('[autoCheckin] Linking.parse failed, falling back to regex:', err);
    return /[?&]checkin=(1|true)(?:&|$)/i.test(url);
  }
}

/** 读取自动签到开关（默认开启，仅显式保存为 '0' 时关闭） */
export async function getAutoCheckinEnabled(): Promise<boolean> {
  const saved = await getPrefItem(STORAGE_KEYS.AUTO_CHECKIN_ENABLED);
  const enabled = saved !== '0';
  cachedEnabled = enabled;
  return enabled;
}

/** 更新自动签到开关并持久化 */
export async function setAutoCheckinEnabled(enabled: boolean): Promise<void> {
  notifyEnabledListeners(enabled);
  await setPrefItem(STORAGE_KEYS.AUTO_CHECKIN_ENABLED, enabled ? '1' : '0');
}

/** 标记当前账号在当前 UTC 日期已完成签到（内存 + 持久化） */
export function markDailyCheckinCompleted(
  accountKey: string,
  options?: { alreadyCheckedIn?: boolean; now?: Date },
): void {
  if (!accountKey || accountKey === 'guest') return;
  const now = options?.now ?? new Date();
  // 在 UTC 00:00 ~ 00:02 边界窗口内如果只读到「已签到」，暂不锁死新一天，避免设备时钟偏快导致漏签
  if (options?.alreadyCheckedIn && isInUtcRolloverGraceWindow(now)) {
    lastCooldownAtByAccount.set(accountKey, now.getTime());
    return;
  }
  const utcDay = getUtcDateKey(now);
  completedUtcDayByAccount.set(accountKey, utcDay);
  lastCooldownAtByAccount.delete(accountKey);
  void setScopedPrefItem(STORAGE_KEYS.AUTO_CHECKIN_LAST_UTC_DATE, accountKey, utcDay);
}

/** 退出登录时清理内存中的签到状态 */
export function resetAutoCheckinSessionState(accountKey?: string): void {
  if (accountKey) {
    completedUtcDayByAccount.delete(accountKey);
    lastCooldownAtByAccount.delete(accountKey);
  } else {
    completedUtcDayByAccount.clear();
    lastCooldownAtByAccount.clear();
  }
}

/** 读取签到随机策略（默认开启「随机试试手气」，仅显式保存为 '0' 时走固定保底 5 鸡腿） */
export async function getAutoCheckinRandomMode(): Promise<boolean> {
  const saved = await getPrefItem(STORAGE_KEYS.AUTO_CHECKIN_RANDOM);
  const randomMode = saved !== '0';
  cachedRandomMode = randomMode;
  return randomMode;
}

export async function setAutoCheckinRandomMode(randomMode: boolean): Promise<void> {
  cachedRandomMode = randomMode;
  for (const listener of randomModeListeners) {
    listener(randomMode);
  }
  await setPrefItem(STORAGE_KEYS.AUTO_CHECKIN_RANDOM, randomMode ? '1' : '0');
}

/** 在设置页或全局 Hook 中响应式读写「自动签到」及「随机试试手气」偏好 */
export function useAutoCheckinPreference(): {
  enabled: boolean;
  randomMode: boolean;
  isLoaded: boolean;
  setEnabled: (nextValue: boolean) => Promise<void>;
  setRandomMode: (nextValue: boolean) => Promise<void>;
} {
  const [enabled, setEnabledState] = useState<boolean>(() => cachedEnabled ?? true);
  const [randomMode, setRandomModeState] = useState<boolean>(() => cachedRandomMode ?? true);
  const [isLoaded, setIsLoaded] = useState<boolean>(
    () => cachedEnabled !== null && cachedRandomMode !== null,
  );

  useEffect(() => {
    let active = true;
    const listener: EnabledListener = (next) => {
      setEnabledState(next);
      setIsLoaded(true);
    };
    const randomListener: RandomModeListener = (next) => {
      setRandomModeState(next);
    };
    enabledListeners.add(listener);
    randomModeListeners.add(randomListener);

    void Promise.all([getAutoCheckinEnabled(), getAutoCheckinRandomMode()]).then(
      ([enabledVal, randomVal]) => {
        if (!active) return;
        setEnabledState(enabledVal);
        setRandomModeState(randomVal);
        setIsLoaded(true);
      },
    );

    return () => {
      active = false;
      enabledListeners.delete(listener);
      randomModeListeners.delete(randomListener);
    };
  }, []);

  const setEnabled = useCallback(async (nextValue: boolean) => {
    await setAutoCheckinEnabled(nextValue);
  }, []);

  const setRandomMode = useCallback(async (nextValue: boolean) => {
    await setAutoCheckinRandomMode(nextValue);
  }, []);

  return { enabled, randomMode, isLoaded, setEnabled, setRandomMode };
}

function buildCheckinSuccessMessage(result: DailyCheckinResult): string {
  if (result.message) {
    return result.message;
  }
  const parts: string[] = [];
  if (result.amount > 0) {
    parts.push(`已领取 ${result.amount} 个鸡腿`);
  }
  if (result.streakDays) {
    parts.push(`已连续签到 ${result.streakDays} 天`);
  }
  return parts.length > 0 ? parts.join(' · ') : '今日鸡腿奖励已领取';
}

function navigateToHomeForWidgetCheckin(): void {
  try {
    if (router.canDismiss()) {
      router.dismissAll();
    }
    router.navigate('/');
  } catch (err) {
    // Expo Router 自身也会响应 nodedock://?checkin=1 跳转至首页，导航异常不阻塞签到
    logger.debug('[autoCheckin] Widget checkin navigation skipped:', err);
  }
}

/**
 * 全局自动签到与签到小组件同步 Hook：
 * - 按 NodeSeek 北京时间（UTC+8 00:00 刷新）判断当日是否需要签到；
 * - 开启自动签到时：在冷启动、刚登录、开启开关、UTC 跨天切回前台、网络恢复时自动签到；
 * - 关闭自动签到时：只读同步当前签到状态到桌面小组件，不替用户签到；
 * - 监听小组件点击深链 `nodedock://?checkin=1`：跳转首页并无视开关立即执行签到操作；
 * - 所有签到结果实时同步到 React Query 缓存与桌面小组件（iOS 附带次日 08:00 自动翻转 timeline）。
 */
export function useAutoCheckin(): void {
  const { isHydrated, hasWebSession, webSession, accountKey } = useAuth();
  const { enabled, isLoaded } = useAutoCheckinPreference();
  const { data: myBalance } = useMyBalance();
  const { colors } = useAppTheme();
  const queryClient = useQueryClient();

  const latestRef = useRef({
    isHydrated,
    hasWebSession,
    username: webSession?.username,
    avatarUrl: webSession?.avatar,
    balance: myBalance ?? null,
    accountKey,
    enabled,
    isLoaded,
    successColor: colors.success,
  });

  useEffect(() => {
    latestRef.current = {
      isHydrated,
      hasWebSession,
      username: webSession?.username,
      avatarUrl: webSession?.avatar,
      balance: myBalance ?? null,
      accountKey,
      enabled,
      isLoaded,
      successColor: colors.success,
    };
  }, [
    accountKey,
    colors.success,
    enabled,
    hasWebSession,
    isHydrated,
    isLoaded,
    myBalance,
    webSession?.avatar,
    webSession?.username,
  ]);

  const getLatestAvatarUrl = useCallback(
    () => queryClient.getQueryData<Member>(queryKeys.me())?.avatar ?? latestRef.current.avatarUrl,
    [queryClient],
  );

  const getLatestBalance = useCallback(
    () =>
      queryClient.getQueryData<BalanceInfo | null>(queryKeys.balance()) ??
      latestRef.current.balance,
    [queryClient],
  );

  const prevAppStateRef = useRef<string | null | undefined>(AppState.currentState);
  const pendingWidgetCheckinRef = useRef(false);

  /** 启动或复用同一账号的在途签到请求，避免自动签到与小组件点击并发重复签到 */
  const runSharedCheckin = useCallback(
    (targetAccount: string): InFlightCheckin => {
      if (inFlightCheckin && inFlightCheckin.accountKey === targetAccount) {
        return inFlightCheckin;
      }

      const promise = members.checkin().then((result) => {
        const current = latestRef.current;
        if (current.hasWebSession && current.accountKey === targetAccount) {
          const finishedAt = new Date();
          markDailyCheckinCompleted(targetAccount, {
            alreadyCheckedIn: result.alreadyCheckedIn,
            now: finishedAt,
          });

          queryClient.setQueryData<DailyCheckinStatus | null>(
            queryKeys.checkinStatus(),
            (prev) => ({
              checkedIn: result.checkedIn,
              streakDays: result.streakDays ?? prev?.streakDays,
            }),
          );

          if (result.balance) {
            queryClient.setQueryData(queryKeys.balance(), result.balance);
          } else if (!result.alreadyCheckedIn) {
            void queryClient.invalidateQueries({ queryKey: queryKeys.balance() });
          }

          syncDailyCheckinWidget({
            status: result.checkedIn ? 'checked_in' : 'not_checked_in',
            streakDays: result.streakDays,
            amount: result.amount > 0 ? result.amount : undefined,
            balance: result.balance ?? getLatestBalance(),
            username: current.username,
            avatarUrl: getLatestAvatarUrl(),
          });
        }
        return result;
      });

      const entry: InFlightCheckin = {
        accountKey: targetAccount,
        promise,
        notified: false,
      };
      inFlightCheckin = entry;

      void promise
        .catch((err) => {
          // 共享签到 Promise 的错误已由具体调用方捕获处理，此处防止 unhandled rejection
          logger.debug('[autoCheckin] Shared in-flight checkin rejected:', err);
        })
        .finally(() => {
          if (inFlightCheckin === entry) {
            inFlightCheckin = null;
          }
        });

      return entry;
    },
    [getLatestAvatarUrl, getLatestBalance, queryClient],
  );

  /** 当用户关闭自动签到时，只读同步当前状态到桌面小组件 */
  const syncReadOnlyStatusToWidget = useCallback(
    async (options?: { ignoreCooldown?: boolean }) => {
      const state = latestRef.current;
      if (!state.isHydrated || !state.isLoaded || state.enabled || !state.hasWebSession) {
        return;
      }
      if (!state.accountKey || state.accountKey === 'guest') {
        return;
      }

      const targetAccount = state.accountKey;
      const utcDay = getUtcDateKey();

      if (completedUtcDayByAccount.get(targetAccount) === utcDay) {
        const cached = queryClient.getQueryData<DailyCheckinStatus | null>(
          queryKeys.checkinStatus(),
        );
        syncDailyCheckinWidget({
          status: 'checked_in',
          streakDays: cached?.streakDays,
          balance: getLatestBalance(),
          username: state.username,
          avatarUrl: getLatestAvatarUrl(),
        });
        return;
      }

      if (!options?.ignoreCooldown) {
        const lastCooldownAt = lastCooldownAtByAccount.get(targetAccount);
        if (lastCooldownAt && Date.now() - lastCooldownAt < RETRY_COOLDOWN_MS) {
          return;
        }
      }

      if (inFlightStatusSync || inFlightCheckin) {
        return;
      }

      const task = (async () => {
        try {
          const persistedUtcDay = await getScopedPrefItem(
            STORAGE_KEYS.AUTO_CHECKIN_LAST_UTC_DATE,
            targetAccount,
          );
          if (persistedUtcDay === utcDay) {
            completedUtcDayByAccount.set(targetAccount, utcDay);
            const cached = queryClient.getQueryData<DailyCheckinStatus | null>(
              queryKeys.checkinStatus(),
            );
            syncDailyCheckinWidget({
              status: 'checked_in',
              streakDays: cached?.streakDays,
              balance: getLatestBalance(),
              username: latestRef.current.username,
              avatarUrl: getLatestAvatarUrl(),
            });
            return;
          }

          const status = await members.checkinStatus();
          const current = latestRef.current;
          if (!current.hasWebSession || current.accountKey !== targetAccount || !status) {
            return;
          }

          queryClient.setQueryData<DailyCheckinStatus | null>(queryKeys.checkinStatus(), status);

          if (status.checkedIn) {
            markDailyCheckinCompleted(targetAccount, { alreadyCheckedIn: true });
            syncDailyCheckinWidget({
              status: 'checked_in',
              streakDays: status.streakDays,
              balance: getLatestBalance(),
              username: current.username,
              avatarUrl: getLatestAvatarUrl(),
            });
          } else {
            syncDailyCheckinWidget({
              status: 'not_checked_in',
              streakDays: status.streakDays,
              balance: getLatestBalance(),
              username: current.username,
              avatarUrl: getLatestAvatarUrl(),
            });
          }
        } catch (err) {
          lastCooldownAtByAccount.set(targetAccount, Date.now());
          if (err instanceof NodeSeekApiError && err.code === 'UNAUTHORIZED') {
            syncDailyCheckinWidget({ status: 'logged_out' });
          }
        }
      })();

      inFlightStatusSync = task;
      try {
        await task;
      } finally {
        if (inFlightStatusSync === task) {
          inFlightStatusSync = null;
        }
      }
    },
    [getLatestAvatarUrl, getLatestBalance, queryClient],
  );

  /** 自动签到流程（受设置开关、UTC 日期去重与失败冷却约束） */
  const tryAutoCheckin = useCallback(
    async (options?: { ignoreCooldown?: boolean }) => {
      const state = latestRef.current;
      if (!state.isHydrated || !state.isLoaded || !state.hasWebSession) {
        return;
      }
      if (!state.enabled) {
        await syncReadOnlyStatusToWidget(options);
        return;
      }
      if (!state.accountKey || state.accountKey === 'guest') {
        return;
      }

      const targetAccount = state.accountKey;
      const utcDay = getUtcDateKey();

      if (completedUtcDayByAccount.get(targetAccount) === utcDay) {
        const cached = queryClient.getQueryData<DailyCheckinStatus | null>(
          queryKeys.checkinStatus(),
        );
        syncDailyCheckinWidget({
          status: 'checked_in',
          streakDays: cached?.streakDays,
          balance: getLatestBalance(),
          username: state.username,
          avatarUrl: getLatestAvatarUrl(),
        });
        return;
      }

      if (!options?.ignoreCooldown) {
        const lastCooldownAt = lastCooldownAtByAccount.get(targetAccount);
        if (lastCooldownAt && Date.now() - lastCooldownAt < RETRY_COOLDOWN_MS) {
          return;
        }
      }

      if (inFlightCheckin || queryClient.isMutating({ mutationKey: ['dailyCheckin'] }) > 0) {
        return;
      }

      try {
        const persistedUtcDay = await getScopedPrefItem(
          STORAGE_KEYS.AUTO_CHECKIN_LAST_UTC_DATE,
          targetAccount,
        );
        if (persistedUtcDay === utcDay) {
          completedUtcDayByAccount.set(targetAccount, utcDay);
          const cached = queryClient.getQueryData<DailyCheckinStatus | null>(
            queryKeys.checkinStatus(),
          );
          syncDailyCheckinWidget({
            status: 'checked_in',
            streakDays: cached?.streakDays,
            username: latestRef.current.username,
          });
          return;
        }

        const beforeReq = latestRef.current;
        if (
          !beforeReq.enabled ||
          !beforeReq.hasWebSession ||
          beforeReq.accountKey !== targetAccount
        ) {
          return;
        }

        const flight = runSharedCheckin(targetAccount);
        const result = await flight.promise;

        const current = latestRef.current;
        if (!current.hasWebSession || current.accountKey !== targetAccount) {
          return;
        }

        if (!result.alreadyCheckedIn && result.checkedIn && !flight.notified) {
          flight.notified = true;
          toastSuccess('自动签到成功', {
            message: buildCheckinSuccessMessage(result),
            iosIcon: 'checkmark.circle.fill',
            iosIconColor: current.successColor,
          });
        }
      } catch (err) {
        lastCooldownAtByAccount.set(targetAccount, Date.now());
        if (err instanceof NodeSeekApiError && err.code === 'UNAUTHORIZED') {
          syncDailyCheckinWidget({ status: 'logged_out' });
        }
      }
    },
    [
      getLatestAvatarUrl,
      getLatestBalance,
      queryClient,
      runSharedCheckin,
      syncReadOnlyStatusToWidget,
    ],
  );

  /** 由桌面小组件点击「未签到」触发：进入首页后立即执行签到（无视自动签到开关与本地日期缓存） */
  const runExplicitWidgetCheckin = useCallback(async () => {
    const state = latestRef.current;
    if (!state.isHydrated) {
      return;
    }

    if (!state.hasWebSession || !state.accountKey || state.accountKey === 'guest') {
      syncDailyCheckinWidget({ status: 'logged_out' });
      toastInfo('需要登录', '每日签到需要先登录 NodeSeek 账号');
      return;
    }

    const targetAccount = state.accountKey;
    try {
      const flight = runSharedCheckin(targetAccount);
      const result = await flight.promise;

      const current = latestRef.current;
      if (!current.hasWebSession || current.accountKey !== targetAccount) {
        return;
      }

      if (flight.notified) {
        return;
      }
      flight.notified = true;

      if (result.alreadyCheckedIn) {
        toastSuccess('今日已签到', {
          message: result.streakDays ? `已连续登录 ${result.streakDays} 天` : '今日登录奖励已领取',
          iosIcon: 'checkmark.circle.fill',
        });
        return;
      }

      toastSuccess('签到成功', {
        message: buildCheckinSuccessMessage(result),
        iosIcon: 'checkmark.circle.fill',
        iosIconColor: current.successColor,
      });
    } catch (err) {
      lastCooldownAtByAccount.set(targetAccount, Date.now());
      if (err instanceof NodeSeekApiError && err.code === 'UNAUTHORIZED') {
        syncDailyCheckinWidget({ status: 'logged_out' });
      }
      toastError('签到失败', err instanceof Error ? err.message : '请稍后重试');
    }
  }, [runSharedCheckin]);

  // 监听桌面小组件深链（nodedock://?checkin=1）：冷启动 & 热启动均支持
  useEffect(() => {
    const handleIncomingUrl = (url: string | null | undefined) => {
      if (!isWidgetCheckinUrl(url)) return;
      navigateToHomeForWidgetCheckin();
      if (latestRef.current.isHydrated) {
        void runExplicitWidgetCheckin();
      } else {
        pendingWidgetCheckinRef.current = true;
      }
    };

    if (!hasHandledInitialUrl) {
      hasHandledInitialUrl = true;
      void Linking.getInitialURL()
        .then((initialUrl) => {
          handleIncomingUrl(initialUrl);
        })
        .catch((err) => {
          // 读取冷启动初始 URL 失败仅影响小组件深链唤醒，不阻断正常启动
          logger.warn('[autoCheckin] Failed to read initial URL:', err);
        });
    }

    const sub = Linking.addEventListener('url', (event) => {
      handleIncomingUrl(event.url);
    });

    return () => {
      sub.remove();
    };
  }, [runExplicitWidgetCheckin]);

  // AuthProvider 完成水合后立即消费待执行的小组件签到动作
  useEffect(() => {
    if (!isHydrated || !pendingWidgetCheckinRef.current) {
      return;
    }
    pendingWidgetCheckinRef.current = false;
    void runExplicitWidgetCheckin();
  }, [isHydrated, runExplicitWidgetCheckin]);

  // 冷启动、刚登录、开启/关闭开关时同步签到状态或执行自动签到
  useEffect(() => {
    if (!isHydrated || !isLoaded || !hasWebSession) {
      return;
    }
    void tryAutoCheckin({ ignoreCooldown: true });
  }, [isHydrated, isLoaded, enabled, hasWebSession, accountKey, tryAutoCheckin]);

  // 余额更新后同步刷新小组件上的金/银/铜币显示（不触发额外签到请求）
  useEffect(() => {
    if (!isHydrated || !hasWebSession || !myBalance) {
      return;
    }
    const cachedStatus = queryClient.getQueryData<DailyCheckinStatus | null>(
      queryKeys.checkinStatus(),
    );
    const isCompletedToday = completedUtcDayByAccount.get(accountKey) === getUtcDateKey();
    if (!cachedStatus && !isCompletedToday) {
      return;
    }
    const checkedIn = Boolean(cachedStatus?.checkedIn || isCompletedToday);
    syncDailyCheckinWidget({
      status: checkedIn ? 'checked_in' : 'not_checked_in',
      streakDays: cachedStatus?.streakDays,
      balance: myBalance,
      username: webSession?.username,
      avatarUrl: getLatestAvatarUrl(),
    });
  }, [
    accountKey,
    getLatestAvatarUrl,
    hasWebSession,
    isHydrated,
    myBalance,
    queryClient,
    webSession?.username,
  ]);

  // 未登录网页会话 / 退出登录时清理会话签到状态并同步小组件为「未登录」
  useEffect(() => {
    if (isHydrated && !hasWebSession) {
      resetAutoCheckinSessionState();
      syncDailyCheckinWidget({ status: 'logged_out' });
    }
  }, [isHydrated, hasWebSession]);

  // UTC 跨天从后台切回前台、或断网恢复时补签 / 刷新状态
  useEffect(() => {
    const appStateSub = AppState.addEventListener('change', (nextState: AppStateStatus) => {
      const prevState = prevAppStateRef.current;
      prevAppStateRef.current = nextState;
      if (prevState !== 'active' && nextState === 'active') {
        void tryAutoCheckin();
      }
    });

    const networkSub = Network.addNetworkStateListener((netState) => {
      if (isNetworkOnline(netState) && AppState.currentState === 'active') {
        void tryAutoCheckin();
      }
    });

    return () => {
      appStateSub.remove();
      networkSub.remove();
    };
  }, [tryAutoCheckin]);
}
