import { NativeModules, Platform, TurboModuleRegistry } from 'react-native';

import { DEFAULT_API_HOST, NODESEEK_RSS_URL, type ApiHost } from '@/api/config';
import type { RateLimitInfo, WebSession } from '@/api/types';
import {
  clearBridgedCookies,
  getNativeCookieHeader,
  syncWebViewCookies,
} from '@/utils/cookieBridge';
import { trySilentCloudflareVerify } from '@/services/cloudflareSilentVerify';
import { logger } from '@/utils/logger';

interface NativeNetworkingModule {
  clearCookies?: (callback: (cleared: boolean) => void) => void;
}

function getNativeNetworkingModule(): NativeNetworkingModule | null {
  try {
    const turbo = TurboModuleRegistry.get('Networking') as NativeNetworkingModule | null;
    if (turbo && typeof turbo.clearCookies === 'function') {
      return turbo;
    }
  } catch {
    // fall back to NativeModules
  }
  const legacy = (NativeModules as { Networking?: NativeNetworkingModule } | undefined)?.Networking;
  if (legacy && typeof legacy.clearCookies === 'function') {
    return legacy;
  }
  return null;
}

export async function clearNativeCookies(): Promise<void> {
  if (Platform.OS === 'web') return;

  await clearBridgedCookies('nodeseek.com');

  const networking = getNativeNetworkingModule();
  if (typeof networking?.clearCookies === 'function') {
    await new Promise<void>((resolve) => {
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve();
      };
      const timer = setTimeout(done, 1200);
      try {
        networking.clearCookies?.(() => done());
      } catch {
        done();
      }
    });
  }
}

export type ApiErrorCode =
  'UNAUTHORIZED' | 'RATE_LIMITED' | 'API_ERROR' | 'NETWORK_ERROR' | 'CHALLENGE_REQUIRED';

export class NodeSeekApiError extends Error {
  status: number;
  code: ApiErrorCode;

  constructor(message: string, status: number, code: ApiErrorCode) {
    super(message);
    this.name = 'NodeSeekApiError';
    this.status = status;
    this.code = code;
  }
}

export interface ObservedNodeSeekAccount {
  uid: number;
  username: string;
  avatar?: string;
  rank?: number;
  coin?: number;
  stardust?: number;
  csrfToken?: string;
  unreadCount?: number;
}

interface ClientRuntimeConfig {
  webSession: WebSession | null;
  webSessionExpired?: boolean;
  host: ApiHost;
  csrfToken: string | null;
  onRateLimit?: (info: RateLimitInfo) => void;
  onAccountObserved?: (account: ObservedNodeSeekAccount) => void;
  onWebSessionExpired?: () => void;
  onWebSessionActive?: () => void;
}

const runtimeConfig: ClientRuntimeConfig = {
  webSession: null,
  webSessionExpired: false,
  host: DEFAULT_API_HOST,
  csrfToken: null,
};

let prefetchBlockedUntil = 0;
const PREFETCH_COOLDOWN_MS = 60_000;
const GET_MICRO_CACHE_TTL_MS = 4_000;
const inflightWebGetMap = new Map<string, Promise<WebRequestResult>>();
const recentWebGetCache = new Map<string, { expiresAt: number; result: WebRequestResult }>();

export function clearWebGetMicroCache(): void {
  inflightWebGetMap.clear();
  recentWebGetCache.clear();
}

export function canPrefetchFeed(): boolean {
  return Date.now() >= prefetchBlockedUntil;
}

export function configureApiClient(next: Partial<ClientRuntimeConfig>) {
  if ('webSession' in next) {
    clearWebGetMicroCache();
  }
  Object.assign(runtimeConfig, next);
  if ('webSession' in next && next.webSessionExpired === undefined) {
    runtimeConfig.webSessionExpired = false;
  }
  if (next.webSession?.csrfToken) {
    runtimeConfig.csrfToken = next.webSession.csrfToken;
  } else if (next.webSession?.once) {
    runtimeConfig.csrfToken = next.webSession.once;
  }
}

export function setCsrfToken(token: string | null | undefined) {
  if (token && token.trim()) {
    runtimeConfig.csrfToken = token.trim();
    if (runtimeConfig.webSession) {
      runtimeConfig.webSession = {
        ...runtimeConfig.webSession,
        csrfToken: token.trim(),
        once: token.trim(),
      };
    }
  }
}

export function getCsrfToken(): string | null {
  return (
    runtimeConfig.csrfToken ??
    runtimeConfig.webSession?.csrfToken ??
    runtimeConfig.webSession?.once ??
    null
  );
}

