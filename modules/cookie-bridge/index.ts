import { requireNativeView, requireOptionalNativeModule } from 'expo';
import type React from 'react';
import { Platform, type ViewProps } from 'react-native';

export interface NativeOdysseusToastOptions {
  title: string;
  message?: string;
  preset?: 'success' | 'error' | 'info';
  systemImage?: string;
  tintHex?: string;
  haptic?: 'success' | 'error' | 'light' | 'none';
  duration?: number;
  sticky?: boolean;
}

export type PrivacyLockGracePeriod = 'immediate' | 'after1Minute' | 'after5Minutes';

export interface NativePrivacyLockState {
  enabled: boolean;
  gracePeriod: PrivacyLockGracePeriod;
  blurInAppSwitcher: boolean;
  biometryTitle: string;
  biometrySymbol: string;
  isLocked: boolean;
}

export interface TogglePrivacyLockResult {
  allowed: boolean;
  errorMessage?: string;
  state: NativePrivacyLockState;
}

export interface NativeNodeImageUploadResponse {
  status: number;
  body: string;
}

export interface NativeRasterizedSvgResult {
  uri: string;
  width: number;
  height: number;
}

export interface NativeResolvedAvatarResult {
  kind: 'svg' | 'bitmap';
  uri: string;
}

export interface NativeRenderedAnsiTerminalResult {
  uri: string;
  width: number;
  height: number;
  text: string;
}

export interface NativeSeekMailState {
  configured: boolean;
  unreadCount: number;
  badgeEnabled: boolean;
}

interface CookieBridgeNativeModule {
  syncWebViewCookiesToNative(domain: string): Promise<number>;
  syncNativeCookiesToWebView(domain: string): Promise<number>;
  getCookieHeader(domain: string): Promise<string>;
  clearCookies(domain: string): Promise<boolean>;
  ensureCookieHeaderInWebView?(domain: string, cookieHeader?: string | null): Promise<number>;
  presentNodeImageAuth?(userAgent: string, cookieHeader?: string | null): Promise<string>;
  presentStardustPayment?(
    postUrl: string,
    paymentUrl: string,
    memberId: number,
    refId: number,
    userAgent: string,
    cookieHeader?: string | null,
  ): Promise<boolean>;
  presentVideoPlayer?(
    videoUrl: string,
    userAgent: string,
    cookieHeader?: string | null,
  ): Promise<boolean>;
  uploadNodeImage?(
    fileUri: string,
    fileName: string,
    mimeType: string,
    apiKey: string,
    endpoint: string,
  ): Promise<NativeNodeImageUploadResponse>;
  prepareAvatarPngBase64?(fileUri: string): Promise<string>;
  uploadNodeSeekAvatar?(
    fileUri: string,
    cookieHeader: string,
    csrfToken: string,
    userAgent: string,
    endpoint: string,
  ): Promise<NativeNodeImageUploadResponse>;
  copyImageToPasteboard?(fileUri: string, isGif: boolean): Promise<boolean>;
  detectImageQRCode?(fileUri: string): Promise<string>;
  rasterizeSvgToPngFile?(svgUrl: string, userAgent: string): Promise<NativeRasterizedSvgResult>;
  resolveAvatarUri?(
    avatarUrl: string,
    cookieHeader: string | null,
    userAgent: string,
  ): Promise<NativeResolvedAvatarResult>;
  clearAvatarCache?(): Promise<boolean>;
  renderAnsiTerminalToPngFile?(ansi: string): Promise<NativeRenderedAnsiTerminalResult>;
  dismissLaunchAnimation?(): Promise<boolean>;
  replayLaunchAnimation?(): Promise<boolean>;
  playHolidayEffect?(theme: string, mode?: string | null): Promise<boolean>;
  stopHolidayEffect?(): Promise<boolean>;
  getLaunchAnimationEnabled?(): Promise<boolean>;
  setLaunchAnimationEnabled?(enabled: boolean): Promise<boolean>;
  syncLaunchAccount?(
    username: string | null,
    avatarUrl: string | null,
    userAgent: string | null,
    forceRefresh?: boolean | null,
    uid?: number | null,
  ): Promise<boolean>;
  dropLocalUploadedAvatar?(avatarUrlOrUid: string): Promise<boolean>;
  openUniversalLink?(urlString: string): Promise<boolean>;
  commitUploadedAvatar?(username: string, uid: number, fileUri: string): Promise<string>;
  getPrivacyLockStateAsync?(): Promise<NativePrivacyLockState>;
  togglePrivacyLock?(enabling: boolean): Promise<TogglePrivacyLockResult>;
  setPrivacyLockGracePeriod?(rawPeriod: PrivacyLockGracePeriod): Promise<NativePrivacyLockState>;
  setBlurInAppSwitcher?(enabled: boolean): Promise<NativePrivacyLockState>;
  showToast?(options: NativeOdysseusToastOptions): void;
  dismissToast?(): void;
  requestStoreReview?(): Promise<boolean>;
  getSeekMailStateAsync?(): Promise<NativeSeekMailState>;
  presentSeekMail?(colorScheme?: string | null): Promise<NativeSeekMailState>;
  clearSeekMailData?(): Promise<boolean>;
}

