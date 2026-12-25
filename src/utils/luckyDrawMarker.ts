import { DEFAULT_API_HOST } from '@/api/config';

/**
 * NodeSeek 官方 T 楼抽奖链接（`https://www.nodeseek.com/lucky?...`）解析、生成与结果提取。
 * 链接标准参数：
 * - `post`：主题帖 ID
 * - `time`：开奖时间戳（13 位毫秒；兼容 10 位秒或 ISO 日期）
 * - `count`：抽取奖品名额数量
 * - `start`：起始楼层（通常为 1 或 2）
 * - `duplicate`：`false` 表示同人去重（不允许重复中奖），`true` 表示允许重复中奖
 * - `mode`：`view`
 */

export type LuckyRecordStatus = 'waiting' | 'won' | 'lost' | 'drawn';

function isFloorOnlyPlaceholderWinnerName(username: string): boolean {
  const trimmed = username.trim();
  return !trimmed || /^#?\d+\s*楼?$/.test(trimmed);
}

function normalizeReplyFloors(myReplyFloorOrFloors?: number | readonly number[]): number[] {
  if (typeof myReplyFloorOrFloors === 'number') {
    return Number.isSafeInteger(myReplyFloorOrFloors) && myReplyFloorOrFloors > 0
      ? [myReplyFloorOrFloors]
      : [];
  }
  if (Array.isArray(myReplyFloorOrFloors)) {
    return Array.from(
      new Set(
        myReplyFloorOrFloors.filter(
          (f): f is number => typeof f === 'number' && Number.isSafeInteger(f) && f > 0,
        ),
      ),
    );
  }
  return [];
}

export function computeRecordStatusFromWinners(
  winners: readonly LuckyDrawWinner[],
  activeUsername?: string | null,
  myReplyFloorOrFloors?: number | readonly number[],
): LuckyRecordStatus {
  if (winners.length === 0) {
    return 'drawn';
  }
  const normalizedMe = (activeUsername ?? '').trim().toLowerCase();
  const myFloors = normalizeReplyFloors(myReplyFloorOrFloors);

  const isWinner = winners.some((w) => {
    if (!isFloorOnlyPlaceholderWinnerName(w.username)) {
      if (normalizedMe) {
        // 当开奖结果带有明确中奖用户名且当前已登录时，严格按用户名判定，防止预测楼层偏差或同帖多抽奖串楼层误判
        return w.username.trim().toLowerCase() === normalizedMe;
      }
      return typeof w.floor === 'number' && myFloors.includes(w.floor);
    }
    // 仅当开奖页面只输出了楼层号（无具体用户名）时，才使用本轮有效参与楼层匹配
    return typeof w.floor === 'number' && myFloors.includes(w.floor);
  });

  if (isWinner) {
    return 'won';
  }
  if (myFloors.length > 0) {
    return 'lost';
  }
  return 'drawn';
}

export interface LuckyDrawLink {
  key: string;
  postId: number;
  drawTimeMs: number;
  prizeCount: number;
  startFloor: number;
  /** `true` = 允许同一用户重复中奖；`false` = 同人去重（每人最多中一次） */
  allowDuplicate: boolean;
  mode: string;
  sourceUrl: string;
  luckyUrl: string;
}

export interface LuckyDrawWinner {
  floor?: number;
  username: string;
  uid?: number;
}

const CODE_OR_HTML_CODE_REGEX =
  /```[\s\S]*?```|~~~[\s\S]*?~~~|`[^`\n]+`|<pre\b[^>]*>[\s\S]*?<\/pre>|<code\b[^>]*>[\s\S]*?<\/code>/gi;

const LUCKY_URL_CANDIDATE_REGEX =
  /(?:https?:\/\/(?:www\.)?nodeseek\.com)?\/lucky\?[^\s"'<>)\]`]+/gi;

