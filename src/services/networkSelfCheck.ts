import * as Network from 'expo-network';

import { isCloudflareChallengeHtml, WEB_USER_AGENT } from '@/api/client';
import { DEFAULT_API_HOST, NODESEEK_RSS_URL } from '@/api/config';
import { logger } from '@/utils/logger';

/**
 * 网络自检：分别请求主站和 RSS，记录状态码与耗时，判断是「正常」「需要过盾」还是「连不上」。
 * 请求不带 Cookie，只看连通性；结果同时写入脱敏日志，导出日志时会一起带上。
 */

export type SelfCheckVerdict = 'ok' | 'challenge' | 'http_error' | 'timeout' | 'network_error';

export interface SelfCheckTarget {
  key: 'site' | 'rss';
  label: string;
  url: string;
}

export interface SelfCheckResult extends SelfCheckTarget {
  verdict: SelfCheckVerdict;
  status?: number;
  latencyMs?: number;
  error?: string;
}

export interface SelfCheckReport {
  startedAt: number;
  networkType: string;
  results: SelfCheckResult[];
}

export const SELF_CHECK_TARGETS: SelfCheckTarget[] = [
  { key: 'site', label: 'NodeSeek 主站', url: `${DEFAULT_API_HOST}/` },
  { key: 'rss', label: 'RSS 订阅', url: NODESEEK_RSS_URL },
];

export const SELF_CHECK_TIMEOUT_MS = 8_000;

export const VERDICT_LABEL: Record<SelfCheckVerdict, string> = {
  ok: '正常',
  challenge: '需要安全验证',
  http_error: '服务器返回错误',
  timeout: '超时',
  network_error: '无法连接',
};

type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

export async function checkTarget(
  target: SelfCheckTarget,
  options: { fetchImpl?: FetchLike; timeoutMs?: number; now?: () => number } = {},
): Promise<SelfCheckResult> {
  const fetchImpl = options.fetchImpl ?? ((url, init) => fetch(url, init));
  const timeoutMs = options.timeoutMs ?? SELF_CHECK_TIMEOUT_MS;
  const now = options.now ?? (() => Date.now());
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);
  const started = now();
  try {
    const res = await fetchImpl(target.url, {
      method: 'GET',
      headers: {
        'User-Agent': WEB_USER_AGENT,
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Cache-Control': 'no-cache',
      },
      credentials: 'omit',
      signal: controller.signal,
    });
    // 只在收到响应头时计时，接近 TTFB；正文仅用于识别质询页
    const latencyMs = Math.max(0, Math.round(now() - started));
    const body = target.key === 'site' ? await res.text().catch(() => '') : '';
    if (target.key !== 'site') {
      void res.body?.cancel?.().catch(() => {});
    }
    const challenged =
      target.key === 'site' && isCloudflareChallengeHtml(body, res.headers.get('cf-mitigated'));
    const verdict: SelfCheckVerdict = challenged
      ? 'challenge'
      : res.status >= 200 && res.status < 400
        ? 'ok'
        : 'http_error';
    return { ...target, verdict, status: res.status, latencyMs };
  } catch (err) {
    const latencyMs = Math.max(0, Math.round(now() - started));
    if (timedOut) {
      return { ...target, verdict: 'timeout', latencyMs, error: `${timeoutMs / 1000}s 内无响应` };
    }
    return {
      ...target,
      verdict: 'network_error',
      latencyMs,
      error: err instanceof Error ? err.message : String(err),
    };
  } finally {
    clearTimeout(timer);
  }
}

async function describeNetworkType(): Promise<string> {
  try {
    const state = await Network.getNetworkStateAsync();
    if (state.isConnected === false) return '未联网';
    switch (state.type) {
      case Network.NetworkStateType.WIFI:
        return 'Wi-Fi';
      case Network.NetworkStateType.CELLULAR:
        return '蜂窝网络';
      case Network.NetworkStateType.ETHERNET:
        return '有线网络';
      case Network.NetworkStateType.VPN:
        return 'VPN';
      case Network.NetworkStateType.NONE:
        return '未联网';
      default:
        return '未知';
    }
  } catch {
    return '未知';
  }
}

export function formatSelfCheckResult(result: SelfCheckResult): string {
  const parts = [`${result.label}：${VERDICT_LABEL[result.verdict]}`];
  if (result.status !== undefined) parts.push(`HTTP ${result.status}`);
  if (result.latencyMs !== undefined) parts.push(`${result.latencyMs}ms`);
  if (result.error) parts.push(result.error);
  return parts.join(' · ');
}

export function formatSelfCheckReport(report: SelfCheckReport): string[] {
  return [
    `网络自检（${report.networkType}）`,
    ...report.results.map((r) => `- ${formatSelfCheckResult(r)}`),
  ];
}

export async function runNetworkSelfCheck(
  options: { fetchImpl?: FetchLike; timeoutMs?: number } = {},
): Promise<SelfCheckReport> {
  const startedAt = Date.now();
  const [networkType, results] = await Promise.all([
    describeNetworkType(),
    Promise.all(SELF_CHECK_TARGETS.map((target) => checkTarget(target, options))),
  ]);
  const report: SelfCheckReport = { startedAt, networkType, results };
  // 写入诊断日志（logger 会脱敏），导出日志 / 附带日志反馈时自动包含
  logger.info(`[SelfCheck] ${formatSelfCheckReport(report).join(' | ')}`);
  return report;
}
