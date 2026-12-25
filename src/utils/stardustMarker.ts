import { DEFAULT_API_HOST } from '@/api/config';

/**
 * NodeSeek 星辰收款 / 互动卡片标记解析：
 * 网页端在正文或回复中会输出：
 *   <a href="javascript://void(0)" data-href="nsapp://stardust-receive?member_id=...&ref_id=...&description=...&diff=...&onetime=true">nsapp://stardust-receive?...</a>
 * 或 Markdown / 纯文本中的 `nsapp://stardust-receive?...`。
 *
 * 这里提取出经过校验的收款卡结构，并将原始标记从正文/回复文本中剥离，交由原生 `StardustCard` 单独渲染。
 */

export interface StardustReceipt {
  /** 稳定唯一键（用于列表渲染与去重） */
  key: string;
  /** 收款人 / 发起人 UID（头像地址为 `/avatar/${memberId}.png`） */
  memberId: number;
  /** 星辰流水编号（Ref ID） */
  refId: number;
  /** 单笔星辰数（diff） */
  amount: number;
  /** 备注说明（description） */
  description: string;
  /** 是否每人仅限一次（onetime） */
  oneTime: boolean;
  /** 原始 nsapp:// 链接 */
  sourceUrl: string;
  /** 官网付款确认页 URL */
  paymentUrl: string;
  /** 官网流水明细页 URL */
  ledgerUrl: string;
}

const CODE_OR_HTML_CODE_REGEX =
  /```[\s\S]*?```|~~~[\s\S]*?~~~|`[^`\n]+`|<pre\b[^>]*>[\s\S]*?<\/pre>|<code\b[^>]*>[\s\S]*?<\/code>/gi;

const STARDUST_URL_CANDIDATE_REGEX = /nsapp:\/\/stardust-receive\?[^\s"'<>)\]`]+/gi;

const STRIP_STARDUST_TOKEN_REGEX =
  /(```[\s\S]*?```|~~~[\s\S]*?~~~|`[^`\n]+`|<pre\b[^>]*>[\s\S]*?<\/pre>|<code\b[^>]*>[\s\S]*?<\/code>)|<a\b[^>]*\b(?:data-href|href)\s*=\s*["']nsapp:\/\/stardust-receive\?[^"']+["'][^>]*>[\s\S]*?<\/a>|\[([^\]]*)\]\(\s*<?nsapp:\/\/stardust-receive\?[^)\s>]+>?\s*\)|<nsapp:\/\/stardust-receive\?[^>\s]+>|nsapp:\/\/stardust-receive\?[^\s"'<>)\]`]+/gi;

