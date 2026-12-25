import { stripHtml, type Reply } from '@/api';
import { buildReplyQuotesMap, type QuotedReply } from '@/utils/replyQuotes';

const MD_LEADING_QUOTE_MENTION =
  /^\s*>\s*@([^\s@[\]()<>#,;:!?"'`~|\\/，。：；！？、（）【】《》“”‘’]{1,32})(?:[ \t]*(?:\[#(\d{1,5})\]\([^)]*\)|#(\d{1,5})))?/;
const MD_LEADING_MENTION =
  /^\s*@([^\s@[\]()<>#,;:!?"'`~|\\/，。：；！？、（）【】《》“”‘’]{1,32})(?:[ \t]*(?:\[#(\d{1,5})\]\([^)]*\)|#(\d{1,5})|(\d{1,5})\s*楼))?/;
const HTML_LEADING_MENTION =
  /^\s*(?:<blockquote\b[^>]*>\s*)?(?:<p\b[^>]*>\s*)?@?(?:[ \t]|&nbsp;)*<a\b[^>]+href=["'][^"']*\/(?:space|member)\/[^"'#?]+["'][^>]*>@?([\s\S]*?)<\/a>(?:(?:[ \t]|&nbsp;)*(?:<a\b[^>]*href=["'][^"']*#(\d{1,5})["'][^>]*>[\s\S]*?<\/a>|#(\d{1,5})))?/i;

interface LeadingMention {
  username: string;
  floor?: number;
}

function toFloor(...vals: (string | undefined)[]): number | undefined {
  for (const v of vals) {
    if (!v) continue;
    const n = Number(v);
    if (Number.isInteger(n) && n >= 0) return n;
  }
  return undefined;
}

/**
 * Reddit / v2ex rule: only a mention at the very START of a reply (or a leading quote block)
 * means "this replies to that floor". Mentions in the middle of a sentence never create nesting.
 */
export function extractLeadingMention(
  reply: Pick<Reply, 'content' | 'contentRendered' | 'rawMarkdown'>,
): LeadingMention | null {
  const md = (reply.rawMarkdown ?? reply.content ?? '').replace(/\r\n/g, '\n');
  if (md.trim()) {
    const q = md.match(MD_LEADING_QUOTE_MENTION);
    if (q) {
      const username = q[1].replace(/\.+$/, '').trim();
      if (username) return { username, floor: toFloor(q[2], q[3]) };
    }
    const m = md.match(MD_LEADING_MENTION);
    if (m) {
      const username = m[1].replace(/\.+$/, '').trim();
      if (username) return { username, floor: toFloor(m[2], m[3], m[4]) };
    }
    return null;
  }
  const html = reply.contentRendered ?? '';
  const h = html.match(HTML_LEADING_MENTION);
  if (h) {
    const name = stripHtml(h[1]).trim();
    if (name) return { username: name, floor: toFloor(h[2], h[3]) };
  }
  return null;
}

/**
 * Reddit 风格对话树行元数据（1:1 移植自 `/Users/dododook/Downloads/v2ex/V2EX/Core/ReplyThreading.swift`）
 */
export interface ReplyThreadRow {
  reply: Reply;
  replyIndex: number;
  floor: number;
  depth: number;
  parentReplyId: number | null;
  parentFloor: number | null;
  /** 父楼层已直接绘制在上方，隐藏重复引用框并剥离句首冗余 @提及 / 引用块 */
  hidesQuote: boolean;
  /**
   * 长度为 `depth` 的布尔数组（索引 `k` 对应 `depth = k` 祖先的竖向脊线）：
   * `true` 表示该祖先在后续行仍有未结束的兄弟子树，脊线需贯穿整行高度。
   */
  ancestorContinues: boolean[];
  /** 当前回复下方紧跟可见子回复，需从当前头像底部向下延伸自身脊线 */
  extendsOwnLine: boolean;
  /** 是否拥有至少一条子回复（含已折叠状态） */
  hasChildren: boolean;
  /** 子树内所有后代回复总数 */
  descendantCount: number;
  /** 当前子树是否已被用户手动折叠 */
  isCollapsed: boolean;
  /** 是否为一棵顶层对话树的末尾行（Reddit 风格使用留白区分不同对话树） */
  isTreeEnd: boolean;
}

export const THREAD_GEOMETRY = {
  MAX_DEPTH: 4,
  INDENT_STEP: 24,
  BASE_LEADING: 16,
  TEXT_GAP: 8,
  ELBOW_RADIUS: 8,
  avatarSize(depth: number): number {
    return depth > 0 ? 24 : 32;
  },
  avatarLeadingX(depth: number): number {
    return this.BASE_LEADING + depth * this.INDENT_STEP;
  },
  avatarCenterX(depth: number): number {
    return this.avatarLeadingX(depth) + this.avatarSize(depth) / 2;
  },
} as const;

/**
 * 将平铺回复列表编排为 Reddit 风格父子嵌套对话树（兼容 NodeSeek 置顶热评楼层与分页列表）。
 */
export function buildReplyThreadRows(
  replies: readonly Reply[],
  opUsername?: string,
  collapsedReplyIds: ReadonlySet<number> = new Set(),
): {
  rows: ReplyThreadRow[];
  parentByReplyId: Map<number, number>;
  quotesMap: Map<number, QuotedReply[]>;
} {
  const quotesMap = buildReplyQuotesMap(replies, opUsername);
  const count = replies.length;
  const parentByReplyId = new Map<number, number>();

  if (count === 0) {
    return { rows: [], parentByReplyId, quotesMap };
  }

  const parentIdx = new Array<number>(count).fill(-1);
  const childrenIdx: number[][] = Array.from({ length: count }, () => []);
  const latestIdxByUser = new Map<string, number>();
  const idxByFloor = new Map<number, number>();

  for (let i = 0; i < count; i += 1) {
    const reply = replies[i];
    const floor = reply.floor ?? i + 1;
    const lead = extractLeadingMention(reply);
    if (lead) {
      const targetLower = lead.username.toLowerCase();
      let target: number | undefined;
      if (lead.floor !== undefined && lead.floor > 0) {
        const byFloor = idxByFloor.get(lead.floor);
        if (
          byFloor !== undefined &&
          replies[byFloor].member.username.toLowerCase() === targetLower
        ) {
          target = byFloor;
        }
      }
      // Floor 0 (or OP without floor) means replying to the main post -> stays top-level.
      if (target === undefined && lead.floor !== 0) {
        target = latestIdxByUser.get(targetLower);
      }
      if (target !== undefined && target < i) {
        parentIdx[i] = target;
        childrenIdx[target].push(i);
        parentByReplyId.set(reply.id, replies[target].id);
      }
    }
    latestIdxByUser.set(reply.member.username.toLowerCase(), i);
    idxByFloor.set(floor, i);
  }

  // Reverse pass sums descendant count for each subtree in O(N)
  const descendants = new Array<number>(count).fill(0);
  for (let i = count - 1; i >= 0; i -= 1) {
    const p = parentIdx[i];
    if (p >= 0) {
      descendants[p] += descendants[i] + 1;
    }
  }

  const maxDepth = THREAD_GEOMETRY.MAX_DEPTH;
  const depthOf = (idx: number): number => {
    let d = 0;
    let cur = idx;
    let hops = 0;
    while (parentIdx[cur] >= 0 && hops < 12) {
      d += 1;
      cur = parentIdx[cur];
      hops += 1;
    }
    return Math.min(d, maxDepth);
  };

  const order: { index: number; depth: number }[] = [];
  const seen = new Set<number>();

  const walk = (idx: number, hidden: boolean) => {
    if (seen.has(idx)) return;
    seen.add(idx);
    if (!hidden) {
      order.push({ index: idx, depth: depthOf(idx) });
    }
    const isSelfCollapsed = collapsedReplyIds.has(replies[idx].id);
    const hideChildren = hidden || isSelfCollapsed;
    for (const child of childrenIdx[idx]) {
      walk(child, hideChildren);
    }
  };

  for (let i = 0; i < count; i += 1) {
    if (parentIdx[i] < 0) {
      walk(i, false);
    }
  }
  for (let i = 0; i < count; i += 1) {
    walk(i, false);
  }

  // Backward scan computes Reddit ancestor spine continuation flags
  const continuesByOffset: boolean[][] = Array.from({ length: order.length }, () => []);
  const pending = new Array<boolean>(maxDepth + 2).fill(false);

  for (let offset = order.length - 1; offset >= 0; offset -= 1) {
    const d = order[offset].depth;
    if (d > 0) {
      const flags: boolean[] = [];
      for (let level = 1; level <= d; level += 1) {
        flags.push(pending[level]);
      }
      continuesByOffset[offset] = flags;
    }
    pending[d] = true;
    for (let level = d + 1; level < pending.length; level += 1) {
      pending[level] = false;
    }
  }

  const rows: ReplyThreadRow[] = order.map((item, offset) => {
    const reply = replies[item.index];
    const floor = reply.floor ?? item.index + 1;
    const pIdx = parentIdx[item.index];
    const parentReply = pIdx >= 0 ? replies[pIdx] : null;
    const parentFloor = parentReply ? (parentReply.floor ?? pIdx + 1) : null;
    const linked = pIdx >= 0;
    const extendsOwnLine = offset + 1 < order.length && order[offset + 1].depth > item.depth;
    const hasChildren = childrenIdx[item.index].length > 0;
    const isCollapsed = hasChildren && collapsedReplyIds.has(reply.id);
    const isTreeEnd = offset + 1 >= order.length || order[offset + 1].depth === 0;

    return {
      reply,
      replyIndex: item.index,
      floor,
      depth: item.depth,
      parentReplyId: parentReply ? parentReply.id : null,
      parentFloor,
      hidesQuote: linked,
      ancestorContinues: continuesByOffset[offset],
      extendsOwnLine,
      hasChildren,
      descendantCount: descendants[item.index],
      isCollapsed,
      isTreeEnd,
    };
  });

  return { rows, parentByReplyId, quotesMap };
}

const LEADING_MD_BLOCKQUOTE_REGEX = /^(?:\s*>[^\n]*(?:\n|$))+\s*/;
const LEADING_MD_MENTION_REGEX =
  /^\s*@([^\s@[\]()<>#,;:!?"'`~|\\/，。：；！？、（）【】《》“”‘’]{1,32})(?:[ \t]*(?:\[#\d{1,5}\]\([^)]*\)|#\d{1,5}|\d{1,5}\s*楼))?[ \t,:;.!?：，；。！？]*/;

const LEADING_HTML_BLOCKQUOTE_REGEX = /^\s*<blockquote\b[^>]*>[\s\S]*?<\/blockquote>\s*/i;
const LEADING_HTML_P_MENTION_REGEX =
  /^(\s*<p\b[^>]*>)\s*@?(?:[ \t]|&nbsp;)*<a\b[^>]+href=["'][^"']*\/(?:space|member)\/[^"'#?]+["'][^>]*>[\s\S]*?<\/a>(?:(?:[ \t]|&nbsp;)*(?:<a\b[^>]*href=["'][^"']*#\d{1,5}["'][^>]*>[\s\S]*?<\/a>|#\d{1,5}|\d{1,5}(?:[ \t]|&nbsp;)*楼))?(?:[ \t,:：，]|&nbsp;)*/i;

/**
 * 在树状嵌套模式下，子回复已紧贴父回复下方显示，剥离句首重复的引用块或 `@父楼层` 前缀（若剥离后为空则保留原文）。
 */
export function stripLeadingQuoteForNestedReply(
  reply: Pick<Reply, 'content' | 'contentRendered'>,
): { content: string; contentRendered?: string } {
  let nextContent = reply.content ?? '';
  if (nextContent) {
    let candidate = nextContent.replace(LEADING_MD_BLOCKQUOTE_REGEX, '');
    candidate = candidate.replace(LEADING_MD_MENTION_REGEX, '').trim();
    if (candidate.length > 0) {
      nextContent = candidate;
    }
  }

  let nextHtml = reply.contentRendered;
  if (nextHtml) {
    let htmlCandidate = nextHtml.replace(LEADING_HTML_BLOCKQUOTE_REGEX, '');
    htmlCandidate = htmlCandidate.replace(LEADING_HTML_P_MENTION_REGEX, '$1');
    // Remove empty leading <p></p> if paragraph only held the mention
    htmlCandidate = htmlCandidate
      .replace(/^\s*<p\b[^>]*>\s*(?:<br\s*\/?>\s*)*<\/p>\s*/i, '')
      .trim();
    if (stripHtml(htmlCandidate).trim().length > 0 || /<img\b/i.test(htmlCandidate)) {
      nextHtml = htmlCandidate;
    }
  }

  return {
    content: nextContent,
    contentRendered: nextHtml,
  };
}