const nativeModule =
  Platform.OS === 'ios' || Platform.OS === 'android'
    ? requireOptionalNativeModule<CookieBridgeNativeModule>('CookieBridge')
    : null;

export async function syncWebViewCookies(domain = 'nodeseek.com'): Promise<number> {
  if (!nativeModule) return 0;
  try {
    return await nativeModule.syncWebViewCookiesToNative(domain);
  } catch {
    return 0;
  }
}

export async function syncNativeCookiesToWebView(domain = 'nodeseek.com'): Promise<number> {
  if (!nativeModule) return 0;
  try {
    return await nativeModule.syncNativeCookiesToWebView(domain);
  } catch {
    return 0;
  }
}

export async function getNativeCookieHeader(domain = 'nodeseek.com'): Promise<string> {
  if (!nativeModule) return '';
  try {
    return (await nativeModule.getCookieHeader(domain)) || '';
  } catch {
    return '';
  }
}

export async function clearBridgedCookies(domain = 'nodeseek.com'): Promise<void> {
  if (!nativeModule) return;
  try {
    await nativeModule.clearCookies(domain);
  } catch {
    // ignore
  }
}

export function showNativeOdysseusToast(options: NativeOdysseusToastOptions): boolean {
  if (Platform.OS !== 'ios' || typeof nativeModule?.showToast !== 'function') {
    return false;
  }
  try {
    nativeModule.showToast(options);
    return true;
  } catch {
    return false;
  }
}

export function dismissNativeOdysseusToast(): void {
  if (Platform.OS !== 'ios' || typeof nativeModule?.dismissToast !== 'function') {
    return;
  }
  try {
    nativeModule.dismissToast();
  } catch {
    // ignore
  }
}

export async function ensureCookieHeaderInWebView(
  domain = 'nodeseek.com',
  cookieHeader?: string | null,
): Promise<number> {
  if (!nativeModule || typeof nativeModule.ensureCookieHeaderInWebView !== 'function') {
    return syncNativeCookiesToWebView(domain);
  }
  try {
    return await nativeModule.ensureCookieHeaderInWebView(domain, cookieHeader ?? null);
  } catch {
    return 0;
  }
}

export function canPresentNativeNodeImageAuth(): boolean {
  return Platform.OS === 'ios' && typeof nativeModule?.presentNodeImageAuth === 'function';
}

export async function presentNativeNodeImageAuth(
  userAgent: string,
  cookieHeader?: string | null,
): Promise<string> {
  if (Platform.OS !== 'ios' || typeof nativeModule?.presentNodeImageAuth !== 'function') {
    return '';
  }
  return (await nativeModule.presentNodeImageAuth(userAgent, cookieHeader ?? null)) || '';
}

export interface PresentNativeStardustPaymentParams {
  postUrl: string;
  paymentUrl: string;
  memberId: number;
  refId: number;
  userAgent: string;
  cookieHeader?: string | null;
}

