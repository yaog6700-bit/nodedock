import Ionicons from '@react-native-vector-icons/ionicons';
import * as Haptics from 'expo-haptics';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { WebView, type WebViewMessageEvent } from 'react-native-webview';
import type { ShouldStartLoadRequest } from 'react-native-webview/lib/WebViewTypes';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { auth, NODESEEK_SIGNIN_URL, WEB_USER_AGENT } from '@/api';
import { SafeScreen } from '@/components/SafeScreen';
import { useAuth } from '@/store/AuthProvider';
import { useModeration } from '@/store/ModerationProvider';
import { useAppTheme } from '@/theme/ThemeProvider';
import { radius, spacing, typography } from '@/theme/tokens';
import {
  clearBridgedCookies,
  getNativeCookieHeader,
  syncWebViewCookies,
} from '@/utils/cookieBridge';
import { normalizeAvatarUrl } from '@/utils/format';
import { logger } from '@/utils/logger';
import { promptEulaConsent } from '@/utils/moderationActions';
import { toastError, toastSuccess } from '@/utils/toast';

const WEBVIEW_ORIGIN_WHITELIST = ['https://*', 'about:*', 'blob:*', 'data:*'];
const SIGNIN_WEBVIEW_SOURCE = {
  uri: NODESEEK_SIGNIN_URL,
  headers: {
    'Cache-Control': 'no-cache',
    Pragma: 'no-cache',
  },
} as const;

function isCloudflareHost(hostname: string): boolean {
  return hostname === 'challenges.cloudflare.com' || hostname.endsWith('.cloudflare.com');
}

function isNodeSeekHost(hostname: string): boolean {
  return hostname === 'nodeseek.com' || hostname.endsWith('.nodeseek.com');
}

function isAllowedSigninUrl(rawUrl: string): boolean {
  const trimmed = rawUrl.trim();
  if (!trimmed) return false;
  const lower = trimmed.toLowerCase();
  if (lower.startsWith('about:') || lower.startsWith('blob:') || lower.startsWith('data:')) {
    return true;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    if (!(isNodeSeekHost(host) || isCloudflareHost(host))) return false;
    const path = parsed.pathname.toLowerCase();
    if (path.includes('signup') || path.includes('sign-up') || path.includes('register')) {
      return false;
    }
    return true;
  } catch (err) {
    // 非法 URL 字符串直接拒绝放行（安全：fail-closed）
    logger.debug('[web-signin] Rejected unparseable URL:', rawUrl, err);
    return false;
  }
}

/**
 * 在可见 WebView 内读取 NodeSeek 已登录用户信息（优先 `window.__config__.user`，兜底 `#temp-script` 与 `.user-card`）
 */