export function notifyAccountObserved(account: ObservedNodeSeekAccount) {
  if (account.csrfToken) {
    setCsrfToken(account.csrfToken);
  }
  if (runtimeConfig.webSession && runtimeConfig.webSession.username) {
    const expectedName = runtimeConfig.webSession.username.trim().toLowerCase();
    const observedName = account.username?.trim().toLowerCase();
    if (
      (observedName && observedName === expectedName) ||
      (account.uid > 0 && runtimeConfig.webSession.uid === account.uid)
    ) {
      notifyWebSessionActive();
    }
    runtimeConfig.webSession = {
      ...runtimeConfig.webSession,
      uid: account.uid || runtimeConfig.webSession.uid,
      username: account.username || runtimeConfig.webSession.username,
      avatar: account.avatar ?? runtimeConfig.webSession.avatar,
      rank: account.rank ?? runtimeConfig.webSession.rank,
      coin: account.coin ?? runtimeConfig.webSession.coin,
      stardust: account.stardust ?? runtimeConfig.webSession.stardust,
    };
  }
  runtimeConfig.onAccountObserved?.(account);
}

export function getWebSession(): WebSession | null {
  return runtimeConfig.webSession;
}

export function hasWebSession(): boolean {
  return Boolean(runtimeConfig.webSession?.username);
}

export function isWebSessionExpired(): boolean {
  return hasWebSession() && Boolean(runtimeConfig.webSessionExpired);
}

export function notifyWebSessionExpired(): void {
  if (hasWebSession() && !runtimeConfig.webSessionExpired) {
    runtimeConfig.webSessionExpired = true;
    runtimeConfig.onWebSessionExpired?.();
  }
}

export function notifyWebSessionActive(): void {
  if (hasWebSession() && runtimeConfig.webSessionExpired) {
    runtimeConfig.webSessionExpired = false;
    runtimeConfig.onWebSessionActive?.();
  }
}

export function getApiHost(): ApiHost {
  return runtimeConfig.host;
}

const DEFAULT_TIMEOUT_MS = 12_000;

/**
 * 与 WebView 完全保持一致的移动端 Safari User-Agent（参考 nodeseek-main WebRequestFingerprint.swift），
 * 确保 Cloudflare `cf_clearance` 与会话 Cookie 指纹一致。
 */
export const WEB_USER_AGENT =
  Platform.OS === 'android'
    ? 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36'
    : 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';

function createAbortError(): Error {
  const err = new Error('The operation was aborted.');
  err.name = 'AbortError';
  return err;
}

export function isAbortError(err: unknown): boolean {
  return err instanceof Error && err.name === 'AbortError';
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  signal?: AbortSignal,
): Promise<Response> {
  if (signal?.aborted) {
    throw createAbortError();
  }

  const controller = new AbortController();
  let timedOut = false;
  const onExternalAbort = () => {
    controller.abort();
  };
  signal?.addEventListener('abort', onExternalAbort, { once: true });

  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } catch (err) {
    if (signal?.aborted || (!timedOut && isAbortError(err))) {
      throw createAbortError();
    }
    if (timedOut && isAbortError(err)) {
      throw new NodeSeekApiError(
        `请求超时（${Math.round(timeoutMs / 1000)}s），请检查网络连接后重试`,
        0,
        'NETWORK_ERROR',
      );
    }
    throw err;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onExternalAbort);
  }
}

export function containsUsableNodeSeekHtml(html: string): boolean {
  return (
    html.includes('id="nsk-body"') ||
    html.includes("id='nsk-body'") ||
    html.includes('class="post-list"') ||
    html.includes('class="nsk-post"') ||
    html.includes('class="post-content"') ||
    html.includes('class="comments"') ||
    html.includes('id="temp-script"')
  );
}

export function isCloudflareChallengeHtml(
  html: string,
  cfMitigatedHeader?: string | null,
): boolean {
  if (containsUsableNodeSeekHtml(html)) {
    return false;
  }
  if (cfMitigatedHeader && cfMitigatedHeader.toLowerCase() === 'challenge') {
    return true;
  }
  return (
    html.includes('cf-browser-verification') ||
    html.includes('challenge-platform') ||
    html.includes('_cf_chl_opt') ||
    /<title>\s*(?:Just a moment|请稍候|Attention Required)/i.test(html)
  );
}