export function canPresentNativeStardustPayment(): boolean {
  return Platform.OS === 'ios' && typeof nativeModule?.presentStardustPayment === 'function';
}

export async function presentNativeStardustPayment(
  params: PresentNativeStardustPaymentParams,
): Promise<boolean> {
  if (Platform.OS !== 'ios' || typeof nativeModule?.presentStardustPayment !== 'function') {
    return false;
  }
  return Boolean(
    await nativeModule.presentStardustPayment(
      params.postUrl,
      params.paymentUrl,
      params.memberId,
      params.refId,
      params.userAgent,
      params.cookieHeader ?? null,
    ),
  );
}

export interface PresentNativeVideoPlayerParams {
  url: string;
  userAgent: string;
  cookieHeader?: string | null;
}

export function canPresentNativeVideoPlayer(): boolean {
  return Platform.OS === 'ios' && typeof nativeModule?.presentVideoPlayer === 'function';
}

export async function presentNativeVideoPlayer(
  params: PresentNativeVideoPlayerParams,
): Promise<boolean> {
  if (Platform.OS !== 'ios' || typeof nativeModule?.presentVideoPlayer !== 'function') {
    return false;
  }
  return Boolean(
    await nativeModule.presentVideoPlayer(
      params.url,
      params.userAgent,
      params.cookieHeader ?? null,
    ),
  );
}

const DEFAULT_PRIVACY_LOCK_STATE: NativePrivacyLockState = {
  enabled: false,
  gracePeriod: 'immediate',
  blurInAppSwitcher: false,
  biometryTitle: '面容 ID',
  biometrySymbol: 'faceid',
  isLocked: false,
};

export function isPrivacyLockSupported(): boolean {
  return Platform.OS === 'ios' && typeof nativeModule?.togglePrivacyLock === 'function';
}

export async function getNativePrivacyLockState(): Promise<NativePrivacyLockState> {
  if (Platform.OS !== 'ios' || !nativeModule) {
    return DEFAULT_PRIVACY_LOCK_STATE;
  }
  try {
    if (typeof nativeModule.getPrivacyLockStateAsync === 'function') {
      return await nativeModule.getPrivacyLockStateAsync();
    }
  } catch {
    // fallback
  }
  return DEFAULT_PRIVACY_LOCK_STATE;
}

export async function toggleNativePrivacyLock(enabling: boolean): Promise<TogglePrivacyLockResult> {
  if (Platform.OS !== 'ios' || typeof nativeModule?.togglePrivacyLock !== 'function') {
    return { allowed: false, state: DEFAULT_PRIVACY_LOCK_STATE };
  }
  return await nativeModule.togglePrivacyLock(enabling);
}

export async function setNativePrivacyLockGracePeriod(
  period: PrivacyLockGracePeriod,
): Promise<NativePrivacyLockState> {
  if (Platform.OS !== 'ios' || typeof nativeModule?.setPrivacyLockGracePeriod !== 'function') {
    return DEFAULT_PRIVACY_LOCK_STATE;
  }
  return await nativeModule.setPrivacyLockGracePeriod(period);
}

export async function setNativeBlurInAppSwitcher(
  enabled: boolean,
): Promise<NativePrivacyLockState> {
  if (Platform.OS !== 'ios' || typeof nativeModule?.setBlurInAppSwitcher !== 'function') {
    return DEFAULT_PRIVACY_LOCK_STATE;
  }
  return await nativeModule.setBlurInAppSwitcher(enabled);
}

export function canNativeUploadNodeImage(): boolean {
  return Platform.OS === 'ios' && typeof nativeModule?.uploadNodeImage === 'function';
}

export async function nativeUploadNodeImage(params: {
  fileUri: string;
  fileName: string;
  mimeType: string;
  apiKey: string;
  endpoint: string;
}): Promise<NativeNodeImageUploadResponse> {
  if (Platform.OS !== 'ios' || typeof nativeModule?.uploadNodeImage !== 'function') {
    throw new Error('Native NodeImage uploader unavailable');
  }
  return await nativeModule.uploadNodeImage(
    params.fileUri,
    params.fileName,
    params.mimeType,
    params.apiKey,
    params.endpoint,
  );
}

