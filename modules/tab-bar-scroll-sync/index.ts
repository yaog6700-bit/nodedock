import { requireOptionalNativeModule } from 'expo';
import { Platform } from 'react-native';

interface TabBarScrollSyncNativeModule {
  syncActiveScrollView(): void;
  forceSyncActiveScrollView?(): void;
  scrollActiveScrollViewToTop?(): void;
}

const nativeModule =
  Platform.OS === 'ios'
    ? requireOptionalNativeModule<TabBarScrollSyncNativeModule>('TabBarScrollSync')
    : null;

export function syncTabBarScrollView(options?: { force?: boolean }): void {
  if (!nativeModule) return;
  try {
    if (options?.force && typeof nativeModule.forceSyncActiveScrollView === 'function') {
      nativeModule.forceSyncActiveScrollView();
      return;
    }
    nativeModule.syncActiveScrollView();
  } catch {
    // Graceful no-op when native module isn't linked in the current binary
  }
}

export function nativeScrollActiveTabToTop(): void {
  if (!nativeModule || typeof nativeModule.scrollActiveScrollViewToTop !== 'function') return;
  try {
    nativeModule.scrollActiveScrollViewToTop();
  } catch {
    // Graceful no-op
  }
}
