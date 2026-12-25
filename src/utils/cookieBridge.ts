import {
  canNativePrepareAvatar,
  canNativeRasterizeSvg,
  canNativeRenderAnsiTerminal,
  canNativeResolveAvatar,
  canNativeUploadNodeImage,
  canPresentNativeNodeImageAuth,
  canPresentNativeStardustPayment,
  canPresentNativeVideoPlayer,
  clearBridgedCookies as rawClearBridgedCookies,
  clearNativeSeekMailData,
  dismissNativeLaunchAnimation,
  ensureCookieHeaderInWebView,
  getNativeCookieHeader as rawGetNativeCookieHeader,
  getNativeLaunchAnimationEnabled,
  getNativePrivacyLockState,
  getNativeSeekMailState,
  isLaunchAnimationSupported,
  isNativeSeekMailSupported,
  isPrivacyLockSupported,
  nativeCopyImageToPasteboard,
  nativeClearAvatarCache,
  nativeCommitUploadedAvatar,
  nativeDropLocalUploadedAvatar,
  nativeDetectImageQRCode,
  nativeOpenUniversalLink,
  NativeMediaContextMenuView,
  NativeTopicContextMenuView,
  nativePrepareAvatarPngBase64,
  nativeRasterizeSvgToPngFile,
  nativeRenderAnsiTerminalToPngFile,
  nativeResolveAvatarUri,
  nativeUploadNodeImage,
  nativeUploadNodeSeekAvatar,
  presentNativeNodeImageAuth,
  presentNativeSeekMail,
  presentNativeStardustPayment,
  presentNativeVideoPlayer,
  playNativeHolidayEffect,
  replayNativeLaunchAnimation,
  requestNativeStoreReview,
  setNativeBlurInAppSwitcher,
  setNativeLaunchAnimationEnabled,
  setNativePrivacyLockGracePeriod,
  stopNativeHolidayEffect,
  syncNativeCookiesToWebView,
  syncNativeLaunchAccount,
  syncWebViewCookies as rawSyncWebViewCookies,
  toggleNativePrivacyLock,
  type NativeHolidayEffectMode,
  type NativeHolidayEffectTheme,
  type NativeMediaContextMenuViewProps,
  type NativeMediaMenuActionType,
  type NativeNodeImageUploadResponse,
  type NativePrivacyLockState,
  type NativeRasterizedSvgResult,
  type NativeRenderedAnsiTerminalResult,
  type NativeResolvedAvatarResult,
  type NativeSeekMailState,
  type NativeTopicContextMenuViewProps,
  type NativeTopicMenuActionType,
  type PresentNativeStardustPaymentParams,
  type PresentNativeVideoPlayerParams,
  type PrivacyLockGracePeriod,
} from '../../modules/cookie-bridge';

export {
  canNativePrepareAvatar,
  canNativeRasterizeSvg,
  canNativeRenderAnsiTerminal,
  canNativeResolveAvatar,
  canNativeUploadNodeImage,
  canPresentNativeNodeImageAuth,
  canPresentNativeStardustPayment,
  canPresentNativeVideoPlayer,
  clearNativeSeekMailData,
  dismissNativeLaunchAnimation,
  ensureCookieHeaderInWebView,
  getNativeLaunchAnimationEnabled,
  getNativePrivacyLockState,
  getNativeSeekMailState,
  isLaunchAnimationSupported,
  isNativeSeekMailSupported,
  isPrivacyLockSupported,
  nativeCopyImageToPasteboard,
  nativeClearAvatarCache,
  nativeCommitUploadedAvatar,
  nativeDropLocalUploadedAvatar,
  nativeDetectImageQRCode,
  nativeOpenUniversalLink,
  NativeMediaContextMenuView,
  NativeTopicContextMenuView,
  nativePrepareAvatarPngBase64,
  nativeRasterizeSvgToPngFile,
  nativeRenderAnsiTerminalToPngFile,
  nativeResolveAvatarUri,
  nativeUploadNodeImage,
  nativeUploadNodeSeekAvatar,
  presentNativeNodeImageAuth,
  presentNativeSeekMail,
  presentNativeStardustPayment,
  presentNativeVideoPlayer,
  playNativeHolidayEffect,
  replayNativeLaunchAnimation,
  requestNativeStoreReview,
  setNativeBlurInAppSwitcher,
  setNativeLaunchAnimationEnabled,
  setNativePrivacyLockGracePeriod,
  stopNativeHolidayEffect,
  syncNativeCookiesToWebView,
  syncNativeLaunchAccount,
  toggleNativePrivacyLock,
  type NativeHolidayEffectMode,
  type NativeHolidayEffectTheme,
  type NativeMediaContextMenuViewProps,
  type NativeMediaMenuActionType,
  type NativeNodeImageUploadResponse,
  type NativePrivacyLockState,
  type NativeRasterizedSvgResult,
  type NativeRenderedAnsiTerminalResult,
  type NativeResolvedAvatarResult,
  type NativeSeekMailState,
  type NativeTopicContextMenuViewProps,
  type NativeTopicMenuActionType,
  type PresentNativeStardustPaymentParams,
  type PresentNativeVideoPlayerParams,
  type PrivacyLockGracePeriod,
};

let cachedCookieHeader = '';
let cookieVersion = 0;
const cookieListeners = new Set<() => void>();

export function setCachedNodeSeekCookieHeader(header: string) {
  const normalized = header.trim();
  if (normalized === cachedCookieHeader) return;
  cachedCookieHeader = normalized;
  cookieVersion += 1;
  for (const listener of cookieListeners) {
    listener();
  }
}

export function getCachedNodeSeekCookieHeader(): string {
  return cachedCookieHeader;
}

export function getNodeSeekCookieVersion(): number {
  return cookieVersion;
}

export function subscribeNodeSeekCookieHeader(listener: () => void): () => void {
  cookieListeners.add(listener);
  return () => {
    cookieListeners.delete(listener);
  };
}

export async function syncWebViewCookies(domain = 'nodeseek.com'): Promise<number> {
  const count = await rawSyncWebViewCookies(domain);
  if (domain.includes('nodeseek.com')) {
    const header = await rawGetNativeCookieHeader(domain);
    setCachedNodeSeekCookieHeader(header);
  }
  return count;
}

export async function getNativeCookieHeader(domain = 'nodeseek.com'): Promise<string> {
  const header = await rawGetNativeCookieHeader(domain);
  if (domain.includes('nodeseek.com')) {
    setCachedNodeSeekCookieHeader(header);
  }
  return header;
}

export async function clearBridgedCookies(domain = 'nodeseek.com'): Promise<void> {
  await rawClearBridgedCookies(domain);
  if (domain.includes('nodeseek.com')) {
    setCachedNodeSeekCookieHeader('');
  }
}