const STRIP_LUCKY_TOKEN_REGEX =
  /(```[\s\S]*?```|~~~[\s\S]*?~~~|`[^`\n]+`|<pre\b[^>]*>[\s\S]*?<\/pre>|<code\b[^>]*>[\s\S]*?<\/code>)|<a\b[^>]*\bhref\s*=\s*["'](?:https?:\/\/(?:www\.)?nodeseek\.com)?\/lucky\?[^"']+["'][^>]*>[\s\S]*?<\/a>|\[([^\]]*)\]\(\s*<?(?:https?:\/\/(?:www\.)?nodeseek\.com)?\/lucky\?[^)\s>]+>?\s*\)|<(?:https?:\/\/(?:www\.)?nodeseek\.com)?\/lucky\?[^>\s]+>|(?:https?:\/\/(?:www\.)?nodeseek\.com)?\/lucky\?[^\s"'<>)\]`]+/gi;

function decodeBasicEntities(input: string): string {
  return input
    .replace(/&amp;/gi, '&')
    .replace(/&#38;/g, '&')
    .replace(/&#x26;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/g, "'");
}

function parsePositiveInt(value: string | null, fallback?: number): number | null {
  if (!value) return fallback ?? null;
  const trimmed = value.trim();
  if (!/^\d+$/.test(trimmed)) return fallback ?? null;
  const num = Number(trimmed);
  if (!Number.isSafeInteger(num) || num <= 0) return fallback ?? null;
  return num;
}

export function parseLuckyTimeMs(raw: string | null): number | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (/^\d{13}$/.test(trimmed)) {
    const ms = Number(trimmed);
    return Number.isFinite(ms) && ms > 1_600_000_000_000 ? ms : null;
  }
  if (/^\d{10}$/.test(trimmed)) {
    const sec = Number(trimmed);
    return Number.isFinite(sec) && sec > 1_600_000_000 ? sec * 1000 : null;
  }
  const parsed = Date.parse(trimmed);
  return Number.isFinite(parsed) && parsed > 1_600_000_000_000 ? parsed : null;
}

export function buildLuckyDrawUrl(input: {
  postId: number;
  drawTimeMs: number;
  prizeCount: number;
  startFloor?: number;
  allowDuplicate?: boolean;
  mode?: string;
}): string {
  const params = new URLSearchParams();
  params.set('post', String(Math.max(1, Math.floor(input.postId))));
  params.set('time', String(Math.floor(input.drawTimeMs)));
  params.set('count', String(Math.max(1, Math.floor(input.prizeCount))));
  params.set('start', String(Math.max(1, Math.floor(input.startFloor ?? 1))));
  params.set('duplicate', input.allowDuplicate ? 'true' : 'false');
  params.set('mode', input.mode || 'view');
  return `${DEFAULT_API_HOST}/lucky?${params.toString()}`;
}

export function parseLuckyDrawUrl(rawUrl: string, fallbackPostId?: number): LuckyDrawLink | null {
  if (!rawUrl) return null;
  const cleaned = decodeBasicEntities(rawUrl.trim()).replace(/[.,;:!?，。；：！？]+$/, '');
  const match = cleaned.match(
    /^(?:https?:\/\/(?:www\.)?nodeseek\.com)?\/lucky\?([^#\s]+)(?:#.*)?$/i,
  );
  if (!match || !match[1]) return null;

  const params = new URLSearchParams(match[1]);
  const postId = parsePositiveInt(
    params.get('post') ?? params.get('post_id') ?? params.get('id'),
    fallbackPostId && fallbackPostId > 0 ? fallbackPostId : undefined,
  );
  const drawTimeMs = parseLuckyTimeMs(params.get('time') ?? params.get('t'));
  if (!postId || !drawTimeMs) {
    return null;
  }

  const prizeCount = Math.min(500, parsePositiveInt(params.get('count'), 1) ?? 1);
  const startFloor = Math.min(100_000, parsePositiveInt(params.get('start'), 1) ?? 1);
  const dupRaw = (params.get('duplicate') ?? 'false').trim().toLowerCase();
  const allowDuplicate = dupRaw === 'true' || dupRaw === '1';
  const mode = (params.get('mode') ?? 'view').trim() || 'view';

  const luckyUrl = buildLuckyDrawUrl({
    postId,
    drawTimeMs,
    prizeCount,
    startFloor,
    allowDuplicate,
    mode,
  });

  return {
    key: `${postId}:${drawTimeMs}:${prizeCount}:${startFloor}:${allowDuplicate ? 1 : 0}`,
    postId,
    drawTimeMs,
    prizeCount,
    startFloor,
    allowDuplicate,
    mode,
    sourceUrl: cleaned,
    luckyUrl,
  };
}

export function extractLuckyDraws(
  sources: readonly (string | null | undefined)[],
  fallbackPostId?: number,
): LuckyDrawLink[] {
  const results: LuckyDrawLink[] = [];
  const seen = new Set<string>();

  for (const source of sources) {
    if (!source || !source.toLowerCase().includes('/lucky?')) continue;
    const withoutCode = source.replace(CODE_OR_HTML_CODE_REGEX, ' ');
    LUCKY_URL_CANDIDATE_REGEX.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = LUCKY_URL_CANDIDATE_REGEX.exec(withoutCode)) !== null) {
      const parsed = parseLuckyDrawUrl(match[0], fallbackPostId);
      if (parsed && !seen.has(parsed.key)) {
        seen.add(parsed.key);
        results.push(parsed);
      }
    }
  }

  return results;
}

export function stripLuckyDrawMarkers<T extends string | null | undefined>(
  source: T,
  fallbackPostId?: number,
): T {
  if (!source || !source.toLowerCase().includes('/lucky?')) {
    return source;
  }

  const stripped = source.replace(STRIP_LUCKY_TOKEN_REGEX, (fullMatch, codeSegment?: string) => {
    if (codeSegment) return codeSegment;
    LUCKY_URL_CANDIDATE_REGEX.lastIndex = 0;
    const urlMatch = LUCKY_URL_CANDIDATE_REGEX.exec(fullMatch);
    if (!urlMatch) return fullMatch;
    if (!parseLuckyDrawUrl(urlMatch[0], fallbackPostId)) {
      return fullMatch;
    }
    return '';
  });

  return stripped
    .replace(/<p>\s*(?:<br\s*\/?>\s*)*<\/p>/gi, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim() as T;
}

export function formatLuckyCountdown(drawTimeMs: number, nowMs = Date.now()): string {
  const diff = drawTimeMs - nowMs;
  if (diff <= 0) {
    return '已到开奖时间';
  }
  const totalSeconds = Math.ceil(diff / 1000);
  const days = Math.floor(totalSeconds / 86_400);
  const hours = Math.floor((totalSeconds % 86_400) / 3_600);
  const minutes = Math.floor((totalSeconds % 3_600) / 60);
  const seconds = totalSeconds % 60;

  const pad = (n: number) => String(n).padStart(2, '0');
  if (days > 0) {
    return `${days}天 ${pad(hours)}:${pad(minutes)}:${pad(seconds)}`;
  }
  return `${pad(hours)}:${pad(minutes)}:${pad(seconds)}`;
}

export function formatLuckyDateTime(drawTimeMs: number): string {
  const d = new Date(drawTimeMs);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getMonth() + 1}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/**
 * 从 `/lucky?...` 渲染后的 DOM HTML 或文本中提取中奖楼层与中奖用户列表。
 */
export function parseLuckyWinnersFromHtml(
  html: string,
  postId?: number,
): { status: 'pending' | 'drawn' | 'empty'; winners: LuckyDrawWinner[]; summaryText?: string } {
  if (!html) {
    return { status: 'empty', winners: [] };
  }

  const plain = html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (/未到开奖时间|尚未开奖|等待开奖|距离开奖/i.test(plain)) {
    return { status: 'pending', winners: [], summaryText: '尚未到达开奖时间' };
  }

  const winners: LuckyDrawWinner[] = [];
  const seenKey = new Set<string>();

  // 匹配行/卡片内同时含用户空间链接 `/space/{uid}` 与楼层号 `#12` / `12楼` / `/post-{id}-{page}#12`
  const rowRegex = /<(?:tr|li|div)\b[^>]*>([\s\S]{10,900}?)<\/(?:tr|li|div)>/gi;
  let rowMatch: RegExpExecArray | null;
  while ((rowMatch = rowRegex.exec(html)) !== null) {
    const chunk = rowMatch[1];
    // 跳过仍包含嵌套容器的大块外层 div
    if (/<(?:table|ul|ol)\b/i.test(chunk)) continue;
    const spaceMatch = chunk.match(
      /<a\b[^>]*\bhref=["'][^"']*\/(?:space|member)\/([^"'#?/]+)[^"']*["'][^>]*>([\s\S]*?)<\/a>/i,
    );
    if (!spaceMatch) continue;

    const rawIdOrName = decodeBasicEntities(spaceMatch[1]).trim();
    const rawAnchorText = decodeBasicEntities(spaceMatch[2].replace(/<[^>]+>/g, '').trim()).replace(
      /^@/,
      '',
    );
    const uid = /^\d+$/.test(rawIdOrName) ? Number(rawIdOrName) : undefined;
    const username = rawAnchorText || rawIdOrName;
    if (!username || /登录|注册|NodeSeek/i.test(username)) continue;

    let floor: number | undefined;
    const postAnchorMatch = chunk.match(/\/post-\d+-\d+#(\d+)\b/i);
    const hashFloorMatch =
      chunk.match(/(?:^|[\s(>])#(\d{1,6})\b/) ?? chunk.match(/第?\s*(\d{1,6})\s*楼/);
    if (postAnchorMatch) {
      floor = Number(postAnchorMatch[1]);
    } else if (hashFloorMatch) {
      floor = Number(hashFloorMatch[1]);
    }

    // 仅采集带有明确楼层标记或位于中奖区域内的用户链接，避免误抓顶部导航栏当前登录用户
    if (floor === undefined && !/winner|lucky|result|prize|中奖|获奖/i.test(chunk)) {
      continue;
    }

    const dedup = `${floor ?? 'x'}:${username.toLowerCase()}`;
    if (seenKey.has(dedup)) continue;
    seenKey.add(dedup);
    winners.push({ floor, username, uid });
  }

  // 兜底：若页面仅输出了中奖楼层链接 `/post-{postId}-{page}#{floor}`
  if (winners.length === 0 && postId) {
    const floorLinkRegex = new RegExp(
      `\\/post-${postId}-\\d+#(\\d+)[^>]*>([\\s\\S]*?)<\\/a>`,
      'gi',
    );
    let fm: RegExpExecArray | null;
    while ((fm = floorLinkRegex.exec(html)) !== null) {
      const floor = Number(fm[1]);
      if (!floor || seenKey.has(`f:${floor}`)) continue;
      seenKey.add(`f:${floor}`);
      const label = decodeBasicEntities(fm[2].replace(/<[^>]+>/g, '').trim());
      winners.push({
        floor,
        username: label && !/^#?\d+\s*楼?$/.test(label) ? label.replace(/^@/, '') : `#${floor} 楼`,
      });
    }
  }

  if (winners.length > 0) {
    return { status: 'drawn', winners };
  }

  if (/暂无符合条件|没有符合条件|无人中奖|参与人数不足/i.test(plain)) {
    return { status: 'empty', winners: [], summaryText: '暂无符合条件的中奖楼层' };
  }

  return { status: 'empty', winners: [] };
}