export function canNativePrepareAvatar(): boolean {
  return Platform.OS === 'ios' && typeof nativeModule?.prepareAvatarPngBase64 === 'function';
}

export async function nativePrepareAvatarPngBase64(fileUri: string): Promise<string> {
  if (Platform.OS !== 'ios' || typeof nativeModule?.prepareAvatarPngBase64 !== 'function') {
    throw new Error('Native avatar preparer unavailable');
  }
  return await nativeModule.prepareAvatarPngBase64(fileUri);
}

export async function nativeUploadNodeSeekAvatar(params: {
  fileUri: string;
  cookieHeader: string;
  csrfToken: string;
  userAgent: string;
  endpoint: string;
}): Promise<NativeNodeImageUploadResponse> {
  if (Platform.OS !== 'ios' || typeof nativeModule?.uploadNodeSeekAvatar !== 'function') {
    throw new Error('Native NodeSeek avatar uploader unavailable');
  }
  return await nativeModule.uploadNodeSeekAvatar(
    params.fileUri,
    params.cookieHeader,
    params.csrfToken,
    params.userAgent,
    params.endpoint,
  );
}

export type NativeMediaMenuActionType =
  'save' | 'saveAll' | 'copy' | 'share' | 'qr' | 'openBrowser';

export interface NativeMediaContextMenuViewProps extends ViewProps {
  mediaKind?: 'image' | 'gif' | 'video';
  totalCount?: number;
  qrText?: string;
  previewCornerRadius?: number;
  menuEnabled?: boolean;
  onMenuAction?: (event: {
    nativeEvent: { action: NativeMediaMenuActionType; qrText?: string };
  }) => void;
  onMenuVisibilityChange?: (event: { nativeEvent: { visible: boolean } }) => void;
}

export const NativeMediaContextMenuView: React.ComponentType<NativeMediaContextMenuViewProps> | null =
  Platform.OS === 'ios'
    ? requireNativeView<NativeMediaContextMenuViewProps>('CookieBridge', 'MediaContextMenuView')
    : null;

export type NativeTopicMenuActionType =
  'readLater' | 'favorite' | 'markRead' | 'copyLink' | 'share' | 'hideTopic' | 'open';

export interface NativeTopicContextMenuViewProps extends ViewProps {
  inReadLater?: boolean;
  isCollected?: boolean;
  isRead?: boolean;
  isCardMode?: boolean;
  menuEnabled?: boolean;
  onMenuAction?: (event: { nativeEvent: { action: NativeTopicMenuActionType } }) => void;
  onMenuVisibilityChange?: (event: { nativeEvent: { visible: boolean } }) => void;
}

export const NativeTopicContextMenuView: React.ComponentType<NativeTopicContextMenuViewProps> | null =
  Platform.OS === 'ios'
    ? requireNativeView<NativeTopicContextMenuViewProps>('CookieBridge', 'TopicContextMenuView')
    : null;

export async function nativeCopyImageToPasteboard(
  fileUri: string,
  isGif = false,
): Promise<boolean> {
  if (Platform.OS !== 'ios' || typeof nativeModule?.copyImageToPasteboard !== 'function') {
    return false;
  }
  return await nativeModule.copyImageToPasteboard(fileUri, isGif);
}

export async function nativeDetectImageQRCode(fileUri: string): Promise<string> {
  if (Platform.OS !== 'ios' || typeof nativeModule?.detectImageQRCode !== 'function') {
    return '';
  }
  try {
    return (await nativeModule.detectImageQRCode(fileUri)) || '';
  } catch {
    return '';
  }
}

export function canNativeRasterizeSvg(): boolean {
  return Platform.OS === 'ios' && typeof nativeModule?.rasterizeSvgToPngFile === 'function';
}

export async function nativeRasterizeSvgToPngFile(
  svgUrl: string,
  userAgent: string,
): Promise<NativeRasterizedSvgResult | null> {
  if (Platform.OS !== 'ios' || typeof nativeModule?.rasterizeSvgToPngFile !== 'function') {
    return null;
  }
  try {
    return await nativeModule.rasterizeSvgToPngFile(svgUrl, userAgent);
  } catch {
    return null;
  }
}

