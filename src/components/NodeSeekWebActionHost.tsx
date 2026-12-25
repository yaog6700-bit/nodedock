import React, { useEffect, useRef, useState } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import { WebView, type WebViewMessageEvent, type WebViewNavigation } from 'react-native-webview';
import type { ShouldStartLoadRequest } from 'react-native-webview/lib/WebViewTypes';

import { WEB_USER_AGENT } from '@/api/client';
import { DEFAULT_API_HOST } from '@/api/config';
import {
  registerNodeSeekWebActionDriver,
  type WebActionBridgeResult,
  type WebActionTask,
} from '@/services/nodeseekWebActionBridge';
import { useAuth } from '@/store/AuthProvider';
import {
  ensureCookieHeaderInWebView,
  getCachedNodeSeekCookieHeader,
  syncWebViewCookies,
} from '@/utils/cookieBridge';

const WEBVIEW_ORIGIN_WHITELIST = ['https://*', 'about:*', 'blob:*', 'data:*'];

interface WebViewHandle {
  injectJavaScript: (script: string) => void;
  reload: () => void;
}

function stripHash(rawUrl: string): string {
  const idx = rawUrl.indexOf('#');
  return (idx >= 0 ? rawUrl.slice(0, idx) : rawUrl).replace(/\/+$/, '');
}

function isNodeSeekUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    const host = parsed.hostname.toLowerCase();
    return (
      parsed.protocol === 'https:' && (host === 'nodeseek.com' || host.endsWith('.nodeseek.com'))
    );
  } catch {
    return false;
  }
}

function isChallengeUrl(rawUrl: string): boolean {
  try {
    const host = new URL(rawUrl).hostname.toLowerCase();
    return host === 'challenges.cloudflare.com' || host.endsWith('.cloudflare.com');
  } catch {
    return rawUrl.includes('challenges.cloudflare.com');
  }
}

interface LoadWaiter {
  resolve: (
    result: { ok: true; url: string } | { ok: false; reason: string; message?: string },
  ) => void;
  timer: ReturnType<typeof setTimeout>;
  expectedCleanUrl?: string;
  acceptAnyNodeSeekPage?: boolean;
}

interface PendingBridgeCall {
  resolve: (res: WebActionBridgeResult) => void;
  timer: ReturnType<typeof setTimeout>;
  captureTopFrameNavigation?: boolean;
}

