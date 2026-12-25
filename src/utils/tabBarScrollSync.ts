import { Platform } from 'react-native';

import {
  nativeScrollActiveTabToTop,
  syncTabBarScrollView,
} from '../../modules/tab-bar-scroll-sync';

export { nativeScrollActiveTabToTop };

export interface NodesListScrollMountedState {
  isNodesLoading: boolean;
  allNodesCount: number;
  hasNodesError: boolean;
}

export function supportsTabBarMinimize(os: string, version: string | number): boolean {
  return os === 'ios' && Number.parseInt(String(version), 10) >= 26;
}

export const SUPPORTS_TAB_BAR_MINIMIZE = supportsTabBarMinimize(Platform.OS, Platform.Version);

/**
 * Mirrors the conditional rendering branch in `NodesListContent` that mounts `<LegendList>`
 * rather than `<EmptyState>` (loading or error states).
 */
export function isNodesListScrollMounted(state: NodesListScrollMountedState): boolean {
  if (state.isNodesLoading && state.allNodesCount === 0) return false;
  if (state.hasNodesError && state.allNodesCount === 0) return false;
  return true;
}

let pendingFrameId: number | null = null;
let pendingTimerId: ReturnType<typeof setTimeout> | null = null;
let pendingLateTimerId: ReturnType<typeof setTimeout> | null = null;
let pendingPostTransitionTimerId: ReturnType<typeof setTimeout> | null = null;

export function cancelPendingTabBarScrollSync(): void {
  if (pendingFrameId !== null) {
    cancelAnimationFrame(pendingFrameId);
    pendingFrameId = null;
  }
  if (pendingTimerId !== null) {
    clearTimeout(pendingTimerId);
    pendingTimerId = null;
  }
  if (pendingLateTimerId !== null) {
    clearTimeout(pendingLateTimerId);
    pendingLateTimerId = null;
  }
  if (pendingPostTransitionTimerId !== null) {
    clearTimeout(pendingPostTransitionTimerId);
    pendingPostTransitionTimerId = null;
  }
}

export function ensureTabBarScrollViewBound(): void {
  if (!SUPPORTS_TAB_BAR_MINIMIZE) return;
  syncTabBarScrollView({ force: false });
}

/**
 * Re-registers the currently visible vertical UIScrollView with UIKit's
 * `UIViewController.setContentScrollView(_:for: .bottom)` so iOS 26
 * `minimizeBehavior="onScrollDown"` keeps tracking after PagerView or tab switches.
 */
export function scheduleTabBarScrollSync(options?: { force?: boolean }): void {
  if (!SUPPORTS_TAB_BAR_MINIMIZE) return;

  cancelPendingTabBarScrollSync();
  const force = options?.force ?? true;

  pendingFrameId = requestAnimationFrame(() => {
    pendingFrameId = null;
    syncTabBarScrollView({ force });
  });

  pendingTimerId = setTimeout(() => {
    pendingTimerId = null;
    syncTabBarScrollView({ force });
  }, 180);

  pendingLateTimerId = setTimeout(() => {
    pendingLateTimerId = null;
    syncTabBarScrollView({ force: false });
  }, 400);

  // iOS interactive / spring pop transitions finish around ~500ms; run one non-disruptive check after completion
  pendingPostTransitionTimerId = setTimeout(() => {
    pendingPostTransitionTimerId = null;
    syncTabBarScrollView({ force: false });
  }, 700);
}