const PROBE_NODESEEK_LOGIN_JS = `
(function() {
  try {
    var host = (window.location && window.location.hostname || '').toLowerCase();
    if (host !== 'nodeseek.com' && !host.endsWith('.nodeseek.com')) return;

    var csrfMeta = document.querySelector('meta[name="csrf-token"]');
    var csrfToken = csrfMeta ? (csrfMeta.getAttribute('content') || '') : '';

    var user = (window.__config__ && window.__config__.user) || null;
    if (!user) {
      var tempEl = document.getElementById('temp-script');
      if (tempEl && tempEl.textContent) {
        try {
          var raw = tempEl.textContent.trim();
          var jsonStr = raw.startsWith('{')
            ? raw
            : decodeURIComponent(Array.prototype.map.call(atob(raw), function(c) {
                return '%' + ('00' + c.charCodeAt(0).toString(16)).slice(-2);
              }).join(''));
          var parsed = JSON.parse(jsonStr);
          if (parsed && parsed.user) user = parsed.user;
          if (!csrfToken && parsed && parsed.csrfToken) csrfToken = parsed.csrfToken;
        } catch (_) {}
      }
    }

    if (user && (user.member_id || user.uid) && (user.member_name || user.username)) {
      var uid = Number(user.member_id || user.uid || 0);
      var username = String(user.member_name || user.username || '');
      window.ReactNativeWebView && window.ReactNativeWebView.postMessage(JSON.stringify({
        type: 'nodeseek-login',
        uid: uid,
        username: username,
        avatar: user.avatar || ('/avatar/' + uid + '.png'),
        rank: typeof user.rank === 'number' ? user.rank : undefined,
        coin: typeof user.coin === 'number' ? user.coin : undefined,
        stardust: typeof user.stardust === 'number' ? user.stardust : undefined,
        csrfToken: csrfToken || undefined
      }));
      return;
    }

    var cardNameEl = document.querySelector('#nsk-right-panel-container .user-card a.Username, .user-card a[href^="/space/"]');
    if (cardNameEl && cardNameEl.textContent && cardNameEl.textContent.trim()) {
      var href = cardNameEl.getAttribute('href') || '';
      var m = href.match(/\\/space\\/(\\d+)/);
      var cardUid = m ? Number(m[1]) : 0;
      var avatarEl = document.querySelector('.user-card img[src*="/avatar/"]');
      window.ReactNativeWebView && window.ReactNativeWebView.postMessage(JSON.stringify({
        type: 'nodeseek-login',
        uid: cardUid || undefined,
        username: cardNameEl.textContent.trim(),
        avatar: (avatarEl && avatarEl.getAttribute('src')) || (cardUid ? '/avatar/' + cardUid + '.png' : undefined),
        csrfToken: csrfToken || undefined
      }));
    }
  } catch (_) {}
})();
true;
`;

interface LoginProbePayload {
  type: 'nodeseek-login';
  uid?: number;
  username: string;
  avatar?: string;
  rank?: number;
  coin?: number;
  stardust?: number;
  csrfToken?: string;
}

interface WebViewHandle {
  injectJavaScript: (script: string) => void;
}

