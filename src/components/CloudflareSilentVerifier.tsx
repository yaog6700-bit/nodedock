import React, { useEffect, useRef, useState } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import { WebView, type WebViewMessageEvent } from 'react-native-webview';

import { getWebSession, WEB_USER_AGENT } from '@/api/client';
import { DEFAULT_API_HOST } from '@/api/config';
import {
  registerSilentVerifier,
  type SilentVerifyOutcome,
} from '@/services/cloudflareSilentVerify';
import { ensureCookieHeaderInWebView, syncWebViewCookies } from '@/utils/cookieBridge';

const VERIFY_TIMEOUT_MS = 15_000;
const VERIFY_ORIGIN_WHITELIST = ['https://*'];

/**
 * 页面里每 600ms 检查一次：出现 NodeSeek 正文结构就说明验证已通过。
 * 只读 DOM，不点击、不填写任何东西。
 */
const PROBE_SCRIPT = `
(function () {
  if (window.__nsSilentProbe) return true;
  window.__nsSilentProbe = true;
  var started = Date.now();
  function done(ok) {
    try { window.ReactNativeWebView.postMessage(JSON.stringify({ __nsSilentVerify: true, ok: ok })); } catch (e) {}
  }
  function check() {
    var html = document.documentElement ? document.documentElement.innerHTML : '';
    var passed = html.indexOf('id="nsk-body"') >= 0 || html.indexOf('class="post-list"') >= 0 || html.indexOf('id="temp-script"') >= 0;
    if (passed) { done(true); return; }
    if (Date.now() - started > ${VERIFY_TIMEOUT_MS - 1000}) { done(false); return; }
    setTimeout(check, 600);
  }
  check();
  return true;
})();
true;
`;

function isAllowedHost(rawUrl: string): boolean {
  try {
    const host = new URL(rawUrl).hostname.toLowerCase();
    return (
      host === 'nodeseek.com' ||
      host.endsWith('.nodeseek.com') ||
      host === 'challenges.cloudflare.com'
    );
  } catch {
    return false;
  }
}

/**
 * 隐藏的验证页：平时不渲染 WebView，只有 trySilentCloudflareVerify 触发时才挂载一次，
 * 结束（通过、失败、超时）后立刻卸载。必须挂在界面树里，WKWebView 才会正常执行脚本。
 */
export function CloudflareSilentVerifier() {
  const [session, setSession] = useState<number | null>(null);
  const resolverRef = useRef<((outcome: SilentVerifyOutcome) => void) | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const finishRef = useRef<((outcome: SilentVerifyOutcome) => void) | null>(null);

  useEffect(() => {
    if (Platform.OS === 'web') return;
    let mounted = true;
    const finish = (outcome: SilentVerifyOutcome) => {
      if (timerRef.current) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
      const resolve = resolverRef.current;
      resolverRef.current = null;
      if (mounted) {
        setSession(null);
      }
      if (!resolve) return;
      if (outcome === 'passed') {
        // 把 WebView 拿到的 cf_clearance 同步给原生请求
        void syncWebViewCookies('nodeseek.com')
          .catch(() => 0)
          .then(() => resolve('passed'));
      } else {
        resolve(outcome);
      }
    };
    finishRef.current = finish;
    registerSilentVerifier(
      () =>
        new Promise<SilentVerifyOutcome>((resolve) => {
          void ensureCookieHeaderInWebView('nodeseek.com', getWebSession()?.cookie).finally(() => {
            if (!mounted) {
              resolve('unavailable');
              return;
            }
            resolverRef.current = resolve;
            timerRef.current = setTimeout(() => finish('timeout'), VERIFY_TIMEOUT_MS);
            setSession(Date.now());
          });
        }),
    );
    return () => {
      mounted = false;
      registerSilentVerifier(null);
      finishRef.current = null;
      if (timerRef.current) clearTimeout(timerRef.current);
      resolverRef.current?.('unavailable');
      resolverRef.current = null;
    };
  }, []);

  const handleMessage = (event: WebViewMessageEvent) => {
    try {
      const parsed = JSON.parse(event.nativeEvent.data) as {
        __nsSilentVerify?: boolean;
        ok?: boolean;
      };
      if (!parsed.__nsSilentVerify) return;
      finishRef.current?.(parsed.ok ? 'passed' : 'failed');
    } catch {
      // 忽略页面自己的消息
    }
  };

  if (session === null || Platform.OS === 'web') return null;

  return (
    <View pointerEvents="none" accessible={false} style={styles.host}>
      <WebView
        key={session}
        source={{ uri: `${DEFAULT_API_HOST}/` }}
        userAgent={WEB_USER_AGENT}
        originWhitelist={VERIFY_ORIGIN_WHITELIST}
        sharedCookiesEnabled
        thirdPartyCookiesEnabled
        javaScriptEnabled
        domStorageEnabled
        setSupportMultipleWindows={false}
        injectedJavaScript={PROBE_SCRIPT}
        onShouldStartLoadWithRequest={(request) => isAllowedHost(request.url || '')}
        onMessage={handleMessage}
        onError={() => finishRef.current?.('failed')}
        style={styles.webview}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  host: {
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
