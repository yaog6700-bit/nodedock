import { useEffect, useState } from 'react';
import { Platform } from 'react-native';

import { isCloudflareChallengeHtml, WEB_USER_AGENT } from '@/api/client';
import { DEFAULT_API_HOST } from '@/api/config';
import { getAnsiTerminalSource, isAnsiTerminalImageUrl } from '@/utils/ansiTerminal';
import {
  canNativeRasterizeSvg,
  canNativeRenderAnsiTerminal,
  canNativeResolveAvatar,
  getCachedNodeSeekCookieHeader,
  getNativeCookieHeader,
  getNodeSeekCookieVersion,
  nativeClearAvatarCache,
  nativeDropLocalUploadedAvatar,
  nativeRasterizeSvgToPngFile,
  nativeRenderAnsiTerminalToPngFile,
  nativeResolveAvatarUri,
  setCachedNodeSeekCookieHeader,
  subscribeNodeSeekCookieHeader,
  syncWebViewCookies,
  type NativeRasterizedSvgResult,
  type NativeRenderedAnsiTerminalResult,
} from '@/utils/cookieBridge';

export { getCachedNodeSeekCookieHeader, setCachedNodeSeekCookieHeader };

const IMAGE_ACCEPT_HEADER = 'image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8';
const NODESEEK_REFERER = `${DEFAULT_API_HOST}/`;

let inflightRefresh: Promise<string> | null = null;

const recoveredUriCache = new Map<string, string>();
const inflightRecoveryMap = new Map<string, Promise<string | null>>();
const rasterizedSvgCache = new Map<string, NativeRasterizedSvgResult>();
const inflightSvgRasterMap = new Map<string, Promise<NativeRasterizedSvgResult | null>>();
const renderedAnsiCache = new Map<string, NativeRenderedAnsiTerminalResult>();
const inflightAnsiRenderMap = new Map<string, Promise<NativeRenderedAnsiTerminalResult | null>>();
const resolvedAvatarCache = new Map<string, string>();
const inflightAvatarResolveMap = new Map<string, Promise<string | null>>();

let avatarCacheVersion = 0;
const avatarCacheListeners = new Set<() => void>();

function notifyAvatarCacheChanged(): void {
  avatarCacheVersion += 1;
  for (const listener of avatarCacheListeners) {
    listener();
  }
}

export function getAvatarCacheVersion(): number {
  return avatarCacheVersion;
}

export function useAvatarCacheVersion(): number {
  const [version, setVersion] = useState(getAvatarCacheVersion);

  useEffect(() => {
    setVersion(getAvatarCacheVersion());
    const listener = () => setVersion(getAvatarCacheVersion());
    avatarCacheListeners.add(listener);
    return () => {
      avatarCacheListeners.delete(listener);
    };
  }, []);

  return version;
}

function extractAvatarUidFromUri(rawUri?: string | null): string | null {
  if (!rawUri) return null;
  const webMatch = rawUri.match(/\/avatar\/(\d+)\.png/i);
  if (webMatch?.[1]) return webMatch[1];
  const fileMatch = rawUri.match(/avatar-(\d+)-\d+\.png/i);
  if (fileMatch?.[1]) return fileMatch[1];
  return null;
}

export function dropLocalUploadedAvatarForUri(rawUri?: string | null): void {
  if (!rawUri) return;
  let changed = false;
  if (resolvedAvatarCache.delete(rawUri)) {
    changed = true;
  }
  if (recoveredUriCache.delete(rawUri)) {
    changed = true;
  }
  inflightAvatarResolveMap.delete(rawUri);

  const uid = extractAvatarUidFromUri(rawUri);
  if (uid) {
    for (const [key, val] of resolvedAvatarCache.entries()) {
      if (val.startsWith('file:') && extractAvatarUidFromUri(key) === uid) {
        resolvedAvatarCache.delete(key);
        changed = true;
      }
    }
    for (const [key, val] of recoveredUriCache.entries()) {
      if (val.startsWith('file:') && extractAvatarUidFromUri(key) === uid) {
        recoveredUriCache.delete(key);
        changed = true;
      }
    }
  }

  void nativeDropLocalUploadedAvatar(rawUri);
  if (changed || Boolean(uid) || Boolean(rawUri)) {
    notifyAvatarCacheChanged();
  }
}

export function getCachedRenderedAnsiTerminal(
  rawUri: string,
): NativeRenderedAnsiTerminalResult | undefined {
  return renderedAnsiCache.get(rawUri);
}