export function extractCsrfTokenFromHtml(html: string): string | null {
  const metaMatch =
    html.match(/<meta[^>]+name=["']csrf-token["'][^>]+content=["']([^"']+)["']/i) ??
    html.match(/<meta[^>]+content=["']([^"']+)["'][^>]+name=["']csrf-token["']/i);
  if (metaMatch?.[1]?.trim()) {
    return metaMatch[1].trim();
  }
  const scriptMatch = html.match(/["']csrfToken["']\s*:\s*["']([^"']+)["']/i);
  if (scriptMatch?.[1]?.trim()) {
    return scriptMatch[1].trim();
  }
  return null;
}

interface NativeXhrResponse<T> {
  status: number;
  url: string;
  contentType: string;
  cfMitigated: string | null;
  data: T;
}

function nativeXhrRequest<T extends string | Blob>(options: {
  url: string;
  method: 'GET' | 'POST' | 'DELETE';
  headers: Record<string, string>;
  body?: string | FormData;
  responseType: 'text' | 'blob';
  timeoutMs?: number;
  signal?: AbortSignal;
}): Promise<NativeXhrResponse<T>> {
  if (options.signal?.aborted) {
    return Promise.reject(createAbortError());
  }

  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  return new Promise<NativeXhrResponse<T>>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    let settled = false;

    const cleanup = () => {
      options.signal?.removeEventListener('abort', onAbort);
    };

    const onAbort = () => {
      if (settled) return;
      settled = true;
      cleanup();
      xhr.abort();
      reject(createAbortError());
    };

    options.signal?.addEventListener('abort', onAbort, { once: true });

    xhr.open(options.method, options.url, true);
    xhr.withCredentials = true;
    xhr.timeout = timeoutMs;
    if (options.responseType === 'blob') {
      xhr.responseType = 'blob';
    }

    for (const [key, value] of Object.entries(options.headers)) {
      if (value !== undefined) {
        xhr.setRequestHeader(key, value);
      }
    }

    xhr.onload = () => {
      if (settled) return;
      settled = true;
      cleanup();
      const contentType = xhr.getResponseHeader('content-type') ?? '';
      const cfMitigated = xhr.getResponseHeader('cf-mitigated');
      const finalUrl = xhr.responseURL || options.url;
      const data = (options.responseType === 'blob' ? xhr.response : (xhr.responseText ?? '')) as T;
      resolve({
        status: xhr.status,
        url: finalUrl,
        contentType,
        cfMitigated,
        data,
      });
    };

    xhr.onabort = () => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(createAbortError());
    };

    xhr.ontimeout = () => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(
        new NodeSeekApiError(
          `请求超时（${Math.round(timeoutMs / 1000)}s），请检查网络连接后重试`,
          0,
          'NETWORK_ERROR',
        ),
      );
    };

    xhr.onerror = () => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new NodeSeekApiError('网络请求失败，请检查网络连接', 0, 'NETWORK_ERROR'));
    };

    xhr.send(options.body ?? null);
  });
}

export function isTrustedNodeSeekUrl(rawUrl: string): boolean {
  if (!rawUrl || typeof rawUrl !== 'string') return false;
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return false;
    const hostname = parsed.hostname.toLowerCase();
    return hostname === 'nodeseek.com' || hostname.endsWith('.nodeseek.com');
  } catch {
    return false;
  }
}

function resolveTrustedOrigin(candidate?: string): string {
  if (!candidate) return runtimeConfig.host;
  if (isTrustedNodeSeekUrl(candidate)) {
    try {
      return new URL(candidate).origin;
    } catch {
      // ignore
    }
  }
  return runtimeConfig.host;
}

async function resolveCookieHeader(skipStoredCookie?: boolean): Promise<string | undefined> {
  if (skipStoredCookie || Platform.OS === 'web') return undefined;
  await syncWebViewCookies('nodeseek.com');
  const bridged = await getNativeCookieHeader('nodeseek.com');
  if (bridged) {
    return bridged;
  }
  const stored = runtimeConfig.webSession?.cookie;
  return stored && stored.trim() ? stored.trim() : undefined;
}

export interface WebRequestOptions {
  method?: 'GET' | 'POST';
  formBody?: Record<string, string>;
  jsonBody?: unknown;
  refererPath?: string;
  isAjax?: boolean;
  includeOrigin?: boolean;
  skipStoredCookie?: boolean;
  timeoutMs?: number;
  hostOverride?: string;
  signal?: AbortSignal;
  noCache?: boolean;
}

export interface WebRequestResult {
  html: string;
  finalOrigin: string;
}

/**
 * GET 请求遇到 Cloudflare 验证时，先尝试后台静默验证一次，通过后自动重试原请求；
 * POST 等写操作不自动重放，失败仍按原流程提示。
 */
async function withSilentChallengeRetry<T>(
  method: string,
  label: string,
  run: () => Promise<T>,
): Promise<T> {
  try {
    return await run();
  } catch (err) {
    if (
      method !== 'GET' ||
      !(err instanceof NodeSeekApiError) ||
      err.code !== 'CHALLENGE_REQUIRED'
    ) {
      throw err;
    }
    const passed = await trySilentCloudflareVerify(label);
    if (!passed) throw err;
    return run();
  }
}

type WebViewTextFetcher = (
  url: string,
  accept: string,
  timeoutMs: number,
) => Promise<{ status: number; text: string; url: string } | null>;

let webViewTextFetcher: WebViewTextFetcher | null = null;

/** 由 NodeSeekWebActionHost 挂载后注册：原生 GET 被验证拦下时，借用已通过验证的 WebView 同源读取一次。 */
export function registerWebViewTextFetcher(fetcher: WebViewTextFetcher | null): void {
  webViewTextFetcher = fetcher;
}

function resolveRequestUrl(path: string, hostOverride?: string): string {
  const origin = resolveTrustedOrigin(hostOverride);
  return /^https?:\/\//i.test(path) ? path : `${origin}${path.startsWith('/') ? '' : '/'}${path}`;
}

/**
 * 只读兖底：GET 请求在静默验证之后仍被 Cloudflare 拦下时，改由隐藏 WebView 同源 fetch。
 * 真机上 WebView 与原生请求的出口 IP / 连接指纹可能不同，WebView 拿到的 cf_clearance
 * 原生请求用不上；让同一个 WebView 自己去读，就不会反复要求验证。
 */
async function readViaWebView(
  url: string,
  accept: string,
  timeoutMs?: number,
): Promise<{ status: number; text: string; url: string } | null> {
  if (Platform.OS === 'web' || !webViewTextFetcher || !isTrustedNodeSeekUrl(url)) {
    return null;
  }
  try {
    const res = await webViewTextFetcher(url, accept, Math.max(timeoutMs ?? 15_000, 12_000));
    if (!res || res.status === 429 || isCloudflareChallengeHtml(res.text, null)) return null;
    return res;
  } catch {
    return null;
  }
}

/**
 * 原生请求一旦被验证拦下、且 WebView 读取成功，就在一段时间内让读请求直接走 WebView，
 * 省掉「原生被拦 → 静默验证等待 → 再走 WebView」的往返；到期后重新试一次原生请求。
 */
const PREFER_WEBVIEW_READS_MS = 10 * 60 * 1000;
let preferWebViewReadsUntil = 0;

async function runGetWithWebViewRoute<T>(
  label: string,
  runNative: () => Promise<T>,
  runViaWebView: () => Promise<T | null>,
): Promise<T> {
  if (webViewTextFetcher && Date.now() < preferWebViewReadsUntil) {
    const fast = await runViaWebView();
    if (fast !== null) return fast;
  }
  try {
    return await runNative();
  } catch (err) {
    if (!(err instanceof NodeSeekApiError) || err.code !== 'CHALLENGE_REQUIRED') throw err;
    if (webViewTextFetcher) {
      const viaWebView = await runViaWebView();
      if (viaWebView !== null) {
        preferWebViewReadsUntil = Date.now() + PREFER_WEBVIEW_READS_MS;
        return viaWebView;
      }
    }
    const passed = await trySilentCloudflareVerify(label);
    if (!passed) throw err;
    return runNative();
  }
}

async function requestWebGetWithFallback(
  path: string,
  options: WebRequestOptions,
): Promise<WebRequestResult> {
  const url = resolveRequestUrl(path, options.hostOverride);
  const accept = options.isAjax
    ? 'application/json, text/plain, */*'
    : 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8';
  return runGetWithWebViewRoute(
    path,
    () => requestWebWithMetaOnce(path, options),
    async () => {
      const viaWebView = await readViaWebView(url, accept, options.timeoutMs);
      if (!viaWebView || viaWebView.status < 200 || viaWebView.status >= 300) return null;
      const csrf = extractCsrfTokenFromHtml(viaWebView.text);
      if (csrf) setCsrfToken(csrf);
      markGuestPageIfSessionLost(viaWebView.text);
      return {
        html: viaWebView.text,
        finalOrigin: resolveTrustedOrigin(viaWebView.url || url),
      };
    },
  );
}

/** 已登录状态下却拿到游客版帖子页（「登录或者注册后评论」），说明网页登录已失效。 */
function markGuestPageIfSessionLost(html: string): void {
  if (!hasWebSession()) return;
  if (!/class="login-notes"[\s\S]{0,200}signIn\.html/i.test(html)) return;
  // 若 SSR `#temp-script` 中仍携带当前已登录用户（例如帖子正文中恰好引用了 login-notes HTML 片段），不误判为掉线
  if (/"member_id"\s*:\s*[1-9]\d*/.test(html)) return;
  notifyWebSessionExpired();
}

export async function requestWebWithMeta(
  path: string,
  options: WebRequestOptions = {},
): Promise<WebRequestResult> {
  const method = options.method ?? 'GET';
  if (method !== 'GET') {
    clearWebGetMicroCache();
    return withSilentChallengeRetry(method, path, () => requestWebWithMetaOnce(path, options));
  }

  const canCoalesce = !options.noCache && !options.isAjax && !options.skipStoredCookie;
  if (!canCoalesce) {
    return requestWebGetWithFallback(path, options);
  }

  if (options.signal?.aborted) {
    throw createAbortError();
  }

  const origin = resolveTrustedOrigin(options.hostOverride);
  const isAbsoluteUrl = /^https?:\/\//i.test(path);
  const cacheKey = `${runtimeConfig.webSession?.username ?? 'anon'}::${
    isAbsoluteUrl ? path : `${origin}${path.startsWith('/') ? '' : '/'}${path}`
  }`;

  const now = Date.now();
  const hit = recentWebGetCache.get(cacheKey);
  if (hit && hit.expiresAt > now) {
    return hit.result;
  }

  let shared = inflightWebGetMap.get(cacheKey);
  if (!shared) {
    // 合并请求不绑定单个调用方的 signal，防止一个组件卸载把共享同次请求的其他组件一并 abort
    const sharedOptions: WebRequestOptions = { ...options, signal: undefined };
    shared = requestWebGetWithFallback(path, sharedOptions)
      .then((res) => {
        recentWebGetCache.set(cacheKey, {
          expiresAt: Date.now() + GET_MICRO_CACHE_TTL_MS,
          result: res,
        });
        return res;
      })
      .finally(() => {
        inflightWebGetMap.delete(cacheKey);
      });
    inflightWebGetMap.set(cacheKey, shared);
  }

  if (!options.signal) {
    return shared;
  }

  return new Promise<WebRequestResult>((resolve, reject) => {
    const sig = options.signal!;
    if (sig.aborted) {
      reject(createAbortError());
      return;
    }
    const onAbort = () => {
      reject(createAbortError());
    };
    sig.addEventListener('abort', onAbort, { once: true });
    shared!.then(
      (res) => {
        sig.removeEventListener('abort', onAbort);
        resolve(res);
      },
      (err) => {
        sig.removeEventListener('abort', onAbort);
        reject(err);
      },
    );
  });
}

async function requestWebWithMetaOnce(
  path: string,
  options: WebRequestOptions = {},
): Promise<WebRequestResult> {
  const origin = resolveTrustedOrigin(options.hostOverride);
  const isAbsoluteUrl = /^https?:\/\//i.test(path);
  if (isAbsoluteUrl && !isTrustedNodeSeekUrl(path)) {
    throw new NodeSeekApiError('不允许请求非受信任域名', 400, 'API_ERROR');
  }
  const url = isAbsoluteUrl ? path : `${origin}${path.startsWith('/') ? '' : '/'}${path}`;
  const isTrustedTarget = isTrustedNodeSeekUrl(url);
  const method = options.method ?? 'GET';
  const headers: Record<string, string> = {
    Accept: options.isAjax
      ? 'application/json, text/plain, */*'
      : 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    'Accept-Language': 'zh-CN,zh-Hans;q=0.9,en-US;q=0.8,en;q=0.7',
    'User-Agent': WEB_USER_AGENT,
    Referer: `${origin}${options.refererPath ?? (path.startsWith('/') ? path : '/')}`,
  };

  if (options.includeOrigin || method === 'POST') {
    headers.Origin = origin;
  }

  if (options.noCache) {
    headers['Cache-Control'] = 'no-cache';
    headers.Pragma = 'no-cache';
  }

  const csrfToken = getCsrfToken();
  if (isTrustedTarget && csrfToken && (method === 'POST' || options.isAjax)) {
    headers['csrf-token'] = csrfToken;
  }

  if (isTrustedTarget) {
    const cookieHeader = await resolveCookieHeader(options.skipStoredCookie);
    if (cookieHeader) {
      headers.Cookie = cookieHeader;
    }
  }

  let body: string | undefined;
  if (options.jsonBody !== undefined) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(options.jsonBody);
  } else if (options.formBody) {
    headers['Content-Type'] = 'application/x-www-form-urlencoded';
    body = Object.entries(options.formBody)
      .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
      .join('&');
  }

  let status: number;
  let finalUrl: string;
  let responseText: string;
  let cfMitigated: string | null = null;

  if (options.signal?.aborted) {
    throw createAbortError();
  }

  try {
    if (Platform.OS !== 'web') {
      const xhrRes = await nativeXhrRequest<string>({
        url,
        method,
        headers,
        body,
        responseType: 'text',
        timeoutMs: options.timeoutMs,
        signal: options.signal,
      });
      status = xhrRes.status;
      finalUrl = xhrRes.url;
      responseText = xhrRes.data;
      cfMitigated = xhrRes.cfMitigated;
    } else {
      const res = await fetchWithTimeout(
        url,
        {
          method,
          headers,
          body,
          credentials: 'include',
        },
        options.timeoutMs,
        options.signal,
      );
      status = res.status;
      finalUrl = res.url || url;
      cfMitigated = res.headers.get('cf-mitigated');
      responseText = await res.text();
    }
  } catch (err) {
    if (isAbortError(err)) throw err;
    logger.warn(`[NodeSeek Web] ${method} ${url} failed:`, err);
    if (err instanceof NodeSeekApiError) throw err;
    throw new NodeSeekApiError(
      err instanceof Error ? `网络请求失败：${err.message}` : '网络请求失败，请检查网络连接',
      0,
      'NETWORK_ERROR',
    );
  }

  const extractedCsrf = extractCsrfTokenFromHtml(responseText);
  if (extractedCsrf) {
    setCsrfToken(extractedCsrf);
  }

  if (status === 429) {
    prefetchBlockedUntil = Date.now() + PREFETCH_COOLDOWN_MS;
    throw new NodeSeekApiError('请求过于频繁，请稍后再试', 429, 'RATE_LIMITED');
  }

  if (isCloudflareChallengeHtml(responseText, cfMitigated)) {
    prefetchBlockedUntil = Date.now() + PREFETCH_COOLDOWN_MS;
    throw new NodeSeekApiError(
      '站点触发了安全验证，请打开网页登录/验证页面完成后重试',
      status || 403,
      'CHALLENGE_REQUIRED',
    );
  }

  if (status < 200 || status >= 300) {
    if (status === 401) {
      notifyWebSessionExpired();
      throw new NodeSeekApiError('登录已失效，请重新登录 NodeSeek', 401, 'UNAUTHORIZED');
    }
    throw new NodeSeekApiError(`请求失败 (${status})`, status, 'API_ERROR');
  }

  if (
    hasWebSession() &&
    !path.toLowerCase().includes('signin') &&
    /\/signin\.html(?:[?#]|$)/i.test(finalUrl)
  ) {
    notifyWebSessionExpired();
  }
  if (method === 'GET') {
    markGuestPageIfSessionLost(responseText);
  }

  return {
    html: responseText,
    finalOrigin: resolveTrustedOrigin(finalUrl || origin),
  };
}

export async function requestWeb(path: string, options: WebRequestOptions = {}): Promise<string> {
  const { html } = await requestWebWithMeta(path, options);
  return html;
}

export interface NodeSeekJsonOptions {
  method?: 'GET' | 'POST' | 'DELETE';
  body?: unknown;
  refererPath?: string;
  csrfTokenOverride?: string;
  timeoutMs?: number;
  signal?: AbortSignal;
  /** 额外请求头（会覆盖同名默认头） */
  extraHeaders?: Record<string, string>;
  /**
   * 按最终请求内容计算签名头（例如投票接口的 x-dynamic-sign）。
   * 传入的是实际发送的方法、完整地址、User-Agent 和请求体原文（无请求体时为空字符串）。
   */
  signRequest?: (input: {
    method: string;
    url: string;
    userAgent: string;
    body: string;
  }) => Promise<Record<string, string>>;
}

/**
 * 以 multipart/form-data 提交（例如上传头像）。只用于原生端，Content-Type 由系统按 FormData 自动带 boundary。
 */
export async function requestNodeSeekMultipart<T>(
  path: string,
  form: FormData,
  options: Pick<NodeSeekJsonOptions, 'refererPath' | 'extraHeaders' | 'timeoutMs' | 'signal'> = {},
): Promise<T> {
  if (Platform.OS === 'web') {
    throw new NodeSeekApiError('网页版暂不支持上传', 400, 'API_ERROR');
  }
  const origin = runtimeConfig.host;
  const url = `${origin}${path.startsWith('/') ? '' : '/'}${path}`;
  const headers: Record<string, string> = {
    Accept: 'application/json, text/plain, */*',
    'User-Agent': WEB_USER_AGENT,
    Referer: `${origin}${options.refererPath ?? '/'}`,
    Origin: origin,
  };
  const csrf = getCsrfToken();
  if (csrf) headers['csrf-token'] = csrf;
  const cookieHeader = await resolveCookieHeader(false);
  if (cookieHeader) headers.Cookie = cookieHeader;
  if (options.extraHeaders) Object.assign(headers, options.extraHeaders);

  let res: NativeXhrResponse<string>;
  try {
    res = await nativeXhrRequest<string>({
      url,
      method: 'POST',
      headers,
      body: form,
      responseType: 'text',
      timeoutMs: options.timeoutMs ?? 30_000,
      signal: options.signal,
    });
  } catch (err) {
    if (isAbortError(err) || err instanceof NodeSeekApiError) throw err;
    throw new NodeSeekApiError('网络请求失败，请检查网络连接', 0, 'NETWORK_ERROR');
  }
  if (res.status === 429) {
    throw new NodeSeekApiError('触发频率限制，请稍后再试', 429, 'RATE_LIMITED');
  }
  if (isCloudflareChallengeHtml(res.data, res.cfMitigated)) {
    throw new NodeSeekApiError(
      '请求触发了 Cloudflare 安全验证',
      res.status || 403,
      'CHALLENGE_REQUIRED',
    );
  }
  if (res.status === 401) {
    notifyWebSessionExpired();
    throw new NodeSeekApiError('请先登录 NodeSeek', 401, 'UNAUTHORIZED');
  }
  let parsed: unknown = null;
  try {
    parsed = res.data.trim() ? JSON.parse(res.data) : null;
  } catch {
    throw new NodeSeekApiError(`接口请求失败 (${res.status})`, res.status, 'API_ERROR');
  }
  if (res.status < 200 || res.status >= 300) {
    const message =
      parsed && typeof parsed === 'object' ? (parsed as { message?: string }).message : undefined;
    throw new NodeSeekApiError(message || `接口请求失败 (${res.status})`, res.status, 'API_ERROR');
  }
  return parsed as T;
}

export async function requestNodeSeekJson<T>(
  path: string,
  options: NodeSeekJsonOptions = {},
): Promise<T> {
  const method = options.method ?? 'GET';
  // 带签名或自定义请求头的接口不走 WebView 兖底，避免丢失必要的头
  if (method !== 'GET' || options.signRequest || options.extraHeaders) {
    return withSilentChallengeRetry(method, path, () => requestNodeSeekJsonOnce<T>(path, options));
  }
  return runGetWithWebViewRoute<T>(
    path,
    () => requestNodeSeekJsonOnce<T>(path, options),
    async () => {
      const viaWebView = await readViaWebView(
        resolveRequestUrl(path),
        'application/json, text/plain, */*',
        options.timeoutMs,
      );
      if (!viaWebView) return null;
      if (viaWebView.status === 401) {
        notifyWebSessionExpired();
        throw new NodeSeekApiError('请先登录 NodeSeek', 401, 'UNAUTHORIZED');
      }
      let parsed: unknown = null;
      try {
        parsed = viaWebView.text.trim() ? JSON.parse(viaWebView.text) : null;
      } catch {
        return null;
      }
      if (viaWebView.status < 200 || viaWebView.status >= 300) {
        const msg =
          parsed && typeof parsed === 'object'
            ? (parsed as { message?: string }).message
            : undefined;
        throw new NodeSeekApiError(
          msg || `接口请求失败 (${viaWebView.status})`,
          viaWebView.status,
          'API_ERROR',
        );
      }
      return parsed as T;
    },
  );
}

async function requestNodeSeekJsonOnce<T>(
  path: string,
  options: NodeSeekJsonOptions = {},
): Promise<T> {
  const origin = runtimeConfig.host;
  const isAbsoluteUrl = /^https?:\/\//i.test(path);
  if (isAbsoluteUrl && !isTrustedNodeSeekUrl(path)) {
    throw new NodeSeekApiError('不允许请求非受信任域名', 400, 'API_ERROR');
  }
  const url = isAbsoluteUrl ? path : `${origin}${path.startsWith('/') ? '' : '/'}${path}`;
  const isTrustedTarget = isTrustedNodeSeekUrl(url);
  const method = options.method ?? 'GET';
  const headers: Record<string, string> = {
    Accept: 'application/json, text/plain, */*',
    'Accept-Language': 'zh-CN,zh-Hans;q=0.9,en-US;q=0.8,en;q=0.7',
    'User-Agent': WEB_USER_AGENT,
    Referer: `${origin}${options.refererPath ?? '/'}`,
  };

  if (method !== 'GET') {
    headers.Origin = origin;
  }

  const csrf = options.csrfTokenOverride ?? getCsrfToken();
  if (isTrustedTarget && csrf) {
    headers['csrf-token'] = csrf;
  }

  if (isTrustedTarget) {
    const cookieHeader = await resolveCookieHeader(false);
    if (cookieHeader) {
      headers.Cookie = cookieHeader;
    }
  }

  let bodyString: string | undefined;
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    bodyString = JSON.stringify(options.body);
  } else if (method === 'POST') {
    headers['Content-Type'] = 'application/json';
    bodyString = '{}';
  }

  if (options.extraHeaders) {
    Object.assign(headers, options.extraHeaders);
  }
  if (options.signRequest) {
    Object.assign(
      headers,
      await options.signRequest({
        method,
        url,
        userAgent: headers['User-Agent'],
        body: bodyString ?? '',
      }),
    );
  }

  let status: number;
  let responseText: string;
  let cfMitigated: string | null = null;

  if (options.signal?.aborted) {
    throw createAbortError();
  }

  try {
    if (Platform.OS !== 'web') {
      const xhrRes = await nativeXhrRequest<string>({
        url,
        method,
        headers,
        body: bodyString,
        responseType: 'text',
        timeoutMs: options.timeoutMs,
        signal: options.signal,
      });
      status = xhrRes.status;
      responseText = xhrRes.data;
      cfMitigated = xhrRes.cfMitigated;
    } else {
      const res = await fetchWithTimeout(
        url,
        {
          method,
          headers,
          body: bodyString,
          credentials: 'include',
        },
        options.timeoutMs,
        options.signal,
      );
      status = res.status;
      cfMitigated = res.headers.get('cf-mitigated');
      responseText = await res.text();
    }
  } catch (err) {
    if (isAbortError(err)) throw err;
    if (err instanceof NodeSeekApiError) throw err;
    throw new NodeSeekApiError(
      err instanceof Error ? `网络请求失败：${err.message}` : '网络请求失败，请检查网络连接',
      0,
      'NETWORK_ERROR',
    );
  }

  if (status === 429) {
    throw new NodeSeekApiError('触发频率限制，请稍后再试', 429, 'RATE_LIMITED');
  }

  if (isCloudflareChallengeHtml(responseText, cfMitigated)) {
    throw new NodeSeekApiError(
      '请求触发了 Cloudflare 安全验证，请在网页登录页完成验证后重试',
      status || 403,
      'CHALLENGE_REQUIRED',
    );
  }

  if (status === 401) {
    notifyWebSessionExpired();
    throw new NodeSeekApiError('请先登录 NodeSeek', 401, 'UNAUTHORIZED');
  }

  let parsed: unknown = null;
  if (responseText.trim()) {
    try {
      parsed = JSON.parse(responseText);
    } catch {
      if (status < 200 || status >= 300) {
        if (status === 403) {
          throw new NodeSeekApiError(
            '请求被拒绝 (403)，可能会话或验证已过期，请前往网页登录页刷新状态',
            403,
            'CHALLENGE_REQUIRED',
          );
        }
        throw new NodeSeekApiError(`接口请求失败 (${status})`, status, 'API_ERROR');
      }
      throw new NodeSeekApiError(
        '接口返回格式异常，可能需要重新完成网页登录验证',
        status,
        'API_ERROR',
      );
    }
  }

  if (status < 200 || status >= 300) {
    const errMsg =
      parsed && typeof parsed === 'object'
        ? ((parsed as { message?: string; msg?: string; error?: string }).message ??
          (parsed as { msg?: string }).msg ??
          (parsed as { error?: string }).error)
        : undefined;
    throw new NodeSeekApiError(errMsg || `接口请求失败 (${status})`, status, 'API_ERROR');
  }

  return parsed as T;
}

export async function requestNodeSeekRss(timeoutMs = 8_000, signal?: AbortSignal): Promise<string> {
  let res: Response;
  try {
    res = await fetchWithTimeout(
      NODESEEK_RSS_URL,
      {
        method: 'GET',
        headers: {
          Accept: 'application/rss+xml, application/xml, text/xml;q=0.9, */*;q=0.8',
          'User-Agent': WEB_USER_AGENT,
        },
      },
      timeoutMs,
      signal,
    );
  } catch (err) {
    if (isAbortError(err)) throw err;
    if (err instanceof NodeSeekApiError) throw err;
    throw new NodeSeekApiError(
      err instanceof Error ? `RSS 请求失败：${err.message}` : 'RSS 请求失败',
      0,
      'NETWORK_ERROR',
    );
  }

  if (!res.ok) {
    throw new NodeSeekApiError(`RSS 请求失败 (${res.status})`, res.status, 'API_ERROR');
  }

  return res.text();
}

export async function requestWebImageDataUri(
  pathOrUrl: string,
  options: { refererPath?: string; hostOverride?: string } = {},
): Promise<string> {
  const origin = resolveTrustedOrigin(options.hostOverride);
  const isAbsoluteUrl = /^https?:\/\//i.test(pathOrUrl);
  if (isAbsoluteUrl && !isTrustedNodeSeekUrl(pathOrUrl)) {
    throw new NodeSeekApiError('不允许请求非受信任域名的图片', 400, 'API_ERROR');
  }
  const url = isAbsoluteUrl
    ? pathOrUrl
    : `${origin}${pathOrUrl.startsWith('/') ? '' : '/'}${pathOrUrl}`;

  const headers: Record<string, string> = {
    Accept: 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8',
    'User-Agent': WEB_USER_AGENT,
    Referer: `${origin}${options.refererPath ?? '/signIn.html'}`,
  };

  let status: number;
  let blob: Blob;

  if (Platform.OS !== 'web') {
    const xhrRes = await nativeXhrRequest<Blob>({
      url,
      method: 'GET',
      headers,
      responseType: 'blob',
    });
    status = xhrRes.status;
    blob = xhrRes.data;
  } else {
    const res = await fetchWithTimeout(url, {
      method: 'GET',
      headers,
      credentials: 'include',
    });
    status = res.status;
    blob = await res.blob();
  }

  if (status < 200 || status >= 300) {
    throw new NodeSeekApiError(`图片加载失败 (${status})`, status, 'API_ERROR');
  }

  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      if (typeof reader.result === 'string' && reader.result.startsWith('data:')) {
        resolve(reader.result);
      } else {
        reject(new NodeSeekApiError('图片解析失败', 0, 'API_ERROR'));
      }
    };
    reader.onerror = () => {
      reject(new NodeSeekApiError('图片读取失败', 0, 'API_ERROR'));
    };
    reader.readAsDataURL(blob);
  });
}

export const requestHtml = requestWeb;
