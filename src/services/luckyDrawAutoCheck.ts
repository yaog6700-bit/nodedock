import * as Haptics from 'expo-haptics';
import * as Notifications from 'expo-notifications';
import { useEffect, useRef } from 'react';
import { AppState, type AppStateStatus, Platform } from 'react-native';

import { useAuth } from '@/store/AuthProvider';
import { getDevicePrefs, loadDevicePrefs } from '@/store/devicePrefs';
import {
  checkAndSaveLuckyDrawResult,
  loadLuckyDrawRecords,
  markLuckyDrawNotified,
  useLuckyDrawRecords,
} from '@/store/luckyDrawsStore';
import { playNativeHolidayEffect } from '@/utils/cookieBridge';
import { parseLuckyDrawUrl } from '@/utils/luckyDrawMarker';
import { toastInfo, toastSuccess } from '@/utils/toast';

const AUTO_CHECK_INTERVAL_MS = 2 * 60 * 1000;
const SINGLE_DRAW_RETRY_COOLDOWN_MS = 90 * 1000;

type WinPushOutcome = 'sent' | 'no_permission' | 'failed';

async function sendImmediateWinPushNotification(
  postId: number,
  title: string,
  floor?: number,
): Promise<WinPushOutcome> {
  if (Platform.OS === 'web') return 'no_permission';
  try {
    const perm = await Notifications.getPermissionsAsync();
    if (!perm.granted) return 'no_permission';
  } catch {
    return 'no_permission';
  }
  try {
    await Notifications.scheduleNotificationAsync({
      content: {
        title: '🎉 恭喜你在抽奖中奖了！',
        body: `${title}${floor ? `（#${floor} 楼）` : ''} 已开出你的中奖名额，快去联系楼主兑奖吧！`,
        sound: 'default',
        data: {
          route: floor ? `/topic/${postId}?floor=${floor}` : `/topic/${postId}`,
        },
      },
      trigger: null,
    });
    return 'sent';
  } catch {
    return 'failed';
  }
}

/**
 * 后台/前台全自动开奖核验与中奖庆祝引擎：
 * - App 冷启动、切回前台、新抽奖到期以及前台每 2 分钟自动静默扫描所有已到期的追踪抽奖；
 * - 一旦检测到当前账号（用户名或回复楼层）中奖，立即触发全屏流金彩雨 + 震动 + 醒目横幅 + 本地系统通知！
 */
export function useLuckyDrawAutoCheck(): void {
  const { webSession, isHydrated } = useAuth();
  const records = useLuckyDrawRecords();
  const runningRef = useRef(false);
  const lastAttemptByKeyRef = useRef<Map<string, number>>(new Map());
  const inAppCelebratedKeysRef = useRef<Set<string>>(new Set());
  const activeUsernameRef = useRef<string | undefined>(webSession?.username);

  useEffect(() => {
    activeUsernameRef.current = webSession?.username;
  }, [webSession?.username]);

  useEffect(() => {
    if (!isHydrated) return;

    const runSweep = async () => {
      if (runningRef.current) return;
      if (AppState.currentState !== 'active') return;
      runningRef.current = true;
      try {
        const [list] = await Promise.all([loadLuckyDrawRecords(), loadDevicePrefs()]);
        const now = Date.now();
        const dueList = list.filter((r) => r.status === 'waiting' && r.drawTimeMs <= now);
        if (dueList.length === 0) return;

        for (const rec of dueList) {
          const prevTry = lastAttemptByKeyRef.current.get(rec.key) ?? 0;
          if (now - prevTry < SINGLE_DRAW_RETRY_COOLDOWN_MS) {
            continue;
          }
          const parsed = parseLuckyDrawUrl(rec.luckyUrl, rec.postId);
          if (!parsed) continue;

          lastAttemptByKeyRef.current.set(rec.key, Date.now());
          try {
            const res = await checkAndSaveLuckyDrawResult(parsed, {
              activeUsername: activeUsernameRef.current,
              topicTitle: rec.topicTitle,
              authorUsername: rec.authorUsername,
              persistIfUntracked: true,
            });

            if (res.status === 'pending' || res.winners.length === 0) {
              continue;
            }

            const participatedFloors =
              rec.myReplyFloors ?? (rec.myReplyFloor ? [rec.myReplyFloor] : []);
            const hasParticipated = participatedFloors.length > 0;

            if (res.isWinner && !rec.notifiedResult) {
              const displayTitle = rec.topicTitle ? `《${rec.topicTitle}》` : `主题 #${rec.postId}`;
              const matchedWinnerFloor = res.winners.find(
                (w) =>
                  (activeUsernameRef.current &&
                    w.username.trim().toLowerCase() ===
                      activeUsernameRef.current.trim().toLowerCase()) ||
                  (typeof w.floor === 'number' && participatedFloors.includes(w.floor)),
              )?.floor;
              const winFloor = matchedWinnerFloor ?? rec.myReplyFloor;
              const floorLabel = winFloor ? ` · #${winFloor} 楼` : '';
              if (!inAppCelebratedKeysRef.current.has(rec.key)) {
                inAppCelebratedKeysRef.current.add(rec.key);
                void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
                if (getDevicePrefs().holidayEffects) {
                  void playNativeHolidayEffect('newYear', 'burst');
                }
                toastSuccess('🎉 恭喜你在抽奖中奖了！', {
                  message: `${displayTitle}${floorLabel}，快去原帖联系楼主兑奖吧`,
                  iosIcon: 'trophy.fill',
                });
              }
              const pushOutcome = await sendImmediateWinPushNotification(
                rec.postId,
                displayTitle,
                winFloor,
              );
              // 仅在系统通知发送成功或用户未开启通知权限时标记完成；若已授权但系统调度抛异常，保留给下一轮重试推送
              if (pushOutcome !== 'failed') {
                await markLuckyDrawNotified(rec.key);
              }
            } else if (!res.isWinner && !rec.notifiedResult && hasParticipated) {
              const displayTitle = rec.topicTitle ? `《${rec.topicTitle}》` : `主题 #${rec.postId}`;
              toastInfo(
                '🎁 参与的抽奖已开奖',
                `${displayTitle} 已公布 ${res.winners.length} 位中奖名单`,
              );
              await markLuckyDrawNotified(rec.key);
            }
          } catch {
            // 单条拉取失败静默等待下一轮重试
          }
        }
      } finally {
        runningRef.current = false;
      }
    };

    const initialTimer = setTimeout(() => {
      void runSweep();
    }, 2400);

    const intervalTimer = setInterval(() => {
      void runSweep();
    }, AUTO_CHECK_INTERVAL_MS);

    const sub = AppState.addEventListener('change', (nextState: AppStateStatus) => {
      if (nextState === 'active') {
        void runSweep();
      }
    });

    return () => {
      clearTimeout(initialTimer);
      clearInterval(intervalTimer);
      sub.remove();
    };
  }, [isHydrated, records.length]);
}