export async function ensureRenderedAnsiTerminalUri(
  rawUri: string,
): Promise<NativeRenderedAnsiTerminalResult | null> {
  if (!rawUri || !isAnsiTerminalImageUrl(rawUri) || !canNativeRenderAnsiTerminal()) {
    return null;
  }
  const hit = renderedAnsiCache.get(rawUri);
  if (hit) return hit;
  const pending = inflightAnsiRenderMap.get(rawUri);
  if (pending) return pending;

  const ansi = getAnsiTerminalSource(rawUri);
  if (!ansi) return null;

  const task = (async () => {
    try {
      const res = await nativeRenderAnsiTerminalToPngFile(ansi);
      if (res && res.uri && res.width > 0 && res.height > 0) {
        renderedAnsiCache.set(rawUri, res);
        recoveredUriCache.set(rawUri, res.uri);
        return res;
      }
      return null;
    } finally {
      inflightAnsiRenderMap.delete(rawUri);
    }
  })();

  inflightAnsiRenderMap.set(rawUri, task);
  return task;
}

export function isSvgImageUrl(rawUri?: string | null): boolean {
  if (!rawUri) return false;
  if (/^data:image\/svg\+xml/i.test(rawUri)) return true;
  const clean = rawUri.split(/[?#]/)[0] ?? '';
  return /\.svg$/i.test(clean);
}

export function getCachedRasterizedSvg(rawUri: string): NativeRasterizedSvgResult | undefined {
  return rasterizedSvgCache.get(rawUri);
}

export async function ensureRasterizedSvgUri(
  rawUri: string,
): Promise<NativeRasterizedSvgResult | null> {
  if (!rawUri || !canNativeRasterizeSvg()) return null;
  const hit = rasterizedSvgCache.get(rawUri);
  if (hit) return hit;
  const pending = inflightSvgRasterMap.get(rawUri);
  if (pending) return pending;

  const task = (async () => {
    try {
      const res = await nativeRasterizeSvgToPngFile(rawUri, WEB_USER_AGENT);
      if (res && res.uri && res.width > 0 && res.height > 0) {
        rasterizedSvgCache.set(rawUri, res);
        recoveredUriCache.set(rawUri, res.uri);
        return res;
      }
      return null;
    } finally {
      inflightSvgRasterMap.delete(rawUri);
    }
  })();

  inflightSvgRasterMap.set(rawUri, task);
  return task;
}
let lastClearedVersion = 0;

function ensureRecoveryCacheFresh() {
  const currentVer = getNodeSeekCookieVersion();
  if (currentVer !== lastClearedVersion) {
    lastClearedVersion = currentVer;
    recoveredUriCache.clear();
  }
}

export async function refreshNodeSeekCookieCache(): Promise<string> {
  if (Platform.OS === 'web') return '';
  if (inflightRefresh) return inflightRefresh;

  inflightRefresh = (async () => {
    try {
      await syncWebViewCookies('nodeseek.com');
      return await getNativeCookieHeader('nodeseek.com');
    } catch {
      return getCachedNodeSeekCookieHeader();
    } finally {
      inflightRefresh = null;
    }
  })();

  return inflightRefresh;
}

export function useNodeSeekCookieVersion(): number {
  const [version, setVersion] = useState(getNodeSeekCookieVersion);

  useEffect(() => {
    setVersion(getNodeSeekCookieVersion());
    const unsubscribe = subscribeNodeSeekCookieHeader(() => {
      ensureRecoveryCacheFresh();
      setVersion(getNodeSeekCookieVersion());
    });
    if (!getCachedNodeSeekCookieHeader() && Platform.OS !== 'web') {
      void refreshNodeSeekCookieCache();
    }
    return unsubscribe;
  }, []);

  return version;
}

export function isNodeSeekDomainUrl(rawUri?: string | null): boolean {
  if (!rawUri) return false;
  try {
    const host = new URL(rawUri).hostname.toLowerCase();
    return host === 'nodeseek.com' || host.endsWith('.nodeseek.com');
  } catch {
    return rawUri.includes('nodeseek.com');
  }
}

export function isNodeSeekStickerUrl(rawUri?: string | null): boolean {
  if (!rawUri) return false;
  return /\/static\/image\/sticker\//i.test(rawUri);
}

/**
 * 判断该头像 URL 是否可能返回 NodeSeek 预置 SVG（例如 `/avatar/{uid}.png` 实际返回 `image/svg+xml`）或显式 `.svg`。
 */
export function isPotentialSvgAvatarUrl(rawUri?: string | null): boolean {
  if (!rawUri || rawUri.startsWith('file:') || rawUri.startsWith('data:')) {
    return false;
  }
  if (isSvgImageUrl(rawUri)) {
    return true;
  }
  return isNodeSeekDomainUrl(rawUri) && /\/avatar\//i.test(rawUri);
}

export function shouldPreResolveAvatarOnIos(rawUri?: string | null): boolean {
  return canNativeResolveAvatar() && isPotentialSvgAvatarUrl(rawUri);
}

export function getCachedResolvedAvatarUri(rawUri?: string | null): string | undefined {
  if (!rawUri) return undefined;
  return resolvedAvatarCache.get(rawUri);
}

export async function resolveNodeSeekAvatarUri(rawUri: string): Promise<string | null> {
  if (!rawUri || !canNativeResolveAvatar()) {
    return null;
  }
  const hit = resolvedAvatarCache.get(rawUri);
  if (hit) return hit;

  const pending = inflightAvatarResolveMap.get(rawUri);
  if (pending) return pending;

  const task = (async (): Promise<string | null> => {
    try {
      const initialCookie = getCachedNodeSeekCookieHeader();
      let res = await nativeResolveAvatarUri(rawUri, initialCookie || null, WEB_USER_AGENT);
      if (!res?.uri && !initialCookie) {
        const refreshedCookie = await refreshNodeSeekCookieCache();
        if (refreshedCookie) {
          res = await nativeResolveAvatarUri(rawUri, refreshedCookie, WEB_USER_AGENT);
        }
      }
      if (res?.uri) {
        resolvedAvatarCache.set(rawUri, res.uri);
        return res.uri;
      }
      return null;
    } finally {
      inflightAvatarResolveMap.delete(rawUri);
    }
  })();

  inflightAvatarResolveMap.set(rawUri, task);
  return task;
}

export async function clearResolvedAvatarCache(): Promise<void> {
  resolvedAvatarCache.clear();
  inflightAvatarResolveMap.clear();
  notifyAvatarCacheChanged();
  await nativeClearAvatarCache();
}

export function buildNodeSeekImageHeaders(rawUri?: string | null): Record<string, string> {
  const headers: Record<string, string> = {
    'User-Agent': WEB_USER_AGENT,
    Referer: NODESEEK_REFERER,
    Accept: IMAGE_ACCEPT_HEADER,
  };

  const cookieHeader = getCachedNodeSeekCookieHeader();
  if (cookieHeader && (!rawUri || isNodeSeekDomainUrl(rawUri))) {
    headers.Cookie = cookieHeader;
  }

  return headers;
}

export function buildNodeSeekImageSource(rawUri: string): {
  uri: string;
  headers?: Record<string, string>;
  cacheKey?: string;
} {
  if (!rawUri || rawUri.startsWith('data:') || rawUri.startsWith('file:')) {
    return { uri: rawUri };
  }
  const ansiRendered = renderedAnsiCache.get(rawUri);
  if (ansiRendered?.uri) {
    return { uri: ansiRendered.uri, cacheKey: `${rawUri}#ansi` };
  }
  const rasterized = rasterizedSvgCache.get(rawUri);
  if (rasterized?.uri) {
    return { uri: rasterized.uri, cacheKey: `${rawUri}#png-v4` };
  }
  ensureRecoveryCacheFresh();
  const recovered = recoveredUriCache.get(rawUri);
  if (recovered?.startsWith('data:') || recovered?.startsWith('file:')) {
    return { uri: recovered, cacheKey: `${rawUri}#svg-v4` };
  }
  const targetUri = recovered ?? rawUri;
  return {
    uri: targetUri,
    headers: buildNodeSeekImageHeaders(rawUri),
    cacheKey: rawUri,
  };
}

function encodeUtf8ToBase64(text: string): string {
  if (typeof TextEncoder !== 'undefined') {
    const bytes = new TextEncoder().encode(text);
    let binary = '';
    for (let i = 0; i < bytes.length; i += 1) {
      binary += String.fromCharCode(bytes[i]);
    }
    return btoa(binary);
  }
  return btoa(
    encodeURIComponent(text).replace(/%([0-9A-F]{2})/g, (_m, hex: string) =>
      String.fromCharCode(parseInt(hex, 16)),
    ),
  );
}

function clampByte(n: number): number {
  return Math.min(255, Math.max(0, Math.round(n)));
}

function clampAlpha(n: number): number {
  return Math.round(Math.min(1, Math.max(0, n)) * 1000) / 1000;
}

/**
 * 规范化 NodeSeek 默认 SVG 头像与 report.check.place 测评 SVG，
 * 消除 CoreSVG 不支持的 `<pattern>`、`rgba(...)`、`ch`/`em` 相对单位及缺失宽高属性。
 */
export function normalizeSvgMarkup(rawSvg: string): string {
  let svg = rawSvg.trim();
  const svgStart = svg.search(/<svg\b/i);
  if (svgStart > 0) {
    svg = svg.slice(svgStart);
  }

  // 0. Strip HTML comments inside <style> blocks (e.g. aha --svg `<!-- Background ANSI colors -->`)
  svg = svg.replace(/<style\b([^>]*)>([\s\S]*?)<\/style>/gi, (_m, attrs: string, css: string) => {
    return `<style${attrs}>${css.replace(/<!--[\s\S]*?-->/g, '')}</style>`;
  });

  // 1. Remove <pattern id="..."> blocks and replace url(#id) paint servers
  const patternIds: string[] = [];
  svg = svg.replace(
    /<pattern\b[^>]*\bid\s*=\s*['"]([^'"]+)['"][^>]*>[\s\S]*?<\/pattern>/gi,
    (_m, id: string) => {
      patternIds.push(id);
      return '';
    },
  );
  for (const id of patternIds) {
    const escaped = id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const paintRef = new RegExp(`\\b(fill|stroke)\\s*=\\s*(["'])url\\(#${escaped}\\)\\2`, 'gi');
    svg = svg.replace(paintRef, '$1="none"');
  }

  // 2. Convert fill="rgba(r,g,b,a)" -> fill="rgb(r,g,b)" fill-opacity="a"
  svg = svg.replace(
    /\b(fill|stroke|stop-color)\s*=\s*(["'])rgba\(\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)\s*,\s*(\d?(?:\.\d+)?)\s*\)\2/gi,
    (_m, attr: string, quote: string, r: string, g: string, b: string, a: string) => {
      const lower = attr.toLowerCase();
      const opacityAttr =
        lower === 'stroke'
          ? 'stroke-opacity'
          : lower === 'stop-color'
            ? 'stop-opacity'
            : 'fill-opacity';
      return `${attr}=${quote}rgb(${clampByte(Number(r))},${clampByte(Number(g))},${clampByte(Number(b))})${quote} ${opacityAttr}=${quote}${clampAlpha(Number(a))}${quote}`;
    },
  );

  // 3. Evaluate simple template expressions like { 10 + 20 }
  svg = svg.replace(
    /\{\s*(-?\d+(?:\.\d+)?)\s*([+\-*/])\s*(-?\d+(?:\.\d+)?)\s*\}/g,
    (_m, lhsStr: string, op: string, rhsStr: string) => {
      const lhs = Number(lhsStr);
      const rhs = Number(rhsStr);
      let val: number | null = null;
      if (op === '+') val = lhs + rhs;
      else if (op === '-') val = lhs - rhs;
      else if (op === '*') val = lhs * rhs;
      else if (op === '/' && rhs !== 0) val = lhs / rhs;
      return val !== null && Number.isFinite(val) ? String(Math.round(val * 1000) / 1000) : _m;
    },
  );

  // 4. Unquote CSS lengths (: "14px" -> : 14px)
  svg = svg.replace(/(:\s*)"(-?\d+(?:\.\d+)?(?:px|pt|em|ch|%)?)"/gi, '$1$2');

  // 5. Convert font-relative ch/em units (used by report.check.place SVGs) to px
  const fontSizeMatch = svg.match(/font-size\s*:\s*(\d+(?:\.\d+)?)px\b/i);
  const baseFontSize =
    fontSizeMatch && Number(fontSizeMatch[1]) > 0 ? Number(fontSizeMatch[1]) : 14;
  const chWidth = baseFontSize * 0.6;
  svg = svg.replace(
    /(?<![A-Za-z])(-?\d+(?:\.\d+)?)(ch|em)\b/gi,
    (_m, numStr: string, unit: string) => {
      const factor = unit.toLowerCase() === 'ch' ? chWidth : baseFontSize;
      const px = Math.round(Number(numStr) * factor * 100) / 100;
      return `${px}px`;
    },
  );

  // 6. Ensure <svg> open tag has explicit width/height if only viewBox is present
  svg = svg.replace(/<svg\b([^>]*)>/i, (openTag, attrs: string) => {
    const hasWidth = /\bwidth\s*=/i.test(attrs);
    const hasHeight = /\bheight\s*=/i.test(attrs);
    if (hasWidth && hasHeight) return openTag;
    const vbMatch = attrs.match(
      /\bviewBox\s*=\s*["']\s*-?\d+(?:\.\d+)?[\s,]+-?\d+(?:\.\d+)?[\s,]+(\d+(?:\.\d+)?)[\s,]+(\d+(?:\.\d+)?)\s*["']/i,
    );
    const w = vbMatch?.[1] ?? '128';
    const h = vbMatch?.[2] ?? '128';
    const extraW = hasWidth ? '' : ` width="${w}"`;
    const extraH = hasHeight ? '' : ` height="${h}"`;
    return `<svg${attrs}${extraW}${extraH}>`;
  });

  return svg;
}

function looksLikeSvgText(text: string): boolean {
  const head = text.slice(0, 600).trimStart();
  if (!head) return false;
  if (/^<!doctype\s+html/i.test(head) || /^<html\b/i.test(head)) return false;
  return /^<svg\b/i.test(head) || (/^<\?xml\b/i.test(head) && /<svg\b/i.test(head));
}

function probeImageTextViaXhr(uri: string): Promise<{
  status: number;
  contentType: string;
  headText: string;
  fullText: string;
}> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('GET', uri, true);
    xhr.withCredentials = true;
    xhr.timeout = 12_000;

    const headers = buildNodeSeekImageHeaders(uri);
    for (const [k, v] of Object.entries(headers)) {
      try {
        xhr.setRequestHeader(k, v);
      } catch {
        // ignore restricted headers on web
      }
    }

    xhr.onload = () => {
      const fullText = typeof xhr.responseText === 'string' ? xhr.responseText : '';
      const contentType = xhr.getResponseHeader('content-type') ?? '';
      resolve({
        status: xhr.status,
        contentType,
        headText: fullText.slice(0, 800),
        fullText,
      });
    };
    xhr.onerror = () => reject(new Error('XHR network error'));
    xhr.ontimeout = () => reject(new Error('XHR timeout'));
    xhr.send();
  });
}

/**
 * 当 `expo-image` 首次解码失败（如 `/avatar/{uid}.png` 返回未规范化 SVG，或冷启动 Cookie 尚未同步）时：
 * 1. 先同步 WebView Cookie 到原生 `HTTPCookieStorage` 并刷新缓存；
 * 2. 若返回内容是 SVG，自动做兼容性规范化并转为 `data:image/svg+xml;base64,...`；
 * 3. 若返回的是正常二进制位图（非 Cloudflare HTML），附加重试标记以新 Cookie 重新加载。
 */
export async function recoverSvgOrProtectedImageUri(rawUri: string): Promise<string | null> {
  if (!rawUri || rawUri.startsWith('data:') || rawUri.startsWith('file:')) {
    return null;
  }

  const cached = recoveredUriCache.get(rawUri);
  if (cached) return cached;

  const existing = inflightRecoveryMap.get(rawUri);
  if (existing) return existing;

  const task = (async (): Promise<string | null> => {
    try {
      await refreshNodeSeekCookieCache();
      const probed = await probeImageTextViaXhr(rawUri);
      if (probed.status < 200 || probed.status >= 300) {
        return null;
      }

      const ctLower = probed.contentType.toLowerCase();
      if (ctLower.includes('text/html') || isCloudflareChallengeHtml(probed.headText)) {
        return null;
      }

      if (ctLower.includes('svg') || looksLikeSvgText(probed.fullText)) {
        if (canNativeRasterizeSvg()) {
          const rasterized = await ensureRasterizedSvgUri(rawUri);
          if (rasterized?.uri) {
            return rasterized.uri;
          }
        }
        const normalizedSvg = normalizeSvgMarkup(probed.fullText);
        const dataUri = `data:image/svg+xml;base64,${encodeUtf8ToBase64(normalizedSvg)}`;
        recoveredUriCache.set(rawUri, dataUri);
        return dataUri;
      }

      if (ctLower.startsWith('image/')) {
        const sep = rawUri.includes('?') ? '&' : '?';
        const retried = `${rawUri}${sep}_nsr=${getNodeSeekCookieVersion() || 1}`;
        recoveredUriCache.set(rawUri, retried);
        return retried;
      }

      return null;
    } catch {
      return null;
    } finally {
      inflightRecoveryMap.delete(rawUri);
    }
  })();

  inflightRecoveryMap.set(rawUri, task);
  return task;
}