export default function WebSigninScreen() {
  const { colors } = useAppTheme();
  const { mode } = useLocalSearchParams<{ mode?: string }>();
  const isSwitchMode = mode === 'switch';
  const { isAuthenticated, loginWithWebSession, logout } = useAuth();
  const { eulaAccepted, acceptEula } = useModeration();
  const insets = useSafeAreaInsets();

  const webViewRef = useRef<WebViewHandle | null>(null);
  const finishingRef = useRef(false);
  const [webViewReady, setWebViewReady] = useState(() => !isSwitchMode);
  const [pageLoading, setPageLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);

  useEffect(() => {
    if (!isSwitchMode) {
      setWebViewReady(true);
      return;
    }
    let active = true;
    (async () => {
      try {
        if (isAuthenticated) {
          await logout();
        } else {
          await clearBridgedCookies('nodeseek.com');
        }
      } finally {
        if (active) {
          setWebViewReady(true);
        }
      }
    })();
    return () => {
      active = false;
    };
    // 仅在进入切换账号模式首帧执行一次旧 Cookie 与会话清理，避免新账号登录成功后再次触发清理
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isSwitchMode]);

  const finalizeSession = useCallback(
    async (payload: Omit<LoginProbePayload, 'type'>) => {
      if (finishingRef.current) return;
      finishingRef.current = true;
      setSyncing(true);

      try {
        await syncWebViewCookies('nodeseek.com');
        let cookieHeader = await getNativeCookieHeader('nodeseek.com');
        if (!/(?:^|;\s*)(?:session|smac)=/i.test(cookieHeader)) {
          await new Promise((resolve) => setTimeout(resolve, 260));
          await syncWebViewCookies('nodeseek.com');
          cookieHeader = await getNativeCookieHeader('nodeseek.com');
        }

        await loginWithWebSession({
          uid: payload.uid,
          username: payload.username,
          avatar: normalizeAvatarUrl(payload.avatar),
          once: payload.csrfToken,
          csrfToken: payload.csrfToken,
          cookie: cookieHeader || undefined,
          rank: payload.rank,
          coin: payload.coin,
          stardust: payload.stardust,
        });

        toastSuccess('登录成功', {
          message: `欢迎回来，${payload.username}`,
          iosIcon: 'checkmark.seal.fill',
        });

        if (router.canGoBack()) {
          router.back();
        } else {
          router.replace('/');
        }
      } catch (err) {
        finishingRef.current = false;
        toastError('同步登录状态失败', err instanceof Error ? err.message : '请稍后重试');
      } finally {
        setSyncing(false);
      }
    },
    [loginWithWebSession],
  );

  const handleCompleteWithConsent = useCallback(
    (payload: Omit<LoginProbePayload, 'type'>) => {
      if (finishingRef.current) return;
      if (!eulaAccepted) {
        promptEulaConsent(
          () => {
            void acceptEula().then(() => finalizeSession(payload));
          },
          () => {
            router.push({ pathname: '/legal', params: { tab: 'terms' } });
          },
        );
        return;
      }
      void finalizeSession(payload);
    },
    [acceptEula, eulaAccepted, finalizeSession],
  );

  const handleWebViewMessage = useCallback(
    (event: WebViewMessageEvent) => {
      try {
        const parsed = JSON.parse(event.nativeEvent.data) as Partial<LoginProbePayload>;
        if (parsed?.type === 'nodeseek-login' && parsed.username) {
          handleCompleteWithConsent({
            uid: parsed.uid,
            username: parsed.username,
            avatar: parsed.avatar,
            rank: parsed.rank,
            coin: parsed.coin,
            stardust: parsed.stardust,
            csrfToken: parsed.csrfToken,
          });
        }
      } catch (err) {
        // WebView 页面可能发出非 JSON 的第三方消息，忽略安全
        logger.debug('[web-signin] Ignored non-JSON WebView message:', err);
      }
    },
    [handleCompleteWithConsent],
  );

  const handleManualSync = useCallback(async () => {
    if (syncing || finishingRef.current) return;
    void Haptics.selectionAsync();
    webViewRef.current?.injectJavaScript(PROBE_NODESEEK_LOGIN_JS);

    setSyncing(true);
    try {
      await syncWebViewCookies('nodeseek.com');
      const status = await auth.sessionStatus();
      if (status.username) {
        handleCompleteWithConsent({
          uid: status.uid,
          username: status.username,
          avatar: status.avatar,
          rank: status.rank,
          coin: status.coin,
          stardust: status.stardust,
          csrfToken: status.csrfToken ?? status.once,
        });
        return;
      }
      Alert.alert(
        '尚未检测到登录状态',
        '请先在下方网页中完成 NodeSeek 登录（如出现人机验证请一并完成），登录成功后会自动返回。',
      );
    } catch (err) {
      toastError('检测失败', err instanceof Error ? err.message : '请先在页面中完成登录与验证');
    } finally {
      setSyncing(false);
    }
  }, [handleCompleteWithConsent, syncing]);

  const handleShouldStartLoad = useCallback((request: ShouldStartLoadRequest): boolean => {
    const allowed = isAllowedSigninUrl(request.url);
    if (!allowed && request.isTopFrame !== false) {
      Alert.alert('已拦截外部跳转', '登录窗口仅允许访问 NodeSeek 官方站点与安全验证服务。');
    }
    return allowed;
  }, []);

  return (
    <SafeScreen>
      <Stack.Screen
        options={{
          title: isSwitchMode ? '切换 NodeSeek 账号' : '登录 NodeSeek',
          ...(Platform.OS === 'ios'
            ? {}
            : {
                headerRight: () => (
                  <Pressable
                    hitSlop={10}
                    accessibilityRole="button"
                    accessibilityLabel="关闭登录窗口"
                    onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))}
                    style={styles.headerBtn}
                  >
                    <Ionicons name="close" size={22} color={colors.textPrimary} />
                  </Pressable>
                ),
              }),
        }}
      />
      {Platform.OS === 'ios' ? (
        <Stack.Toolbar placement="right">
          <Stack.Toolbar.Button
            icon="xmark"
            accessibilityLabel="关闭登录窗口"
            onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))}
          >
            关闭
          </Stack.Toolbar.Button>
        </Stack.Toolbar>
      ) : null}

      <View
        style={[
          styles.hintBanner,
          { backgroundColor: colors.surface2, borderColor: colors.divider },
        ]}
      >
        <Ionicons name="shield-checkmark-outline" size={18} color={colors.brand} />
        <Text style={[typography.metadata, styles.hintText, { color: colors.textSecondary }]}>
          在下方官方页面完成登录或安全验证后会自动同步并返回
        </Text>
        <Pressable
          onPress={() => void handleManualSync()}
          disabled={syncing}
          style={({ pressed }) => [
            styles.syncBtn,
            { backgroundColor: colors.brand, opacity: pressed || syncing ? 0.72 : 1 },
          ]}
        >
          {syncing ? (
            <ActivityIndicator size="small" color="#FFFFFF" />
          ) : (
            <Text style={styles.syncBtnText} maxFontSizeMultiplier={1.35}>
              同步状态
            </Text>
          )}
        </Pressable>
      </View>

      <View style={[styles.webContainer, { paddingBottom: Math.max(insets.bottom, 0) }]}>
        {webViewReady ? (
          <WebView
            ref={(instance) => {
              webViewRef.current = instance;
            }}
            source={SIGNIN_WEBVIEW_SOURCE}
            userAgent={WEB_USER_AGENT}
            originWhitelist={WEBVIEW_ORIGIN_WHITELIST}
            // CRITICAL: Never set `cacheEnabled={false}` here! On iOS `react-native-webview` (`RNCWebViewImpl.m`),
            // `cacheEnabled={false}` with `sharedCookiesEnabled` switches WKWebView to `WKWebsiteDataStore.nonPersistentDataStore()`,
            // causing all login cookies to live in an ephemeral store and get destroyed as soon as WebSigninScreen closes.
            cacheEnabled
            sharedCookiesEnabled
            thirdPartyCookiesEnabled
            javaScriptEnabled
            domStorageEnabled
            onLoadStart={() => setPageLoading(true)}
            onLoadEnd={() => {
              setPageLoading(false);
              webViewRef.current?.injectJavaScript(PROBE_NODESEEK_LOGIN_JS);
            }}
            onNavigationStateChange={() => {
              webViewRef.current?.injectJavaScript(PROBE_NODESEEK_LOGIN_JS);
            }}
            onMessage={handleWebViewMessage}
            onShouldStartLoadWithRequest={handleShouldStartLoad}
            style={styles.webview}
          />
        ) : (
          <View style={styles.preparingWrap}>
            <ActivityIndicator size="small" color={colors.brand} />
            <Text style={[typography.metadata, { color: colors.textSecondary }]}>
              正在清理旧账号会话...
            </Text>
          </View>
        )}
        {webViewReady && pageLoading ? (
          <View style={styles.loadingOverlay} pointerEvents="none">
            <ActivityIndicator size="small" color={colors.brand} />
          </View>
        ) : null}
      </View>
    </SafeScreen>
  );
}

const styles = StyleSheet.create({
  headerBtn: {
    padding: 4,
  },
  hintBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    marginHorizontal: spacing.md,
    marginVertical: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: 9,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
  },
  hintText: {
    flex: 1,
    lineHeight: 17,
  },
  syncBtn: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: radius.pill,
    minWidth: 68,
    alignItems: 'center',
    justifyContent: 'center',
  },
  syncBtnText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '600',
  },
  webContainer: {
    flex: 1,
  },
  webview: {
    flex: 1,
  },
  preparingWrap: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
  },
  loadingOverlay: {
    position: 'absolute',
    top: 12,
    right: 14,
  },
});