export function canNativeResolveAvatar(): boolean {
  return Platform.OS === 'ios' && typeof nativeModule?.resolveAvatarUri === 'function';
}

export async function nativeResolveAvatarUri(
  avatarUrl: string,
  cookieHeader: string | null,
  userAgent: string,
): Promise<NativeResolvedAvatarResult | null> {
  if (Platform.OS !== 'ios' || typeof nativeModule?.resolveAvatarUri !== 'function') {
    return null;
  }
  try {
    return await nativeModule.resolveAvatarUri(avatarUrl, cookieHeader, userAgent);
  } catch {
    return null;
  }
}

export async function nativeClearAvatarCache(): Promise<void> {
  if (Platform.OS !== 'ios' || typeof nativeModule?.clearAvatarCache !== 'function') {
    return;
  }
  try {
    await nativeModule.clearAvatarCache();
  } catch {
    // ignore
  }
}

export function canNativeRenderAnsiTerminal(): boolean {
  return Platform.OS === 'ios' && typeof nativeModule?.renderAnsiTerminalToPngFile === 'function';
}

export async function nativeRenderAnsiTerminalToPngFile(
  ansi: string,
): Promise<NativeRenderedAnsiTerminalResult | null> {
  if (Platform.OS !== 'ios' || typeof nativeModule?.renderAnsiTerminalToPngFile !== 'function') {
    return null;
  }
  try {
    return await nativeModule.renderAnsiTerminalToPngFile(ansi);
  } catch {
    return null;
  }
}

export async function requestNativeStoreReview(): Promise<boolean> {
  if (Platform.OS !== 'ios' || typeof nativeModule?.requestStoreReview !== 'function') {
    return false;
  }
  try {
    return await nativeModule.requestStoreReview();
  } catch {
    return false;
  }
}

export async function dismissNativeLaunchAnimation(): Promise<void> {
  if (Platform.OS !== 'ios' || typeof nativeModule?.dismissLaunchAnimation !== 'function') {
    return;
  }
  try {
    await nativeModule.dismissLaunchAnimation();
  } catch {
    // ignore
  }
}

export async function replayNativeLaunchAnimation(): Promise<void> {
  if (Platform.OS !== 'ios' || typeof nativeModule?.replayLaunchAnimation !== 'function') {
    return;
  }
  try {
    await nativeModule.replayLaunchAnimation();
  } catch {
    // ignore
  }
}

export function isLaunchAnimationSupported(): boolean {
  return Platform.OS === 'ios' && typeof nativeModule?.setLaunchAnimationEnabled === 'function';
}

export async function getNativeLaunchAnimationEnabled(): Promise<boolean> {
  if (Platform.OS !== 'ios' || typeof nativeModule?.getLaunchAnimationEnabled !== 'function') {
    return true;
  }
  try {
    return await nativeModule.getLaunchAnimationEnabled();
  } catch {
    return true;
  }
}

export async function setNativeLaunchAnimationEnabled(enabled: boolean): Promise<boolean> {
  if (Platform.OS !== 'ios' || typeof nativeModule?.setLaunchAnimationEnabled !== 'function') {
    return enabled;
  }
  try {
    return await nativeModule.setLaunchAnimationEnabled(enabled);
  } catch {
    return enabled;
  }
}

export async function syncNativeLaunchAccount(
  username?: string | null,
  avatarUrl?: string | null,
  userAgent?: string | null,
  forceRefresh = false,
  uid?: number | null,
): Promise<void> {
  if (Platform.OS !== 'ios' || typeof nativeModule?.syncLaunchAccount !== 'function') {
    return;
  }
  try {
    await nativeModule.syncLaunchAccount(
      username ?? null,
      avatarUrl ?? null,
      userAgent ?? null,
      forceRefresh,
      typeof uid === 'number' && uid > 0 ? uid : null,
    );
  } catch {
    // ignore
  }
}

