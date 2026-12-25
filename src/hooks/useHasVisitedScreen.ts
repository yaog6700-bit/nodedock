import { useIsFocused } from 'expo-router';
import { useState } from 'react';

const DEFAULT_VISITED_KEY = '__visited__';

export function resolveHasVisited(
  isFocused: boolean,
  visitedKey: string | null,
  resetKey?: string,
): boolean {
  const targetKey = resetKey ?? DEFAULT_VISITED_KEY;
  return isFocused || visitedKey === targetKey;
}

/**
 * 追踪当前页面是否已被用户实际访问过（基于 Expo Router `useIsFocused`）：
 * - 首次聚焦渲染时同步返回 `hasVisited: true`（无额外首帧延迟）；
 * - 失焦离开后保持 `hasVisited: true`，保留已挂载列表的缓存与滚动位置；
 * - 若传入的 `resetKey` 在未聚焦期间变化（如切换账号 / 退出登录），自动重置为未访问。
 */
export function useHasVisitedScreen(resetKey?: string): {
  isFocused: boolean;
  hasVisited: boolean;
} {
  const isFocused = useIsFocused();
  const targetKey = resetKey ?? DEFAULT_VISITED_KEY;
  const [visitedKey, setVisitedKey] = useState<string | null>(() => (isFocused ? targetKey : null));

  if (isFocused && visitedKey !== targetKey) {
    setVisitedKey(targetKey);
  }

  const hasVisited = resolveHasVisited(isFocused, visitedKey, resetKey);
  return { isFocused, hasVisited };
}