function decodeBasicHtmlEntities(input: string): string {
  return input
    .replace(/&amp;/gi, '&')
    .replace(/&#38;/g, '&')
    .replace(/&#x26;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/g, "'");
}

function parsePositiveSafeInt(value: string | null): number | null {
  if (!value || !/^\d+$/.test(value)) return null;
  const num = Number(value);
  if (!Number.isSafeInteger(num) || num <= 0) return null;
  return num;
}

function parseStrictBoolean(value: string | null): boolean | null {
  if (!value) return null;
  const lower = value.toLowerCase();
  if (lower === 'true' || lower === '1') return true;
  if (lower === 'false' || lower === '0') return false;
  return null;
}

function buildNodeSeekWebQueryUrl(path: string, entries: readonly [string, string][]): string {
  const params = new URLSearchParams();
  for (const [k, v] of entries) {
    params.append(k, v);
  }
  // URLSearchParams 已将字面量 '+' 编码为 '%2B'，再将空格生成的 '+' 规范为 '%20'
  const query = params.toString().replace(/\+/g, '%20');
  return `${DEFAULT_API_HOST}${path}?${query}`;
}

/**
 * 解析单条 `nsapp://stardust-receive?...` URL。格式不合法时返回 null。
 */
export function parseStardustReceiptUrl(rawUrl: string): StardustReceipt | null {
  if (!rawUrl) return null;
  const cleaned = decodeBasicHtmlEntities(rawUrl.trim());
  const match = cleaned.match(/^nsapp:\/\/stardust-receive(?:\?([^#]*))$/i);
  if (!match || !match[1]) return null;

  const rawQuery = match[1];
  const params = new URLSearchParams(rawQuery);

  const getSingleParam = (name: string): string | null => {
    const all = params.getAll(name);
    return all.length === 1 ? all[0] : null;
  };

  const memberId = parsePositiveSafeInt(getSingleParam('member_id'));
  const refId = parsePositiveSafeInt(getSingleParam('ref_id'));
  const amount = parsePositiveSafeInt(getSingleParam('diff'));
  const description = getSingleParam('description');
  const oneTime = parseStrictBoolean(getSingleParam('onetime'));

  if (
    memberId === null ||
    refId === null ||
    amount === null ||
    description === null ||
    oneTime === null
  ) {
    return null;
  }

  const ledgerEntries: [string, string][] = [
    ['member_id', String(memberId)],
    ['ref_id', String(refId)],
  ];
  const ledgerUrl = buildNodeSeekWebQueryUrl('/stardust/list', ledgerEntries);
  const paymentUrl = buildNodeSeekWebQueryUrl('/stardust/payment', [
    ...ledgerEntries,
    ['diff', String(amount)],
    ['onetime', String(oneTime)],
    ['description', description],
  ]);

  return {
    key: `${memberId}:${refId}:${amount}:${oneTime ? 1 : 0}:${description}`,
    memberId,
    refId,
    amount,
    description,
    oneTime,
    sourceUrl: cleaned,
    paymentUrl,
    ledgerUrl,
  };
}

/**
 * 从正文 / 回复的 Markdown 与渲染后 HTML 中提取所有星辰收款卡（自动忽略代码块并去重）。
 */
export function extractStardustReceipts(
  ...sources: (string | null | undefined)[]
): StardustReceipt[] {
  const results: StardustReceipt[] = [];
  const seenKeys = new Set<string>();

  for (const source of sources) {
    if (!source || !source.toLowerCase().includes('nsapp://stardust-receive')) {
      continue;
    }
    const withoutCode = source.replace(CODE_OR_HTML_CODE_REGEX, ' ');
    STARDUST_URL_CANDIDATE_REGEX.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = STARDUST_URL_CANDIDATE_REGEX.exec(withoutCode)) !== null) {
      const candidate = match[0].replace(/[.,;:!?，。；：！？]+$/, '');
      const parsed = parseStardustReceiptUrl(candidate);
      if (parsed && !seenKeys.has(parsed.key)) {
        seenKeys.add(parsed.key);
        results.push(parsed);
      }
    }
  }

  return results;
}

/**
 * 从正文或 HTML 中移除合法的星辰收款卡标记（保留代码块内的示例文本与不合法的链接原文）。
 */
export function stripStardustMarkers<T extends string | null | undefined>(source: T): T {
  if (!source || !source.toLowerCase().includes('nsapp://stardust-receive')) {
    return source;
  }

  const stripped = source.replace(STRIP_STARDUST_TOKEN_REGEX, (fullMatch, codeSegment?: string) => {
    if (codeSegment) {
      return codeSegment;
    }
    STARDUST_URL_CANDIDATE_REGEX.lastIndex = 0;
    const urlMatch = STARDUST_URL_CANDIDATE_REGEX.exec(fullMatch);
    if (!urlMatch) {
      return fullMatch;
    }
    const candidate = urlMatch[0].replace(/[.,;:!?，。；：！？]+$/, '');
    if (!parseStardustReceiptUrl(candidate)) {
      return fullMatch;
    }
    return '';
  });

  return stripped
    .replace(/<p>\s*(?:<br\s*\/?>\s*)*<\/p>/gi, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim() as T;
}

/**
 * 计算主题或某楼回复对应的官网页面 URL（NodeSeek 默认每页 10 条回复）。
 */
export function buildStardustTopicPostUrl(
  topicId?: number,
  floor?: number,
  commentsPerPage = 10,
): string | undefined {
  if (!topicId || topicId <= 0) return undefined;
  const safePerPage = commentsPerPage > 0 ? commentsPerPage : 10;
  if (floor && floor > 0) {
    const page = Math.max(1, Math.ceil(floor / safePerPage));
    return `${DEFAULT_API_HOST}/post-${topicId}-${page}#${floor}`;
  }
  return `${DEFAULT_API_HOST}/post-${topicId}-1`;
}