export function NodeSeekWebActionHost() {
  const { hasWebSession, webSession } = useAuth();
  // Never pass 'about:blank' as source.uri on iOS: RNCWebView treats non-http(s) URIs as file URLs
  // and calls WKWebView.loadFileURL, which throws NSInvalidArgumentException.
  const [targetUri, setTargetUri] = useState<string | null>(null);
  const [webViewInstanceKey, setWebViewInstanceKey] = useState(0);
  if (!hasWebSession && targetUri !== null) {
    setTargetUri(null);
  }

  useEffect(() => {
    if (Platform.OS === 'web' || !hasWebSession) return;
    void ensureCookieHeaderInWebView('nodeseek.com', webSession?.cookie);
  }, [hasWebSession, webSession?.cookie]);

  const webViewRef = useRef<WebViewHandle | null>(null);
  const webSessionCookieRef = useRef<string | undefined>(webSession?.cookie);
  const currentTargetRef = useRef<string>('');
  const loadedUrlRef = useRef<string>('');
  const isLoadingRef = useRef<boolean>(false);
  const activeWriteCountRef = useRef<number>(0);
  const loadWaitersRef = useRef<Set<LoadWaiter>>(new Set());
  const pendingCallsRef = useRef<Map<string, PendingBridgeCall>>(new Map());

  useEffect(() => {
    webSessionCookieRef.current = webSession?.cookie;
    // When the user completes `/web-signin` re-authentication, invalidate any previously loaded guest DOM
    // in the hidden WebView so the next action reloads with the fresh authenticated cookies.
    loadedUrlRef.current = '';
  }, [webSession?.cookie, webSession?.loggedInAt]);

  const settleLoadWaiters = (
    outcome: { ok: true; url: string } | { ok: false; reason: string; message?: string },
  ) => {
    const waiters = Array.from(loadWaitersRef.current);
    if (!outcome.ok) {
      loadWaitersRef.current.clear();
      for (const w of waiters) {
        clearTimeout(w.timer);
        w.resolve(outcome);
      }
      return;
    }

    const finalClean = stripHash(outcome.url);
    const activeTargetClean = currentTargetRef.current ? stripHash(currentTargetRef.current) : '';
    for (const w of waiters) {
      const matched =
        (w.acceptAnyNodeSeekPage && isNodeSeekUrl(outcome.url)) ||
        !w.expectedCleanUrl ||
        finalClean === w.expectedCleanUrl ||
        activeTargetClean === w.expectedCleanUrl;
      if (matched) {
        loadWaitersRef.current.delete(w);
        clearTimeout(w.timer);
        w.resolve(outcome);
      }
    }
  };

  useEffect(() => {
    if (Platform.OS === 'web' || !hasWebSession) {
      registerNodeSeekWebActionDriver(null);
      currentTargetRef.current = '';
      loadedUrlRef.current = '';
      isLoadingRef.current = false;
      activeWriteCountRef.current = 0;
      return;
    }

    void ensureCookieHeaderInWebView('nodeseek.com', webSessionCookieRef.current).then(() =>
      syncWebViewCookies('nodeseek.com'),
    );

    const navigateTo = (nextUrl: string, timeoutMs: number) =>
      new Promise<{ ok: true; url: string } | { ok: false; reason: string; message?: string }>(
        (resolve) => {
          if (!isNodeSeekUrl(nextUrl)) {
            resolve({ ok: false, reason: 'invalid_url', message: '无效的目标页面地址' });
            return;
          }

          const nextClean = stripHash(nextUrl);
          for (const existing of Array.from(loadWaitersRef.current)) {
            if (
              !existing.acceptAnyNodeSeekPage &&
              existing.expectedCleanUrl &&
              existing.expectedCleanUrl !== nextClean
            ) {
              loadWaitersRef.current.delete(existing);
              clearTimeout(existing.timer);
              existing.resolve({
                ok: false,
                reason: 'navigation_superseded',
                message: '页面导航已被新操作接管',
              });
            }
          }

          const timer = setTimeout(() => {
            for (const w of loadWaitersRef.current) {
              if (w.resolve === resolve) {
                loadWaitersRef.current.delete(w);
                break;
              }
            }
            resolve({
              ok: false,
              reason: 'page_load_timeout',
              message: '页面加载超时，请稍后重试',
            });
          }, timeoutMs);

          loadWaitersRef.current.add({
            resolve,
            timer,
            expectedCleanUrl: nextClean,
            acceptAnyNodeSeekPage: false,
          });
          isLoadingRef.current = true;
          loadedUrlRef.current = '';

          if (
            currentTargetRef.current &&
            stripHash(currentTargetRef.current) === stripHash(nextUrl) &&
            webViewRef.current
          ) {
            currentTargetRef.current = nextUrl;
            // 同路径刷新必须显式触发 reload()，否则当旧页面带 #楼层 hash 时仅调 location.replace 可能只触发 hashchange 而不触发 onLoadEnd，导致 isLoadingRef 卡死
            webViewRef.current.injectJavaScript(
              `if (window.location.hash) { history.replaceState(null, '', ${JSON.stringify(nextUrl)}); } window.location.reload(); true;`,
            );
          } else {
            currentTargetRef.current = nextUrl;
            setTargetUri(nextUrl);
          }
        },
      );

    registerNodeSeekWebActionDriver({
      isReady: () => true,
      prewarm: (url: string) => {
        if (!isNodeSeekUrl(url)) return;
        if (
          activeWriteCountRef.current > 0 ||
          pendingCallsRef.current.size > 0 ||
          isLoadingRef.current
        ) {
          return;
        }
        if (loadedUrlRef.current && stripHash(loadedUrlRef.current) === stripHash(url)) return;
        if (currentTargetRef.current && stripHash(currentTargetRef.current) === stripHash(url)) {
          return;
        }
        isLoadingRef.current = true;
        currentTargetRef.current = url;
        setTargetUri(url);
      },
      execute: async (task: WebActionTask): Promise<WebActionBridgeResult> => {
        const isReadOnlyShared = Boolean(task.readOnlyShared);
        if (isReadOnlyShared && activeWriteCountRef.current > 0) {
          return {
            ok: false,
            reason: 'busy_writing',
            message: '正在执行交互操作',
          };
        }
        if (!isReadOnlyShared) {
          activeWriteCountRef.current += 1;
        }
        try {
          if (task.forceReload) {
            await ensureCookieHeaderInWebView(
              'nodeseek.com',
              getCachedNodeSeekCookieHeader() || webSessionCookieRef.current,
            );
          }

          const desiredClean = stripHash(task.targetUrl);
          const loadedClean = loadedUrlRef.current ? stripHash(loadedUrlRef.current) : '';

          const canReuseCurrent =
            !task.forceReload &&
            Boolean(webViewRef.current) &&
            !isLoadingRef.current &&
            Boolean(loadedClean) &&
            (loadedClean === desiredClean ||
              (Boolean(task.reuseAnyNodeSeekPage) && isNodeSeekUrl(loadedUrlRef.current)));

          if (!canReuseCurrent) {
            let loadOutcome:
              { ok: true; url: string } | { ok: false; reason: string; message?: string };

            const canWaitOnInFlight =
              !task.forceReload &&
              isLoadingRef.current &&
              Boolean(currentTargetRef.current) &&
              (stripHash(currentTargetRef.current) === desiredClean ||
                (Boolean(task.reuseAnyNodeSeekPage) && isNodeSeekUrl(currentTargetRef.current)));

            if (canWaitOnInFlight) {
              loadOutcome = await new Promise((resolve) => {
                const timer = setTimeout(
                  () => {
                    for (const w of loadWaitersRef.current) {
                      if (w.resolve === resolve) {
                        loadWaitersRef.current.delete(w);
                        break;
                      }
                    }
                    resolve({
                      ok: false,
                      reason: 'page_load_timeout',
                      message: '页面加载超时，请稍后重试',
                    });
                  },
                  Math.min(14_000, task.timeoutMs),
                );
                loadWaitersRef.current.add({
                  resolve,
                  timer,
                  expectedCleanUrl: desiredClean,
                  acceptAnyNodeSeekPage: Boolean(task.reuseAnyNodeSeekPage),
                });
              });
            } else if (isReadOnlyShared && activeWriteCountRef.current > 0) {
              // Never let a background read-only fetch hijack top-level WebView URL while a write action is running!
              return {
                ok: false,
                reason: 'busy_writing',
                message: '正在执行交互操作',
              };
            } else {
              loadOutcome = await navigateTo(task.targetUrl, Math.min(14_000, task.timeoutMs));
            }

            if (!loadOutcome.ok) {
              return {
                ok: false,
                reason: loadOutcome.reason,
                message: loadOutcome.message,
              };
            }

            // Give ES module scripts (Vue / CodeMirror) a brief tick to mount after loadEnd
            await new Promise((r) => setTimeout(r, 220));
          }

          if (isReadOnlyShared && activeWriteCountRef.current > 0) {
            return {
              ok: false,
              reason: 'busy_writing',
              message: '正在执行交互操作',
            };
          }

          const handle = webViewRef.current;
          if (!handle) {
            return { ok: false, reason: 'webview_unavailable', message: '页面环境未就绪' };
          }

          const result = await new Promise<WebActionBridgeResult>((resolve) => {
            const timer = setTimeout(() => {
              pendingCallsRef.current.delete(task.requestId);
              resolve({
                ok: false,
                reason: 'submit_timeout',
                message: '请求响应超时，请稍后重试',
              });
            }, task.timeoutMs + 1500);

            pendingCallsRef.current.set(task.requestId, {
              resolve,
              timer,
              captureTopFrameNavigation: task.captureTopFrameNavigation,
            });
            handle.injectJavaScript(task.buildScript(task.requestId, task.timeoutMs));
          });

          if (task.invalidateAfterSuccess && result.ok) {
            loadedUrlRef.current = '';
          } else if (task.refreshAfterSuccess && result.ok && isNodeSeekUrl(task.targetUrl)) {
            currentTargetRef.current = task.targetUrl;
            loadedUrlRef.current = '';
            isLoadingRef.current = true;
            handle.injectJavaScript(
              `if (window.location.hash) { history.replaceState(null, '', ${JSON.stringify(task.targetUrl)}); } window.location.reload(); true;`,
            );
          }

          return result;
        } finally {
          if (!isReadOnlyShared) {
            activeWriteCountRef.current = Math.max(0, activeWriteCountRef.current - 1);
          }
        }
      },
    });

    const pendingCalls = pendingCallsRef.current;
    return () => {
      registerNodeSeekWebActionDriver(null);
      settleLoadWaiters({ ok: false, reason: 'unmounted' });
      for (const call of pendingCalls.values()) {
        clearTimeout(call.timer);
        call.resolve({ ok: false, reason: 'unmounted' });
      }
      pendingCalls.clear();
    };
  }, [hasWebSession]);

  if (Platform.OS === 'web' || !hasWebSession || !targetUri || !isNodeSeekUrl(targetUri)) {
    return null;
  }

  const handleShouldStartLoad = (request: ShouldStartLoadRequest): boolean => {
    const url = (request.url || '').trim();
    if (!url) return false;
    const lower = url.toLowerCase();
    if (lower.startsWith('about:') || lower.startsWith('blob:') || lower.startsWith('data:')) {
      return true;
    }

    if (isChallengeUrl(url)) {
      isLoadingRef.current = false;
      settleLoadWaiters({
        ok: false,
        reason: 'challenge_required',
        message: '需要完成安全验证，请在登录页面完成验证后重试',
      });
      return false;
    }

    if (request.isTopFrame === false) {
      return isNodeSeekUrl(url);
    }

    // If an active bridge script clicked "编辑" and the page wants to open a dedicated edit route
    // (e.g. /new-discussion?...), capture that URL so Stage 2 can drive the edit page.
    // Ordinary navigations (reloads, hash/query changes after saving) are NOT treated as edit pages.
    const looksLikeEditRoute = (rawUrl: string): boolean => {
      try {
        const parsed = new URL(rawUrl);
        if (/^\/post-\d+/i.test(parsed.pathname)) return false;
        return /\/new-discussion|\/edit/i.test(parsed.pathname) || /[?&]edit/i.test(parsed.search);
      } catch {
        return false;
      }
    };

    if (isNodeSeekUrl(url) && pendingCallsRef.current.size > 0 && looksLikeEditRoute(url)) {
      const currentClean = stripHash(loadedUrlRef.current || currentTargetRef.current);
      const nextClean = stripHash(url);
      if (currentClean && nextClean && currentClean !== nextClean) {
        for (const [reqId, pending] of pendingCallsRef.current.entries()) {
          if (pending.captureTopFrameNavigation) {
            clearTimeout(pending.timer);
            pendingCallsRef.current.delete(reqId);
            pending.resolve({
              ok: true,
              reason: 'follow_edit_url',
              data: { editUrl: url },
            });
            return false;
          }
        }
      }
    }

    return isNodeSeekUrl(url);
  };

  const handleNavigationStateChange = (navState: WebViewNavigation) => {
    if (!navState.loading && navState.url && isNodeSeekUrl(navState.url)) {
      loadedUrlRef.current = navState.url;
    }
  };

  const handleLoadEnd = (event: { nativeEvent: { url?: string } }) => {
    const finalUrl = event.nativeEvent.url || currentTargetRef.current;
    isLoadingRef.current = false;
    if (finalUrl && isNodeSeekUrl(finalUrl)) {
      loadedUrlRef.current = finalUrl;
    }
    if (finalUrl && isChallengeUrl(finalUrl)) {
      settleLoadWaiters({
        ok: false,
        reason: 'challenge_required',
        message: '需要完成安全验证，请在登录页面完成验证后重试',
      });
      return;
    }
    settleLoadWaiters({ ok: true, url: finalUrl || DEFAULT_API_HOST });
  };

  const handleError = () => {
    isLoadingRef.current = false;
    loadedUrlRef.current = '';
    settleLoadWaiters({
      ok: false,
      reason: 'network_error',
      message: '页面加载失败，请检查网络连接',
    });
  };

  // iOS 在后台或内存紧张时会回收离屏 WKWebView 的 WebContent 进程；
  // 必须清理旧存活状态并递增 key 重建实例，否则后续注入脚本会一直落入死进程超时直到重启 App。
  const handleProcessTerminated = () => {
    isLoadingRef.current = false;
    loadedUrlRef.current = '';
    currentTargetRef.current = '';
    settleLoadWaiters({
      ok: false,
      reason: 'process_terminated',
      message: '页面进程已重置，正在自动恢复',
    });
    const pending = Array.from(pendingCallsRef.current.values());
    pendingCallsRef.current.clear();
    for (const call of pending) {
      clearTimeout(call.timer);
      call.resolve({
        ok: false,
        reason: 'process_terminated',
        message: '页面进程已重置，请重试',
      });
    }
    setWebViewInstanceKey((k) => k + 1);
    void ensureCookieHeaderInWebView(
      'nodeseek.com',
      getCachedNodeSeekCookieHeader() || webSessionCookieRef.current,
    );
  };

  const handleMessage = (event: WebViewMessageEvent) => {
    const raw = event.nativeEvent.data;
    if (!raw) return;
    try {
      const parsed = JSON.parse(raw) as {
        __nsBridge?: boolean;
        requestId?: string;
        payload?: WebActionBridgeResult;
      };
      if (!parsed?.__nsBridge || !parsed.requestId) return;
      const pending = pendingCallsRef.current.get(parsed.requestId);
      if (!pending) return;
      clearTimeout(pending.timer);
      pendingCallsRef.current.delete(parsed.requestId);
      pending.resolve(parsed.payload ?? { ok: false, reason: 'empty_payload' });
    } catch {
      // ignore unrelated messages
    }
  };

  return (
    <View pointerEvents="none" accessible={false} style={styles.offscreenHost}>
      <WebView
        key={`ns-action-wv-${webViewInstanceKey}`}
        ref={(instance) => {
          webViewRef.current = instance as unknown as WebViewHandle | null;
        }}
        source={{ uri: targetUri }}
        userAgent={WEB_USER_AGENT}
        originWhitelist={WEBVIEW_ORIGIN_WHITELIST}
        sharedCookiesEnabled
        thirdPartyCookiesEnabled={false}
        javaScriptEnabled
        domStorageEnabled
        setSupportMultipleWindows={false}
        onShouldStartLoadWithRequest={handleShouldStartLoad}
        onNavigationStateChange={handleNavigationStateChange}
        onLoadEnd={handleLoadEnd}
        onError={handleError}
        onContentProcessDidTerminate={handleProcessTerminated}
        onRenderProcessGone={handleProcessTerminated}
        onMessage={handleMessage}
        style={styles.webview}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  offscreenHost: {
    position: 'absolute',
    left: -9999,
    top: -9999,
    width: 390,
    height: 844,
    opacity: 0.01,
    overflow: 'hidden',
  },
  webview: {
    width: 390,
    height: 844,
  },
});
