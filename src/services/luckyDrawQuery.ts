import { requestWeb } from '@/api/client';
import { DEFAULT_API_HOST } from '@/api/config';
import {
  fetchLuckyDrawRenderedDomViaWebView,
  isNodeSeekWebActionHostMounted,
} from '@/services/nodeseekWebActionBridge';
import {
  parseLuckyWinnersFromHtml,
  type LuckyDrawLink,
  type LuckyDrawWinner,
} from '@/utils/luckyDrawMarker';

export interface LuckyDrawQueryResult {
  status: 'pending' | 'drawn' | 'empty';
  winners: LuckyDrawWinner[];
  checkedAt: number;
  summaryText?: string;
}

/**
 * 查询单条 NodeSeek `/lucky?...` 链接的开奖结果：
 * 1. 若未到开奖时间，直接本地返回 `pending`（零网络消耗）；
 * 2. 已到开奖时间时，优先通过后台 WKWebView 执行官方 Vue 开奖页提取真实中奖楼层与用户；
 * 3. 若后台 WKWebView 暂未就绪，回退到 HTTP 抓取解析。
 */
export async function queryLuckyDrawResult(
  draw: Pick<LuckyDrawLink, 'postId' | 'drawTimeMs' | 'luckyUrl'>,
  nowMs = Date.now(),
): Promise<LuckyDrawQueryResult> {
  if (draw.drawTimeMs > nowMs + 1500) {
    return {
      status: 'pending',
      winners: [],
      checkedAt: nowMs,
      summaryText: '尚未到达开奖时间',
    };
  }

  if (isNodeSeekWebActionHostMounted()) {
    const domRes = await fetchLuckyDrawRenderedDomViaWebView(draw.luckyUrl, draw.postId);
    if (domRes) {
      if (domRes.domWinners && domRes.domWinners.length > 0) {
        return {
          status: 'drawn',
          winners: domRes.domWinners,
          checkedAt: Date.now(),
        };
      }
      const parsedDom = parseLuckyWinnersFromHtml(domRes.html, draw.postId);
      if (parsedDom.winners.length > 0 || parsedDom.status === 'pending' || parsedDom.summaryText) {
        return {
          status: parsedDom.status,
          winners: parsedDom.winners,
          checkedAt: Date.now(),
          summaryText: parsedDom.summaryText,
        };
      }
    }
  }

  const path = draw.luckyUrl.startsWith(DEFAULT_API_HOST)
    ? draw.luckyUrl.slice(DEFAULT_API_HOST.length)
    : draw.luckyUrl;
  const html = await requestWeb(path, {
    refererPath: `/post-${draw.postId}-1`,
    noCache: true,
    timeoutMs: 12_000,
  });
  const parsed = parseLuckyWinnersFromHtml(html, draw.postId);
  return {
    status: parsed.status,
    winners: parsed.winners,
    checkedAt: Date.now(),
    summaryText: parsed.summaryText,
  };
}
