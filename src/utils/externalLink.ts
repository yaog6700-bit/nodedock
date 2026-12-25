import { router } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import { Linking, Platform } from 'react-native';

import { nativeOpenUniversalLink } from '@/utils/cookieBridge';

export type ExternalLinkMode = 'in_app' | 'external';

let runtimeExternalLinkMode: ExternalLinkMode = 'in_app';

export function setRuntimeExternalLinkMode(mode: ExternalLinkMode): void {
  runtimeExternalLinkMode = mode;
}

export function getRuntimeExternalLinkMode(): ExternalLinkMode {
  return runtimeExternalLinkMode;
}

const ALLOWED_EXTERNAL_PROTOCOLS = new Set(['http:', 'https:']);

export function normalizeSafeExternalUrl(rawUrl: string): string | null {
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;

  const candidate = trimmed.startsWith('//') ? `https:${trimmed}` : trimmed;
  try {
    const parsed = new URL(candidate);
    if (!ALLOWED_EXTERNAL_PROTOCOLS.has(parsed.protocol.toLowerCase())) {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

function shouldUseAuthenticatedWebView(safeUrl: string): boolean {
  if (Platform.OS === 'web') return false;
  try {
    const parsed = new URL(safeUrl);
    const host = parsed.hostname.toLowerCase();
    // Only real NodeSeek / NodeImage web pages need the shared login session.
    // Image files and CDN hosts (cdn.nodeimage.com, /static/...) keep using the system browser,
    // which also works when opened from inside an RN <Modal> such as the image gallery.
    const isPageHost =
      host === 'nodeseek.com' ||
      host === 'www.nodeseek.com' ||
      host === 'nodeimage.com' ||
      host === 'www.nodeimage.com';
    if (!isPageHost) return false;
    if (/\.(png|jpe?g|gif|webp|avif|svg|bmp|ico)$/i.test(parsed.pathname)) return false;
    if (/^\/(static|avatar)\//i.test(parsed.pathname)) return false;
    return true;
  } catch {
    return false;
  }
}

export async function openExternalUrl(url: string): Promise<void> {
  const safeUrl = normalizeSafeExternalUrl(url);
  if (!safeUrl) return;

  if (runtimeExternalLinkMode === 'external') {
    try {
      await Linking.openURL(safeUrl);
      return;
    } catch {
      // Fallback to in-app browser if the system cannot handle the URL
    }
  }

  // SFSafariViewController (expo-web-browser) is isolated from the app's WKWebsiteDataStore,
  // so opening nodeseek.com or nodeimage.com in it loses the user's app login session.
  // Route NodeSeek & NodeImage pages through our shared-cookie WKWebView screen instead.
  if (shouldUseAuthenticatedWebView(safeUrl)) {
    router.push({
      pathname: '/in-app-browser',
      params: { url: safeUrl },
    });
    return;
  }

  // SFSafariViewController 初始化直开 https 链接时系统不会触发 Universal Links（导致已安装 GitHub / YouTube / X 等客户端仍被困在网页弹窗）；
  // 先用 `.universalLinksOnly: true` 尝试唤起已安装的原生 App，未命中时再无缝回退到应用内 SFSafariViewController。
  if (Platform.OS === 'ios') {
    const openedInApp = await nativeOpenUniversalLink(safeUrl);
    if (openedInApp) {
      return;
    }
  }

  try {
    await WebBrowser.openBrowserAsync(
      safeUrl,
      Platform.OS === 'ios'
        ? {
            presentationStyle: WebBrowser.WebBrowserPresentationStyle.PAGE_SHEET,
            dismissButtonStyle: 'close',
            enableBarCollapsing: true,
            controlsColor: '#1570EF',
          }
        : undefined,
    );
  } catch {
    // Ignore browser launch failures for malformed or cancelled requests
  }
}