export async function nativeDropLocalUploadedAvatar(avatarUrlOrUid?: string | null): Promise<void> {
  if (
    Platform.OS !== 'ios' ||
    !avatarUrlOrUid ||
    typeof nativeModule?.dropLocalUploadedAvatar !== 'function'
  ) {
    return;
  }
  try {
    await nativeModule.dropLocalUploadedAvatar(avatarUrlOrUid);
  } catch {
    // ignore
  }
}

export async function nativeCommitUploadedAvatar(
  username: string,
  uid: number,
  fileUri: string,
): Promise<string | null> {
  if (Platform.OS !== 'ios' || typeof nativeModule?.commitUploadedAvatar !== 'function') {
    return null;
  }
  try {
    return (await nativeModule.commitUploadedAvatar(username, uid, fileUri)) || null;
  } catch {
    return null;
  }
}

export function isNativeSeekMailSupported(): boolean {
  return Platform.OS === 'ios' && typeof nativeModule?.presentSeekMail === 'function';
}

export async function getNativeSeekMailState(): Promise<NativeSeekMailState> {
  if (Platform.OS !== 'ios' || typeof nativeModule?.getSeekMailStateAsync !== 'function') {
    return { configured: false, unreadCount: 0, badgeEnabled: true };
  }
  try {
    const raw = await nativeModule.getSeekMailStateAsync();
    return {
      configured: Boolean(raw?.configured),
      unreadCount: typeof raw?.unreadCount === 'number' ? Math.max(0, raw.unreadCount) : 0,
      badgeEnabled: raw?.badgeEnabled !== false,
    };
  } catch {
    return { configured: false, unreadCount: 0, badgeEnabled: true };
  }
}

export async function presentNativeSeekMail(
  colorScheme?: 'light' | 'dark' | null,
): Promise<NativeSeekMailState> {
  if (Platform.OS !== 'ios' || typeof nativeModule?.presentSeekMail !== 'function') {
    return { configured: false, unreadCount: 0, badgeEnabled: true };
  }
  const raw = await nativeModule.presentSeekMail(colorScheme ?? null);
  return {
    configured: Boolean(raw?.configured),
    unreadCount: typeof raw?.unreadCount === 'number' ? Math.max(0, raw.unreadCount) : 0,
    badgeEnabled: raw?.badgeEnabled !== false,
  };
}

export type NativeHolidayEffectTheme = 'christmas' | 'newYear' | 'springFestival';
export type NativeHolidayEffectMode = 'burst' | 'ambient';

export async function playNativeHolidayEffect(
  theme: NativeHolidayEffectTheme,
  mode: NativeHolidayEffectMode = 'burst',
): Promise<boolean> {
  if (Platform.OS !== 'ios' || typeof nativeModule?.playHolidayEffect !== 'function') {
    return false;
  }
  try {
    return Boolean(await nativeModule.playHolidayEffect(theme, mode));
  } catch {
    return false;
  }
}

export async function stopNativeHolidayEffect(): Promise<void> {
  if (Platform.OS !== 'ios' || typeof nativeModule?.stopHolidayEffect !== 'function') {
    return;
  }
  try {
    await nativeModule.stopHolidayEffect();
  } catch {
    // ignore
  }
}

export async function clearNativeSeekMailData(): Promise<void> {
  if (Platform.OS !== 'ios' || typeof nativeModule?.clearSeekMailData !== 'function') {
    return;
  }
  try {
    await nativeModule.clearSeekMailData();
  } catch {
    // ignore
  }
}

/**
 * 尝试通过 iOS Universal Links 直接唤起已安装的原生客户端（如 GitHub、Telegram、YouTube、X、App Store 等）。
 * 若设备上未安装对应 App 或该链接不属于 Universal Link，会立即返回 `false` 而不会跳出到外部 Safari。
 */
export async function nativeOpenUniversalLink(url: string): Promise<boolean> {
  if (Platform.OS !== 'ios' || typeof nativeModule?.openUniversalLink !== 'function') {
    return false;
  }
  try {
    return Boolean(await nativeModule.openUniversalLink(url));
  } catch {
    return false;
  }
}
