import { useEffect, useRef } from 'react';
import { AppState } from 'react-native';

import { checkKeywordAlerts } from '@/services/backgroundNotifications';
import { useAuth } from '@/store/AuthProvider';

/**
 * App 启动和回到前台时执行一次关键词检查。
 * 两次检查之间至少间隔 5 分钟（前台和后台任务共用同一个时间记录，由检查本身判断）。
 */
export function useKeywordAlertForegroundCheck(): void {
  const { isHydrated, accountKey } = useAuth();
  const accountKeyRef = useRef(accountKey);

  useEffect(() => {
    accountKeyRef.current = accountKey;
  }, [accountKey]);

  useEffect(() => {
    if (!isHydrated) return;
    const run = () => {
      void checkKeywordAlerts('foreground', accountKeyRef.current);
    };
    // 冷启动延后 10 秒再做首次关键词前台检查，避免与首屏请求并发触发 429
    const initialTimer = AppState.currentState === 'active' ? setTimeout(run, 10_000) : null;
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') run();
    });
    return () => {
      if (initialTimer) clearTimeout(initialTimer);
      subscription.remove();
    };
  }, [isHydrated]);
}
