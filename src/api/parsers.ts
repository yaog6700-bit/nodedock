import { extractCsrfTokenFromHtml, notifyAccountObserved } from '@/api/client';
import { DEFAULT_API_HOST, getNodeSeekCategory, getNodeSeekNodesList } from '@/api/config';
import type {
  Member,
  MemberRepliesResult,
  NodeSummary,
  NotificationItem,
  NotificationKind,
  PaginatedResult,
  RawNotification,
  Reply,
  TopicDetail,
  TopicSummary,
} from '@/api/types';
import { recordClientBadgeUser } from '@/store/clientBadgeStore';
import { hasClientBadgeStamp, stripClientBadgeStamp } from '@/utils/clientBadgeStamp';
import { normalizeAvatarUrl } from '@/utils/format';

const HTML_ENTITY_MAP: Record<string, string> = {
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&#39;': "'",
  '&apos;': "'",
  '&nbsp;': ' ',
  '&rsaquo;': '›',
  '&raquo;': '»',
  '&middot;': '·',
};

function decodeCodePointEntity(rawMatch: string, cp: number): string {
  if (!Number.isSafeInteger(cp) || cp <= 0 || cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff)) {
    return rawMatch;
  }
  return String.fromCodePoint(cp);
}

export function decodeHtmlEntities(input: string): string {
  if (!input) return '';
  return input
    .replace(
      /&(?:amp|lt|gt|quot|#39|apos|nbsp|rsaquo|raquo|middot);/g,
      (m) => HTML_ENTITY_MAP[m] ?? m,
    )
    .replace(/&#(\d+);/g, (m, num: string) => decodeCodePointEntity(m, Number(num)))
    .replace(/&#x([0-9a-fA-F]+);/g, (m, hex: string) =>
      decodeCodePointEntity(m, parseInt(hex, 16)),
    );
}

export function stripHtml(html?: string | null): string {
  if (!html) return '';
  return decodeHtmlEntities(
    html
      .replace(/<span[^>]*data-ansicode=["']27["'][^>]*><\/span>\[[0-9;]*[A-Za-z]/gi, '')
      .replace(/\u001b\[[0-9;]*[A-Za-z]/g, '')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/p>/gi, '\n')
      .replace(/<[^>]+>/g, ''),
  )
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function stripCdata(raw: string): string {
  const trimmed = raw.trim();
  const cdataMatch = trimmed.match(/^<!\[CDATA\[([\s\S]*?)\]\]>$/i);
  return cdataMatch ? cdataMatch[1] : trimmed;
}

function decodeBase64Utf8Permissive(base64Raw: string): string | null {
  const compact = base64Raw.replace(/\s+/g, '');
  if (!compact) return null;
  const standard = compact.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (standard.length % 4)) % 4;
  const padded = standard + '='.repeat(padLen);

  let binary: string;
  try {
    binary = atob(padded);
  } catch {
    return null;
  }

  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }

  try {
    if (typeof TextDecoder !== 'undefined') {
      return new TextDecoder('utf-8').decode(bytes);
    }
  } catch {
    // fall through to manual UTF-8 decode
  }

  let out = '';
  let i = 0;
  while (i < bytes.length) {
    const b0 = bytes[i];
    if (b0 < 0x80) {
      out += String.fromCharCode(b0);
      i += 1;
    } else if ((b0 & 0xe0) === 0xc0 && i + 1 < bytes.length) {
      const cp = ((b0 & 0x1f) << 6) | (bytes[i + 1] & 0x3f);
      out += String.fromCodePoint(cp);
      i += 2;
    } else if ((b0 & 0xf0) === 0xe0 && i + 2 < bytes.length) {
      const cp = ((b0 & 0x0f) << 12) | ((bytes[i + 1] & 0x3f) << 6) | (bytes[i + 2] & 0x3f);
      out += String.fromCodePoint(cp);
      i += 3;
    } else if ((b0 & 0xf8) === 0xf0 && i + 3 < bytes.length) {
      const cp =
        ((b0 & 0x07) << 18) |
        ((bytes[i + 1] & 0x3f) << 12) |
        ((bytes[i + 2] & 0x3f) << 6) |
        (bytes[i + 3] & 0x3f);
      out += String.fromCodePoint(cp);
      i += 4;
    } else {
      i += 1;
    }
  }
  return out;
}

export interface NodeSeekTempScriptUser {
  member_id?: number;
  member_name?: string;
  isAdmin?: boolean;
  rank?: number;
  coin?: number;
  stardust?: number;
  bio?: string | null;
  created_at?: string;
  nPost?: number;
  nComment?: number;
  follows?: number;
  fans?: number;
  collectionCount?: number;
  avatar?: string;
  roles?: (string | { name?: string; title?: string })[];
  unViewedCount?: {
    message?: number;
    atMe?: number;
    reply?: number;
    all?: number;
  };
}

export interface NodeSeekTempScriptComment {
  commentId?: number | string;
  hot?: boolean;
  pined?: boolean;
  floorIndex?: number;
  poster?: {
    name?: string;
    uid?: number;
    info?: string;
    avatar?: string;
    profile?: string;
    isOp?: boolean;
    isMe?: boolean;
    isAdmin?: boolean;
    roles?: (string | { name?: string; title?: string })[];
  };
  time?: {
    createdDate?: string;
    createdDateFormated?: string;
    editedDate?: string | null;
    editedDateFormated?: string | null;
    createdDateRel?: string;
    editedDateRel?: string | null;
  };
  markdown?: string;
  liked?: boolean;
  disliked?: boolean;
  upvoted?: boolean;
  likeCount?: number;
  dislikeCount?: number;
  upvoteCount?: number;
  signature?: string | null;
  blocked?: boolean;
}

export interface NodeSeekTempScriptPostData {
  category?: string;
  categoryWord?: string;
  categoryLink?: string;
  postId?: number;
  postPage?: number;
  rank?: number;
  title?: string;
  views?: string | number;
  postPageCount?: number;
  collectionCount?: number;
  collected?: boolean;
  op?: {
    uid?: number;
    name?: string;
  };
  locked?: number | boolean;
  award?: number | boolean;
  comments?: NodeSeekTempScriptComment[];
}

export interface NodeSeekTempScriptRoot {
  user?: NodeSeekTempScriptUser;
  postData?: NodeSeekTempScriptPostData;
  commmentPerPage?: number;
  csrfToken?: string;
  allCategory?: {
    key?: string;
    cn_text?: string;
  }[];
}

export function parseNodeSeekTempScript(html: string): NodeSeekTempScriptRoot | null {
  if (!html) return null;

  let root: NodeSeekTempScriptRoot | null = null;

  const tempMatch = html.match(/<script[^>]*\bid=["']temp-script["'][^>]*>([\s\S]*?)<\/script>/i);
  if (tempMatch?.[1]) {
    const rawText = tempMatch[1].trim();
    const jsonText = rawText.startsWith('{') ? rawText : decodeBase64Utf8Permissive(rawText);
    if (jsonText) {
      try {
        const parsed = JSON.parse(jsonText) as unknown;
        if (parsed && typeof parsed === 'object') {
          root = parsed as NodeSeekTempScriptRoot;
        }
      } catch {
        // ignore invalid temp-script
      }
    }
  }

  if (!root) {
    const capturedMatch = html.match(
      /<script[^>]*\bid=["']nodeseek-captured-config["'][^>]*>([\s\S]*?)<\/script>/i,
    );
    if (capturedMatch?.[1]) {
      try {
        const parsed = JSON.parse(capturedMatch[1].trim()) as unknown;
        if (parsed && typeof parsed === 'object') {
          root = parsed as NodeSeekTempScriptRoot;
        }
      } catch {
        // ignore
      }
    }
  }

  const csrfToken = extractCsrfTokenFromHtml(html) ?? root?.csrfToken;

  if (root?.user?.member_id && root.user.member_name) {
    const uid = Number(root.user.member_id);
    const unread = root.user.unViewedCount;
    const totalUnread = unread
      ? Math.max(unread.all ?? 0, (unread.atMe ?? 0) + (unread.reply ?? 0) + (unread.message ?? 0))
      : undefined;
    notifyAccountObserved({
      uid,
      username: root.user.member_name,
      avatar: normalizeAvatarUrl(root.user.avatar ?? `/avatar/${uid}.png`),
      rank: typeof root.user.rank === 'number' ? root.user.rank : undefined,
      coin: typeof root.user.coin === 'number' ? root.user.coin : undefined,
      stardust: typeof root.user.stardust === 'number' ? root.user.stardust : undefined,
      csrfToken: csrfToken ?? undefined,
      unreadCount: totalUnread,
    });
  }

  return root;
}

export function parseIsoOrDateToUnixSeconds(
  dateStr?: string | null,
  fallbackSeconds?: number,
): number {
  if (!dateStr) return fallbackSeconds ?? Math.floor(Date.now() / 1000);
  const trimmed = dateStr.trim();
  if (!trimmed) return fallbackSeconds ?? Math.floor(Date.now() / 1000);

  // 优先匹配无时区后缀的 "2026-04-27 13:46:32" / "2026/04/27 13:46"（NodeSeek 固定使用东八区 UTC+8），
  // 必须放在 Date.parse 之前，否则 JS 引擎会按设备当前本地时区直接解析导致跨时区时间偏移。
  const localMatch = trimmed.match(
    /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})[T\s](\d{1,2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?$/,
  );
  if (localMatch) {
    const iso = `${localMatch[1]}-${localMatch[2].padStart(2, '0')}-${localMatch[3].padStart(2, '0')}T${localMatch[4].padStart(2, '0')}:${localMatch[5]}:${localMatch[6] ?? '00'}+08:00`;
    const ms = Date.parse(iso);
    if (!Number.isNaN(ms) && ms > 0) {
      return Math.floor(ms / 1000);
    }
  }

  const directMs = Date.parse(trimmed);
  if (!Number.isNaN(directMs) && directMs > 0) {
    return Math.floor(directMs / 1000);
  }

  // Handle relative strings like "24s ago", "5min ago", "2h ago", "3d ago"
  const nowSec = Math.floor(Date.now() / 1000);
  const relMatch = trimmed.match(/^(\d+)\s*(s|sec|min|m|h|hr|hour|d|day)s?\s*ago$/i);
  if (relMatch) {
    const val = Number(relMatch[1]);
    const unit = relMatch[2].toLowerCase();
    if (unit.startsWith('s')) return Math.max(1, nowSec - val);
    if (unit.startsWith('m')) return Math.max(1, nowSec - val * 60);
    if (unit.startsWith('h')) return Math.max(1, nowSec - val * 3600);
    if (unit.startsWith('d')) return Math.max(1, nowSec - val * 86400);
  }

  return fallbackSeconds ?? nowSec;
}

/**
 * 清理 NodeSeek 帖子 HTML 中的终端 ANSI 控制序列、魔法标签页结构及相对链接，
 * 以便 RichContent 渲染清晰可读的图文与代码块。
 */
export function cleanNodeSeekContentHtml(rawHtml?: string | null): string {
  if (!rawHtml) return '';

  let cleaned = rawHtml
    // Strip NodeSeek ANSI escape span markers: <span data-ansicode="27"></span>[36m
    .replace(/<span[^>]*data-ansicode=["']27["'][^>]*><\/span>\[[0-9;]*[A-Za-z]/gi, '')
    .replace(/\u001b\[[0-9;]*[A-Za-z]/g, '')
    // Convert nsk-magic-tab-title into readable bold heading paragraphs
    .replace(
      /<div[^>]*class=["'][^"']*nsk-magic-tab-title[^"']*["'][^>]*>([\s\S]*?)<\/div>/gi,
      '<p><strong>$1</strong></p>',
    )
    // Unwrap NodeSeek external redirect links /jump?to=...
    .replace(
      /href=(["'])(?:https?:\/\/www\.nodeseek\.com)?\/jump\?to=([^"'&]+)[^"']*\1/gi,
      (_m, q: string, encoded: string) => {
        try {
          return `href=${q}${decodeURIComponent(encoded)}${q}`;
        } catch {
          return _m;
        }
      },
    )
    // Normalize relative src="/..." and href="/..."
    .replace(/\b(src|href)=(["'])(\/(?!\/)[^"']*)\2/gi, `$1=$2${DEFAULT_API_HOST}$3$2`);

  return cleaned.trim();
}

const XHJ_PNG_CODES = new Set([
  '001',
  '002',
  '003',
  '005',
  '006',
  '007',
  '011',
  '022',
  '024',
  '025',
  '031',
  '032',
]);

export function resolveNodeSeekStickerTokenUrl(
  token: string,
  renderedAltMap?: ReadonlyMap<string, string>,
): string | null {
  const normalized = token.trim();
  if (!normalized) return null;

  const fromHtml = renderedAltMap?.get(normalized) ?? renderedAltMap?.get(normalized.toLowerCase());
  if (fromHtml) return fromHtml;

  const lower = normalized.toLowerCase();
  let m = lower.match(/^ac(\d{2}|\d{4})$/);
  if (m) {
    return `${DEFAULT_API_HOST}/static/image/sticker/ac/${m[1]}.png`;
  }
  m = lower.match(/^yct(\d{3})$/);
  if (m) {
    return `${DEFAULT_API_HOST}/static/image/sticker/yct/${m[1]}.gif`;
  }
  m = lower.match(/^xhj(\d{3})$/);
  if (m) {
    const ext = XHJ_PNG_CODES.has(m[1]) ? 'png' : 'gif';
    return `${DEFAULT_API_HOST}/static/image/sticker/xhj/${m[1]}.${ext}`;
  }
  m = lower.match(/^emoji(\d{2})$/);
  if (m) {
    return `${DEFAULT_API_HOST}/static/image/sticker/emoji/${m[1]}.png`;
  }
  return null;
}

function extractImgAltToSrcMap(renderedHtml?: string | null): Map<string, string> | undefined {
  if (!renderedHtml || !renderedHtml.includes('<img')) return undefined;
  const map = new Map<string, string>();
  const imgRegex = /<img\b[^>]*>/gi;
  let match: RegExpExecArray | null;
  while ((match = imgRegex.exec(renderedHtml)) !== null) {
    const tag = match[0];
    const srcMatch = tag.match(/\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
    const altMatch = tag.match(/\balt\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
    const rawSrc = (srcMatch?.[1] ?? srcMatch?.[2] ?? '').trim();
    const rawAlt = (altMatch?.[1] ?? altMatch?.[2] ?? '').trim();
    if (!rawSrc || !rawAlt) continue;
    const fullSrc = rawSrc.startsWith('//')
      ? `https:${rawSrc}`
      : rawSrc.startsWith('/')
        ? `${DEFAULT_API_HOST}${rawSrc}`
        : rawSrc;
    if (/^https?:\/\//i.test(fullSrc)) {
      map.set(rawAlt, fullSrc);
      map.set(rawAlt.toLowerCase(), fullSrc);
    }
  }
  return map.size > 0 ? map : undefined;
}

export function replaceNodeSeekStickerTokens(
  markdown: string,
  renderedHtml?: string | null,
): string {
  if (!markdown || !markdown.includes(':')) return markdown;
  const altMap = extractImgAltToSrcMap(renderedHtml);
  return markdown.replace(
    /(```[\s\S]*?```|~~~[\s\S]*?~~~|`[^`\n]+`)|:([a-zA-Z]{2,12}\d{2,4}):/g,
    (full, codeBlock?: string, token?: string) => {
      if (codeBlock || !token) return full;
      const stickerUrl = resolveNodeSeekStickerTokenUrl(token, altMap);
      return stickerUrl ? `![${token}](${stickerUrl})` : full;
    },
  );
}

export function cleanNodeSeekMarkdown(rawMd?: string | null, renderedHtml?: string | null): string {
  if (!rawMd) return '';
  // 保护 ```ansi / ~~~ansi 终端代码块内的原始 ESC(\u001b) 与退格(\u0008)控制序列，供原生离线 xterm 渲染彩色终端报告图
  const ansiBlocks: string[] = [];
  const masked = rawMd.replace(/(```+|~~~+)ansi\b[^\n]*\n[\s\S]*?\1/gi, (block) => {
    const idx = ansiBlocks.length;
    ansiBlocks.push(block);
    return `\u0000ANSI_BLOCK_${idx}\u0000`;
  });

  const cleaned = masked
    .replace(/\u001b\[[0-9;]*[A-Za-z]/g, '')
    .replace(/\]\(\/jump\?to=([^)&]+)[^)]*\)/gi, (_m, encoded: string) => {
      try {
        return `](${decodeURIComponent(encoded)})`;
      } catch {
        return _m;
      }
    })
    .replace(/!\[([^\]]*)\]\((\/(?!\/)[^)]+)\)/g, `![$1](${DEFAULT_API_HOST}$2)`)
    .replace(/\u0000ANSI_BLOCK_(\d+)\u0000/g, (_, idx: string) => ansiBlocks[Number(idx)] ?? '')
    .trim();

  return replaceNodeSeekStickerTokens(cleaned, renderedHtml);
}

function extractBalancedElements(
  html: string,
  tagName: string,
  openTagFilter: RegExp,
): { attrs: string; innerHtml: string; outerHtml: string }[] {
  const results: { attrs: string; innerHtml: string; outerHtml: string }[] = [];
  const tagRegex = new RegExp(`<(\\/)?${tagName}\\b([^>]*)>`, 'gi');
  let searchFrom = 0;

  while (searchFrom < html.length) {
    tagRegex.lastIndex = searchFrom;
    const firstMatch = tagRegex.exec(html);
    if (!firstMatch) break;

    const isClosing = Boolean(firstMatch[1]);
    const attrs = firstMatch[2] ?? '';
    if (isClosing || !openTagFilter.test(attrs)) {
      searchFrom = tagRegex.lastIndex;
      continue;
    }

    const outerStart = firstMatch.index;
    const innerStart = tagRegex.lastIndex;
    let depth = 1;
    let innerEnd = -1;
    let outerEnd = -1;

    while (depth > 0) {
      const nextTag = tagRegex.exec(html);
      if (!nextTag) break;
      const selfClosing = /\/\s*$/.test(nextTag[2] ?? '');
      if (nextTag[1]) {
        depth -= 1;
        if (depth === 0) {
          innerEnd = nextTag.index;
          outerEnd = tagRegex.lastIndex;
        }
      } else if (!selfClosing) {
        depth += 1;
      }
    }

    if (innerEnd >= innerStart && outerEnd > innerEnd) {
      results.push({
        attrs,
        innerHtml: html.slice(innerStart, innerEnd),
        outerHtml: html.slice(outerStart, outerEnd),
      });
      searchFrom = outerEnd;
    } else {
      searchFrom = innerStart;
    }
  }

  return results;
}

export function detectNotificationKind(plainText: string): NotificationKind {
  const lower = plainText.toLowerCase();
  if (plainText.includes('鸡腿') || plainText.includes('点赞') || lower.includes('thank')) {
    return 'thank';
  }
  if (plainText.includes('收藏') || lower.includes('collect')) {
    return 'collect';
  }
  if (plainText.includes('提到') || plainText.includes('@') || lower.includes('mention')) {
    return 'mention';
  }
  if (plainText.includes('回复') || plainText.includes('评论') || lower.includes('repl')) {
    return 'reply';
  }
  return 'other';
}

export function parseNotification(raw: RawNotification): NotificationItem {
  const html = raw.text ?? '';
  const plainText = stripHtml(html).replace(/\s+/g, ' ').trim();
  const kind = detectNotificationKind(plainText);

  const memberMatch = html.match(/href="\/(?:space|member)\/([^"#?]+)"/i);
  const actorUsername = raw.member?.username || memberMatch?.[1] || 'NodeSeek 用户';

  const topicMatch = html.match(/href="\/(?:post-|t\/)(\d+)[^"]*"[^>]*>([\s\S]*?)<\/a>/i);
  const topicId = topicMatch ? Number(topicMatch[1]) : undefined;
  const topicTitle = topicMatch ? stripHtml(topicMatch[2]) : undefined;

  const payload = raw.payload
    ? decodeHtmlEntities(raw.payload).trim()
    : raw.payload_rendered
      ? stripHtml(raw.payload_rendered)
      : undefined;

  return {
    id: raw.id,
    kind,
    actorUsername,
    actorAvatar: normalizeAvatarUrl(raw.member?.avatar),
    topicId,
    topicTitle,
    summary: plainText,
    payload: payload || undefined,
    created: raw.created,
    rawText: html,
  };
}

export function parseOnceFromHtml(html: string): string | undefined {
  return extractCsrfTokenFromHtml(html) ?? undefined;
}

export interface ParsedNodeSeekUser {
  uid?: number;
  username: string;
  avatar?: string;
  once?: string;
  rank?: number;
  coin?: number;
  stardust?: number;
  unreadNotifications?: number;
}

export function parseWebUserFromHtml(html: string): ParsedNodeSeekUser | null {
  const csrfToken = extractCsrfTokenFromHtml(html) ?? undefined;
  const tempRoot = parseNodeSeekTempScript(html);

  if (tempRoot?.user?.member_id && tempRoot.user.member_name) {
    const uid = Number(tempRoot.user.member_id);
    const unread = tempRoot.user.unViewedCount;
    const unreadNotifications = unread
      ? Math.max(unread.all ?? 0, (unread.atMe ?? 0) + (unread.reply ?? 0) + (unread.message ?? 0))
      : undefined;
    return {
      uid,
      username: tempRoot.user.member_name,
      avatar: normalizeAvatarUrl(tempRoot.user.avatar ?? `/avatar/${uid}.png`),
      once: csrfToken,
      rank: tempRoot.user.rank,
      coin: tempRoot.user.coin,
      stardust: tempRoot.user.stardust,
      unreadNotifications,
    };
  }

  // Fallback to right-panel .user-card DOM (matches XPathRules.accountUserCard)
  const userCardBlocks = extractBalancedElements(
    html,
    'div',
    /\bclass=["'][^"']*\buser-card\b[^"']*["']/i,
  );
  const cardHtml = userCardBlocks[0]?.innerHtml;
  if (!cardHtml) {
    return null;
  }

  const usernameMatch =
    cardHtml.match(/<a[^>]*\bclass=["'][^"']*\bUsername\b[^"']*["'][^>]*>([\s\S]*?)<\/a>/i) ??
    cardHtml.match(/<a[^>]*\bhref=["']\/space\/\d+["'][^>]*>([\s\S]*?)<\/a>/i);
  const uidMatch = cardHtml.match(/href=["']\/space\/(\d+)["']/i);
  const avatarMatch = cardHtml.match(/<img[^>]*\bsrc=["']([^"']*\/avatar\/[^"']+)["']/i);

  const username =
    stripHtml(usernameMatch?.[1]) || avatarMatch?.[1]?.match(/alt=["']([^"']+)["']/i)?.[1];
  if (!username) {
    return null;
  }

  const uid = uidMatch ? Number(uidMatch[1]) : undefined;
  const rankMatch = cardHtml.match(/等级\s*Lv\.?\s*(\d+)/i);
  const coinMatch = cardHtml.match(/鸡腿\s*(\d+)/i);
  const stardustMatch = cardHtml.match(/星辰\s*(\d+)/i);

  const hasRedBell = /href=["']\/notification["'][\s\S]{0,220}color\s*:\s*rgb\(\s*243/i.test(html);

  const parsedUser: ParsedNodeSeekUser = {
    uid,
    username,
    avatar: normalizeAvatarUrl(avatarMatch?.[1] ?? (uid ? `/avatar/${uid}.png` : undefined)),
    once: csrfToken,
    rank: rankMatch ? Number(rankMatch[1]) : undefined,
    coin: coinMatch ? Number(coinMatch[1]) : undefined,
    stardust: stardustMatch ? Number(stardustMatch[1]) : undefined,
    unreadNotifications: hasRedBell ? 1 : undefined,
  };

  if (uid) {
    notifyAccountObserved({
      uid,
      username,
      avatar: parsedUser.avatar,
      rank: parsedUser.rank,
      coin: parsedUser.coin,
      stardust: parsedUser.stardust,
      csrfToken,
    });
  }

  return parsedUser;
}

export function parseProblemItemsFromHtml(html: string): string[] {
  const msg = parseMessageFromHtml(html);
  return msg ? [msg] : [];
}

export function parseProblemFromHtml(html: string): string | undefined {
  return parseMessageFromHtml(html);
}

export function parseMessageFromHtml(html: string): string | undefined {
  if (html.includes('本帖需要注册用户才能查看') || html.includes('需要注册用户才能查看')) {
    return '本帖需要登录 NodeSeek 账号后才能查看';
  }
  const restrictedMatch = html.match(/权限不足[^<"]*/i);
  if (restrictedMatch) {
    return stripHtml(restrictedMatch[0]);
  }
  return undefined;
}

export function parseMainNoticeFromHtml(_html: string): string | undefined {
  return undefined;
}

export interface ParsedSigninForm {
  isRateLimited: boolean;
  formUnavailable: boolean;
  problem?: string;
  once?: string;
  usernameField?: string;
  passwordField?: string;
  codeField?: string;
}

export function parseSigninFormHtml(html: string): ParsedSigninForm {
  return {
    isRateLimited: false,
    formUnavailable: true,
    once: extractCsrfTokenFromHtml(html) ?? undefined,
  };
}

export function parseWebNotificationsHtml(
  _html: string,
  page: number,
): PaginatedResult<NotificationItem> {
  return {
    items: [],
    page,
    hasMore: false,
    source: 'web',
  };
}

export function parseMemberRepliesHtml(_html: string, page: number): MemberRepliesResult {
  return {
    items: [],
    isPrivate: false,
    page,
    hasMore: false,
  };
}

/**
 * 解析 NodeSeek 帖子列表 HTML（首页、板块列表、搜索结果页通用，参考 KannaNodeSeekParser.parsePostList）
 */
export function parseNodeSeekPostListHtml(
  html: string,
  page = 1,
  fallbackNode?: { name: string; title: string },
): PaginatedResult<TopicSummary> {
  // Side-effect: opportunistically extract logged-in user balance/session if present
  parseNodeSeekTempScript(html);

  const items: TopicSummary[] = [];
  const seenIds = new Set<number>();

  const liItems = extractBalancedElements(
    html,
    'li',
    /\bclass=["'][^"']*\bpost-list-item\b[^"']*["']/i,
  );
  const articleItems = extractBalancedElements(
    html,
    'article',
    /\bclass=["'][^"']*\bpost-item\b[^"']*["']/i,
  );

  const containers = [...liItems, ...articleItems];

  for (const container of containers) {
    const block = container.innerHtml;

    const titleLinkMatch =
      block.match(
        /<div[^>]*\bclass=["'][^"']*\bpost-title\b[^"']*["'][^>]*>[\s\S]*?<a[^>]*\bhref=["']([^"']*\/post[-/]\d+[^"']*)["'][^>]*>([\s\S]*?)<\/a>/i,
      ) ??
      block.match(
        /<a[^>]*\bhref=["']([^"']*\/post[-/]\d+[^"']*)["'][^>]*\bclass=["'][^"']*\bpost-title\b[^"']*["'][^>]*>([\s\S]*?)<\/a>/i,
      ) ??
      block.match(/<a[^>]*\bhref=["']([^"']*\/post[-/]\d+[^"']*)["'][^>]*>([\s\S]*?)<\/a>/i);

    if (!titleLinkMatch) continue;

    const href = titleLinkMatch[1];
    const idMatch = href.match(/post[-/](\d+)/i);
    const id = idMatch ? Number(idMatch[1]) : 0;
    if (!id || seenIds.has(id)) continue;

    const title = stripHtml(titleLinkMatch[2]).replace(/\s+/g, ' ').trim();
    if (!title) continue;

    seenIds.add(id);

    const uidMatch =
      block.match(/\bdata-uid=["'](\d+)["']/i) ?? block.match(/href=["']\/space\/(\d+)["']/i);
    const uid = uidMatch ? Number(uidMatch[1]) : undefined;

    const avatarMatch = block.match(/<img[^>]*\bsrc=["']([^"']*\/avatar\/[^"']+)["']/i);
    const authorMatch =
      block.match(
        /\bclass=["'][^"']*\binfo-author\b[^"']*["'][^>]*>[\s\S]*?<a[^>]*>([\s\S]*?)<\/a>/i,
      ) ??
      block.match(/\bclass=["'][^"']*\bpost-author\b[^"']*["'][^>]*>([\s\S]*?)<\/[a-z0-9]+>/i) ??
      block.match(/<img[^>]*\balt=["']([^"']+)["'][^>]*\bclass=["'][^"']*avatar/i);
    const username = stripHtml(authorMatch?.[1]) || (uid ? `uid_${uid}` : 'NodeSeek');

    const viewsMatch =
      block.match(
        /\bclass=["'][^"']*\binfo-views\b[^"']*["'][^>]*>[\s\S]*?<span[^>]*>(\d+)<\/span>/i,
      ) ?? block.match(/title=["'](\d+)\s*views?["']/i);
    const views = viewsMatch ? Number(viewsMatch[1]) : undefined;

    const repliesMatch =
      block.match(
        /\bclass=["'][^"']*\binfo-comments-count\b[^"']*["'][^>]*>[\s\S]*?<span[^>]*>(\d+)<\/span>/i,
      ) ??
      block.match(/\btitle=["'](\d+)\s*comments?["'][^>]*\bclass=["'][^"']*info-comments-count/i) ??
      block.match(/\bclass=["'][^"']*\breply-count\b[^"']*["'][^>]*>[\s\S]*?(\d+)/i);
    const replies = repliesMatch ? Number(repliesMatch[1]) : 0;

    const lastReplyMatch = block.match(
      /\bclass=["'][^"']*\binfo-last-commenter\b[^"']*["'][^>]*>[\s\S]*?<a[^>]*>([\s\S]*?)<\/a>/i,
    );
    const lastReplyBy = stripHtml(lastReplyMatch?.[1]) || undefined;

    const timeTagMatch = block.match(/<time\b([^>]*)>([\s\S]*?)<\/time>/i);
    const timeAttrs = timeTagMatch?.[1] ?? '';
    const datetimeAttr =
      timeAttrs.match(/\bdatetime=["']([^"']+)["']/i)?.[1] ??
      timeAttrs.match(/\btitle=["']([^"']+)["']/i)?.[1];
    const relTimeText = stripHtml(timeTagMatch?.[2]);
    const timestamp = parseIsoOrDateToUnixSeconds(datetimeAttr || relTimeText);

    const catMatch = block.match(
      /<a[^>]*\bhref=["']\/categories\/([^"'/?#]+)["'][^>]*>([\s\S]*?)<\/a>/i,
    );
    const catSlug = catMatch?.[1]?.trim();
    const catTitle = stripHtml(catMatch?.[2]);
    const knownCat = getNodeSeekCategory(catSlug || catTitle);

    const node = knownCat
      ? { name: knownCat.name, title: knownCat.title }
      : catSlug
        ? { name: catSlug, title: catTitle || catSlug }
        : fallbackNode;

    const isPinned =
      /(?:xlink:)?href=["']#pin(?:-[a-z]+)?["']|name=["']pin["']|title=["']置顶["']|\bpined\b|\bpinned\b/i.test(
        block,
      );
    const lockMatch = block.match(/href=["']#lock["'][\s\S]{0,120}?<\/svg>\s*(\d+)?/i);
    const isLocked = Boolean(lockMatch);
    const requiredReadingLevel = lockMatch?.[1] ? Number(lockMatch[1]) : undefined;

    items.push({
      id,
      title,
      url: `${DEFAULT_API_HOST}/post-${id}-1`,
      replies,
      views,
      created: timestamp,
      lastTouched: timestamp,
      lastReplyBy,
      isPinned,
      isLocked,
      requiredReadingLevel,
      member: {
        id: uid,
        username,
        avatar: normalizeAvatarUrl(avatarMatch?.[1] ?? (uid ? `/avatar/${uid}.png` : undefined)),
        badges: extractAuthorBadgesFromHtml(block),
      },
      node,
    });
  }

  // Fallback link scan if custom layout page (e.g. search or minimal list) has /post-\d+ links
  if (items.length === 0) {
    const linkRegex = /<a[^>]*\bhref=["']([^"']*\/post-(\d+)-\d+[^"']*)["'][^>]*>([\s\S]*?)<\/a>/gi;
    let m: RegExpExecArray | null;
    while ((m = linkRegex.exec(html)) !== null) {
      const id = Number(m[2]);
      if (!id || seenIds.has(id)) continue;
      const title = stripHtml(m[3]).replace(/\s+/g, ' ').trim();
      if (!title || title.startsWith('#') || /^\d+$/.test(title)) continue;
      seenIds.add(id);
      items.push({
        id,
        title,
        url: `${DEFAULT_API_HOST}/post-${id}-1`,
        replies: 0,
        created: Math.floor(Date.now() / 1000),
        node: fallbackNode,
      });
    }
  }

  const hasNextPager =
    /<a\b[^>]*\bclass=["'][^"']*\bpager-next\b[^"']*["'][^>]*>/i.test(html) &&
    !/<a\b[^>]*\bclass=["'][^"']*\bpager-next\b[^"']*["'][^>]*aria-disabled=["']true["']/i.test(
      html,
    );

  return {
    items,
    page,
    hasMore: hasNextPager || items.length >= 30,
    source: 'web',
  };
}

export function parseWebTopicsHtml(
  html: string,
  page: number,
  fallbackNode?: { name: string; title: string },
): PaginatedResult<TopicSummary> {
  return parseNodeSeekPostListHtml(html, page, fallbackNode);
}

/**
 * 解析 NodeSeek 官方开放 RSS (`https://rss.nodeseek.com/`)
 */
export function parseNodeSeekRssXml(xml: string): TopicSummary[] {
  if (!xml) return [];
  const items: TopicSummary[] = [];
  const seenIds = new Set<number>();

  const itemRegex = /<item\b[^>]*>([\s\S]*?)<\/item>/gi;
  let match: RegExpExecArray | null;

  while ((match = itemRegex.exec(xml)) !== null) {
    const block = match[1];
    const readTag = (tag: string): string => {
      const m = block.match(new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)<\\/${tag}>`, 'i'));
      return m?.[1] ? stripCdata(m[1]) : '';
    };

    const link = stripHtml(readTag('link')) || stripHtml(readTag('guid'));
    const idMatch = link.match(/post[-/](\d+)/i);
    const id = idMatch ? Number(idMatch[1]) : 0;
    if (!id || seenIds.has(id)) continue;

    const rawTitle = readTag('title');
    const title = decodeHtmlEntities(stripCdata(rawTitle)).replace(/\s+/g, ' ').trim();
    if (!title) continue;

    seenIds.add(id);

    const creator =
      decodeHtmlEntities(readTag('dc:creator') || readTag('author')).trim() || 'NodeSeek';
    const rawCat = decodeHtmlEntities(readTag('category')).trim();
    const knownCat = getNodeSeekCategory(rawCat);
    const pubDate = readTag('pubDate');
    const created = parseIsoOrDateToUnixSeconds(pubDate);

    const descriptionHtml = readTag('content:encoded') || readTag('description');
    const cleanedHtml = descriptionHtml ? cleanNodeSeekContentHtml(descriptionHtml) : undefined;

    items.push({
      id,
      title,
      content: cleanedHtml ? stripHtml(cleanedHtml) : undefined,
      contentRendered: cleanedHtml,
      url: `${DEFAULT_API_HOST}/post-${id}-1`,
      replies: 0,
      created,
      lastTouched: created,
      member: {
        username: creator,
      },
      node: knownCat
        ? { name: knownCat.name, title: knownCat.title }
        : rawCat
          ? { name: rawCat.toLowerCase(), title: rawCat }
          : { name: 'daily', title: '日常' },
    });
  }

  return items;
}

export interface ParsedNodeSeekPostPage {
  detail: TopicDetail;
  repliesPage: PaginatedResult<Reply>;
  actionState: {
    mainCommentId?: number;
    isCollected: boolean;
    isThanked: boolean;
    isUpvoted?: boolean;
    isChickenLegged?: boolean;
    thankedReplyIds: number[];
    upvotedReplyIds?: number[];
    chickenLeggedReplyIds?: number[];
    replyThanksMap: Record<number, number>;
  };
}

const AUTHOR_BADGE_TAG_REGEX =
  /<(?:span|a|div|em|strong)\b([^>]*\bclass=["'][^"']*\b(?:nsk-badge|role-tag)\b[^"']*["'][^>]*)>([\s\S]*?)<\/(?:span|a|div|em|strong)>/gi;

const IGNORED_BADGE_CLASSES_REGEX = /\b(?:hot-badge|is-poster|pined-comment-badge)\b/i;

const NON_AUTHOR_TOPIC_BADGES = new Set([
  '楼主',
  'op',
  '热',
  '置顶',
  '只读',
  'readonly',
  'read-only',
  '锁定',
  '已锁定',
  '精华',
  '推荐',
]);

function normalizeRoleBadgeToken(raw: string): string | null {
  const cleaned = stripHtml(raw).replace(/\s+/g, ' ').trim();
  if (!cleaned) return null;
  const lower = cleaned.toLowerCase();
  if (NON_AUTHOR_TOPIC_BADGES.has(lower)) {
    return null;
  }
  switch (lower) {
    case 'admin':
    case 'administrator':
      return '管理';
    case 'superadmin':
      return '超管';
    case 'mod':
    case 'moderator':
      return '版主';
    case 'dev':
    case 'developer':
      return 'DEV';
    case 'sponsor':
      return '赞助';
    case 'vendor':
    case 'merchant':
      return '商家';
    case 'channel':
      return '频道';
    case 'bot':
      return 'BOT';
    case 'active':
      return '活跃';
    case 'arrange':
      return '公关策划';
    case 'contributor':
      return '贡献者';
    case 'reviewer':
    case 'audit':
      return '审核';
    case 'vip':
      return 'VIP';
    default:
      return cleaned;
  }
}

export function extractAuthorBadgesFromHtml(
  htmlSnippet?: string | null,
  rawRoles?: unknown,
  isAdmin?: boolean,
): string[] | undefined {
  const out: string[] = [];
  const seen = new Set<string>();
  const pushBadge = (candidate: string | null) => {
    if (!candidate) return;
    const dedupKey = candidate.toUpperCase();
    if (seen.has(dedupKey)) return;
    seen.add(dedupKey);
    out.push(candidate);
  };

  if (isAdmin) {
    pushBadge('管理');
  }

  let extractedFromHtml = false;
  if (htmlSnippet) {
    // 优先使用 SSR HTML 头部作者栏已本地化渲染好的徽章（如 active -> 活跃, arrange -> 公关策划），
    // 避免与 #temp-script 里的英文内部 role key 重复叠加导致双倍徽章。
    const articleIdx = htmlSnippet.search(/<article\b[^>]*\bpost-content\b/i);
    const headerScope = articleIdx > 0 ? htmlSnippet.slice(0, articleIdx) : htmlSnippet;
    AUTHOR_BADGE_TAG_REGEX.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = AUTHOR_BADGE_TAG_REGEX.exec(headerScope)) !== null) {
      const attrs = match[1] ?? '';
      if (IGNORED_BADGE_CLASSES_REGEX.test(attrs)) continue;
      const normalized = normalizeRoleBadgeToken(match[2] ?? '');
      if (normalized) {
        extractedFromHtml = true;
        pushBadge(normalized);
      }
    }
  }

  if (Array.isArray(rawRoles)) {
    for (const entry of rawRoles) {
      let rawText = '';
      if (typeof entry === 'string') {
        rawText = entry;
      } else if (entry && typeof entry === 'object') {
        const obj = entry as { title?: unknown; name?: unknown };
        rawText =
          typeof obj.title === 'string' ? obj.title : typeof obj.name === 'string' ? obj.name : '';
      }
      const trimmedRaw = rawText.trim();
      const normalized = normalizeRoleBadgeToken(trimmedRaw);
      if (!normalized) continue;
      // 若 HTML 已经渲染了官方中文徽章，则跳过仍未映射的纯小写英文内部数据库键（如新上线的英文 role slug），防止中英文双份叠加
      if (
        extractedFromHtml &&
        normalized === trimmedRaw &&
        /^[a-z][a-z0-9_-]{2,}$/.test(trimmedRaw)
      ) {
        continue;
      }
      pushBadge(normalized);
    }
  }

  return out.length > 0 ? out : undefined;
}

function extractRenderedArticlesByCommentId(html: string): {
  byCommentId: Map<number, string>;
  byFloor: Map<number, string>;
  badgesByCommentId: Map<number, string[]>;
  badgesByFloor: Map<number, string[]>;
} {
  const byCommentId = new Map<number, string>();
  const byFloor = new Map<number, string>();
  const badgesByCommentId = new Map<number, string[]>();
  const badgesByFloor = new Map<number, string[]>();

  const divItems = extractBalancedElements(
    html,
    'div',
    /\bclass=["'][^"']*\bcontent-item\b[^"']*["']/i,
  );
  const liItems = extractBalancedElements(
    html,
    'li',
    /\bclass=["'][^"']*\bcontent-item\b[^"']*["']/i,
  );

  for (const item of [...divItems, ...liItems]) {
    const commentIdMatch = item.attrs.match(/\bdata-comment-id=["'](\d+)["']/i);
    const floorIdMatch = item.attrs.match(/\bid=["'](\d+)["']/i);
    const badges = extractAuthorBadgesFromHtml(item.innerHtml);
    if (badges) {
      if (commentIdMatch) {
        badgesByCommentId.set(Number(commentIdMatch[1]), badges);
      }
      if (floorIdMatch) {
        badgesByFloor.set(Number(floorIdMatch[1]), badges);
      }
    }

    const articles = extractBalancedElements(
      item.innerHtml,
      'article',
      /\bclass=["'][^"']*\bpost-content\b[^"']*["']/i,
    );
    const articleHtml = articles[0]?.innerHtml;
    if (!articleHtml) continue;

    const cleaned = cleanNodeSeekContentHtml(articleHtml);
    if (commentIdMatch) {
      byCommentId.set(Number(commentIdMatch[1]), cleaned);
    }
    if (floorIdMatch) {
      byFloor.set(Number(floorIdMatch[1]), cleaned);
    }
  }

  return { byCommentId, byFloor, badgesByCommentId, badgesByFloor };
}

/**
 * 解析 NodeSeek 帖子详情页 `/post-{id}-{page}`：
 * 同时提取 `#temp-script.postData` 精确 JSON 元数据与服务端渲染后的 `<article class="post-content">` HTML。
 */
export function parseNodeSeekPostPageHtml(
  html: string,
  topicId: number,
  requestedPage = 1,
): ParsedNodeSeekPostPage {
  const tempRoot = parseNodeSeekTempScript(html);
  const postData = tempRoot?.postData;
  const { byCommentId, byFloor, badgesByCommentId, badgesByFloor } =
    extractRenderedArticlesByCommentId(html);

  const restrictedMessage = parseMessageFromHtml(html);

  // 1. Fast & exact path via #temp-script postData
  if (postData && (postData.postId || postData.title)) {
    const resolvedId = Number(postData.postId || topicId);
    const currentPage = Number(postData.postPage || requestedPage || 1);
    const totalPages = Math.max(1, Number(postData.postPageCount || 1));
    const catMeta = getNodeSeekCategory(postData.category || postData.categoryWord);
    const node = catMeta
      ? { name: catMeta.name, title: catMeta.title }
      : postData.category
        ? { name: postData.category, title: postData.categoryWord || postData.category }
        : { name: 'daily', title: '日常' };

    const rawComments = Array.isArray(postData.comments) ? postData.comments : [];
    const opComment = rawComments.find((c) => c.floorIndex === 0);
    const replyComments = rawComments.filter((c) => (c.floorIndex ?? 0) > 0);

    const mainCommentId = opComment?.commentId ? Number(opComment.commentId) : undefined;
    const opUid = opComment?.poster?.uid ?? postData.op?.uid;
    const opName = opComment?.poster?.name ?? postData.op?.name ?? 'NodeSeek';
    const opAvatar = normalizeAvatarUrl(
      opComment?.poster?.avatar ?? (opUid ? `/avatar/${opUid}.png` : undefined),
    );
    const opCreated = parseIsoOrDateToUnixSeconds(
      opComment?.time?.createdDate ?? opComment?.time?.createdDateFormated,
    );

    const renderedOpHtml =
      (mainCommentId ? byCommentId.get(mainCommentId) : undefined) ?? byFloor.get(0);
    const opViaNodeDock =
      hasClientBadgeStamp(opComment?.markdown) || hasClientBadgeStamp(renderedOpHtml);
    if (opViaNodeDock) {
      recordClientBadgeUser(opName);
    }
    const pureRenderedOpHtml = opViaNodeDock
      ? stripClientBadgeStamp(renderedOpHtml)
      : renderedOpHtml;
    const pureRawOpMd =
      typeof opComment?.markdown === 'string'
        ? stripClientBadgeStamp(opComment.markdown)
        : undefined;
    const cleanedOpMd = cleanNodeSeekMarkdown(pureRawOpMd, pureRenderedOpHtml);

    const thankedReplySet = new Set<number>();
    const upvotedReplySet = new Set<number>();
    const chickenLeggedReplySet = new Set<number>();
    const replyThanksMap: Record<number, number> = {};

    const perPage =
      typeof tempRoot?.commmentPerPage === 'number' && tempRoot.commmentPerPage > 0
        ? tempRoot.commmentPerPage
        : 10;
    const commentMeta = replyComments.map((c, idx) => ({
      commentId: Number(c.commentId || idx + 1 + (currentPage - 1) * perPage),
      floor: typeof c.floorIndex === 'number' ? c.floorIndex : idx + 1,
      isPinned: Boolean(c.pined),
    }));
    const commentIdCounts = new Map<number, number>();
    for (const meta of commentMeta) {
      commentIdCounts.set(meta.commentId, (commentIdCounts.get(meta.commentId) ?? 0) + 1);
    }
    const seenCommentIds = new Set<number>();

    const replies: Reply[] = replyComments.map((c, idx) => {
      const { commentId, floor, isPinned } = commentMeta[idx];
      const isFirstOccurrence = !seenCommentIds.has(commentId);
      seenCommentIds.add(commentId);
      const hasDuplicateLater = isFirstOccurrence && (commentIdCounts.get(commentId) ?? 0) > 1;
      const hasSmallerFloorAfter =
        currentPage === 1 &&
        isPinned &&
        commentMeta.slice(idx + 1).some((later) => later.floor < floor);
      const isPinnedCopy = currentPage === 1 && (hasDuplicateLater || hasSmallerFloorAfter);

      const uid = c.poster?.uid;
      const replyUsername = c.poster?.name || (uid ? `uid_${uid}` : 'NodeSeek');
      const renderedHtml = byCommentId.get(commentId) ?? byFloor.get(floor);
      const replyViaNodeDock = hasClientBadgeStamp(c.markdown) || hasClientBadgeStamp(renderedHtml);
      if (replyViaNodeDock) {
        recordClientBadgeUser(replyUsername);
      }
      const pureRenderedHtml = replyViaNodeDock
        ? stripClientBadgeStamp(renderedHtml)
        : renderedHtml;
      const pureRawReplyMd =
        typeof c.markdown === 'string' ? stripClientBadgeStamp(c.markdown) : undefined;
      const cleanedMd = cleanNodeSeekMarkdown(pureRawReplyMd, pureRenderedHtml);

      const chickenLegs = Number(c.likeCount ?? 0);
      const upvotes = Number(c.upvoteCount ?? 0);
      const totalThanks = chickenLegs + upvotes;
      const isUpvoted = Boolean(c.upvoted);
      const isChickenLegged = Boolean(c.liked);
      const isThanked = isChickenLegged || isUpvoted;

      if (isThanked) {
        thankedReplySet.add(commentId);
      }
      if (isUpvoted) {
        upvotedReplySet.add(commentId);
      }
      if (isChickenLegged) {
        chickenLeggedReplySet.add(commentId);
      }
      if (totalThanks > 0) {
        replyThanksMap[commentId] = totalThanks;
      }

      const domBadges = badgesByCommentId.get(commentId) ?? badgesByFloor.get(floor);
      const mergedBadges = extractAuthorBadgesFromHtml(
        undefined,
        [...(c.poster?.roles ?? []), ...(domBadges ?? [])],
        c.poster?.isAdmin,
      );

      return {
        id: commentId,
        floor,
        content: cleanedMd || stripHtml(pureRenderedHtml),
        rawMarkdown: pureRawReplyMd,
        contentRendered: pureRenderedHtml || undefined,
        viaNodeDock: replyViaNodeDock || undefined,
        created: parseIsoOrDateToUnixSeconds(c.time?.createdDate ?? c.time?.createdDateFormated),
        createdText: c.time?.createdDateRel,
        editedText: c.time?.editedDateRel || (c.time?.editedDate ? '已编辑' : undefined),
        isMe: Boolean(c.poster?.isMe),
        thanks: totalThanks,
        thanked: isThanked,
        likeCount: upvotes,
        isLiked: isUpvoted,
        chickenLegCount: chickenLegs,
        isChickenLegged,
        isPoster: Boolean(c.poster?.isOp),
        isHot: Boolean(c.hot),
        isPinned,
        isPinnedCopy: isPinnedCopy || undefined,
        signature: c.signature ? stripHtml(c.signature) : undefined,
        badges: mergedBadges,
        member: {
          id: uid,
          username: replyUsername,
          avatar: normalizeAvatarUrl(c.poster?.avatar ?? (uid ? `/avatar/${uid}.png` : undefined)),
          badges: mergedBadges,
        },
      };
    });

    const maxRegularFloor = replies.reduce(
      (max, r) => (!r.isPinnedCopy && (r.floor ?? 0) > max ? (r.floor ?? 0) : max),
      0,
    );
    const regularCount = replies.filter((r) => !r.isPinnedCopy).length;
    const estimatedTotalReplies =
      totalPages > 1
        ? currentPage === totalPages
          ? Math.max(maxRegularFloor, (totalPages - 1) * perPage + regularCount)
          : Math.max(maxRegularFloor, (totalPages - 1) * perPage + 1)
        : Math.max(maxRegularFloor, regularCount);

    const detail: TopicDetail = {
      id: resolvedId,
      title: postData.title || '无标题',
      content: cleanedOpMd || stripHtml(pureRenderedOpHtml) || restrictedMessage || '',
      rawMarkdown: pureRawOpMd,
      isMe: Boolean(opComment?.poster?.isMe),
      editedText:
        opComment?.time?.editedDateRel || (opComment?.time?.editedDate ? '已编辑' : undefined),
      contentRendered: pureRenderedOpHtml || undefined,
      viaNodeDock: opViaNodeDock || undefined,
      url: `${DEFAULT_API_HOST}/post-${resolvedId}-1`,
      replies: estimatedTotalReplies,
      views: postData.views !== undefined ? Number(postData.views) : undefined,
      created: opCreated,
      lastModified: opCreated,
      mainCommentId,
      totalPages,
      commentsPerPage:
        typeof tempRoot?.commmentPerPage === 'number' && tempRoot.commmentPerPage > 0
          ? tempRoot.commmentPerPage
          : undefined,
      likeCount: opComment?.upvoteCount ?? 0,
      isLiked: Boolean(opComment?.upvoted),
      chickenLegCount: opComment?.likeCount ?? 0,
      isChickenLegged: Boolean(opComment?.liked),
      favoriteCount: postData.collectionCount ?? 0,
      isCollected: Boolean(postData.collected),
      isLocked: Boolean(postData.locked),
      requiredReadingLevel: postData.rank ? Number(postData.rank) : undefined,
      isRestricted: Boolean(restrictedMessage && !cleanedOpMd && !renderedOpHtml),
      member: {
        id: opUid,
        username: opName,
        avatar: opAvatar,
        badges: extractAuthorBadgesFromHtml(
          undefined,
          [
            ...(opComment?.poster?.roles ?? []),
            ...((mainCommentId ? badgesByCommentId.get(mainCommentId) : undefined) ??
              badgesByFloor.get(0) ??
              []),
          ],
          opComment?.poster?.isAdmin,
        ),
      },
      node,
    };

    return {
      detail,
      repliesPage: {
        items: replies,
        page: currentPage,
        hasMore: currentPage < totalPages,
        source: 'web',
      },
      actionState: {
        mainCommentId,
        isCollected: Boolean(postData.collected),
        isThanked: Boolean(opComment?.liked || opComment?.upvoted),
        isUpvoted: Boolean(opComment?.upvoted),
        isChickenLegged: Boolean(opComment?.liked),
        thankedReplyIds: Array.from(thankedReplySet),
        upvotedReplyIds: Array.from(upvotedReplySet),
        chickenLeggedReplyIds: Array.from(chickenLeggedReplySet),
        replyThanksMap,
      },
    };
  }

  // 2. Fallback pure DOM parsing (for restricted pages or HTML without temp-script)
  const titleMatch =
    html.match(/<a[^>]*\bclass=["'][^"']*\bpost-title-link\b[^"']*["'][^>]*>([\s\S]*?)<\/a>/i) ??
    html.match(
      /<div[^>]*\bclass=["'][^"']*\bpost-title\b[^"']*["'][^>]*>[\s\S]*?<h1>([\s\S]*?)<\/h1>/i,
    ) ??
    html.match(/<meta[^>]*property=["']og:title["'][^>]*content=["']([^"']+)["']/i) ??
    html.match(/<title>([\s\S]*?)<\/title>/i);

  const rawTitle = stripHtml(titleMatch?.[1]).trim();
  const title =
    !rawTitle || rawTitle === 'NodeSeek'
      ? restrictedMessage
        ? '受限帖子'
        : `主题 #${topicId}`
      : rawTitle;

  const postBlocks = extractBalancedElements(
    html,
    'div',
    /\bclass=["'][^"']*\bnsk-post\b[^"']*["']/i,
  );
  const opBlock = postBlocks[0]?.innerHtml ?? '';
  const mainCommentIdMatch = opBlock.match(/\bdata-comment-id=["'](\d+)["']/i);
  const mainCommentId = mainCommentIdMatch ? Number(mainCommentIdMatch[1]) : undefined;

  const opAuthorMatch = opBlock.match(
    /<a[^>]*\bclass=["'][^"']*\bauthor-name\b[^"']*["'][^>]*>([\s\S]*?)<\/a>/i,
  );
  const opUidMatch = opBlock.match(/href=["']\/space\/(\d+)["']/i);
  const opUid = opUidMatch ? Number(opUidMatch[1]) : undefined;
  const opAvatarMatch = opBlock.match(/<img[^>]*\bsrc=["']([^"']*\/avatar\/[^"']+)["']/i);
  const opTimeMatch = opBlock.match(/<time[^>]*datetime=["']([^"']+)["']/i);
  const opCatMatch = opBlock.match(
    /\bclass=["'][^"']*\bcontent-category\b[^"']*["'][^>]*>[\s\S]*?<a[^>]*href=["']\/categories\/([^"'/?#]+)["'][^>]*>([\s\S]*?)<\/a>/i,
  );
  const opCat = getNodeSeekCategory(opCatMatch?.[1] || stripHtml(opCatMatch?.[2]));

  const renderedOp =
    (mainCommentId ? byCommentId.get(mainCommentId) : undefined) ?? byFloor.get(0) ?? '';

  const commentsBlocks = extractBalancedElements(
    html,
    'ul',
    /\bclass=["'][^"']*\bcomments\b[^"']*["']/i,
  );
  const commentsContainer = commentsBlocks[0]?.innerHtml ?? '';
  const commentLis = extractBalancedElements(
    commentsContainer,
    'li',
    /\bclass=["'][^"']*\bcontent-item\b[^"']*["']/i,
  );

  const domMeta = commentLis.map((li, idx) => {
    const cidMatch = li.attrs.match(/\bdata-comment-id=["'](\d+)["']/i);
    const floorAttrMatch = li.attrs.match(/\bid=["'](\d+)["']/i);
    const floorLinkMatch = li.innerHtml.match(
      /\bclass=["'][^"']*\bfloor-link\b[^"']*["'][^>]*>#?(\d+)<\/a>/i,
    );
    const floor = Number(floorAttrMatch?.[1] || floorLinkMatch?.[1] || idx + 1);
    const cid = Number(cidMatch?.[1] || floor + (requestedPage - 1) * 100);
    const isPinned = /\bpined\b|\bpinned\b|pined-comment/i.test(li.innerHtml);
    return { cid, floor, isPinned };
  });
  const domCidCounts = new Map<number, number>();
  for (const m of domMeta) {
    domCidCounts.set(m.cid, (domCidCounts.get(m.cid) ?? 0) + 1);
  }
  const seenDomCids = new Set<number>();

  const replies: Reply[] = commentLis.map((li, idx) => {
    const { cid, floor, isPinned } = domMeta[idx];
    const isFirstDomCid = !seenDomCids.has(cid);
    seenDomCids.add(cid);
    const isPinnedCopy =
      requestedPage === 1 &&
      ((isFirstDomCid && (domCidCounts.get(cid) ?? 0) > 1) ||
        (isPinned && domMeta.slice(idx + 1).some((later) => later.floor < floor)));
    const authorMatch = li.innerHtml.match(
      /<a[^>]*\bclass=["'][^"']*\bauthor-name\b[^"']*["'][^>]*>([\s\S]*?)<\/a>/i,
    );
    const uidMatch = li.innerHtml.match(/href=["']\/space\/(\d+)["']/i);
    const uid = uidMatch ? Number(uidMatch[1]) : undefined;
    const avatarMatch = li.innerHtml.match(/<img[^>]*\bsrc=["']([^"']*\/avatar\/[^"']+)["']/i);
    const timeMatch = li.innerHtml.match(/<time[^>]*datetime=["']([^"']+)["']/i);
    const isPoster = /\bis-poster\b/.test(li.innerHtml);
    const isHot = /\bhot-badge\b/.test(li.innerHtml);
    const rendered = byCommentId.get(cid) ?? byFloor.get(floor) ?? '';

    const replyBadges =
      badgesByCommentId.get(cid) ??
      badgesByFloor.get(floor) ??
      extractAuthorBadgesFromHtml(li.innerHtml);

    return {
      id: cid,
      floor,
      content: stripHtml(rendered),
      contentRendered: rendered || undefined,
      created: parseIsoOrDateToUnixSeconds(timeMatch?.[1]),
      thanks: 0,
      thanked: false,
      isPoster,
      isHot,
      isPinned: isPinned || undefined,
      isPinnedCopy: isPinnedCopy || undefined,
      badges: replyBadges,
      member: {
        id: uid,
        username: stripHtml(authorMatch?.[1]) || (uid ? `uid_${uid}` : 'NodeSeek'),
        avatar: normalizeAvatarUrl(avatarMatch?.[1] ?? (uid ? `/avatar/${uid}.png` : undefined)),
        badges: replyBadges,
      },
    };
  });

  const hasNextPage =
    /<a\b[^>]*rel=["']next["'][^>]*\bclass=["'][^"']*\bpager-next\b[^"']*["']/i.test(html) ||
    (/<a\b[^>]*\bclass=["'][^"']*\bpager-next\b[^"']*["']/i.test(html) &&
      !/pager-next[^>]*aria-disabled=["']true["']/i.test(html));

  const detail: TopicDetail = {
    id: topicId,
    title,
    content: stripHtml(renderedOp) || (restrictedMessage ? `🔒 ${restrictedMessage}` : ''),
    contentRendered:
      renderedOp || (restrictedMessage ? `<p>🔒 ${restrictedMessage}</p>` : undefined),
    url: `${DEFAULT_API_HOST}/post-${topicId}-1`,
    replies: replies.length,
    created: parseIsoOrDateToUnixSeconds(opTimeMatch?.[1]),
    mainCommentId,
    isRestricted: Boolean(restrictedMessage && !renderedOp),
    member: {
      id: opUid,
      username: stripHtml(opAuthorMatch?.[1]) || 'NodeSeek',
      avatar: normalizeAvatarUrl(
        opAvatarMatch?.[1] ?? (opUid ? `/avatar/${opUid}.png` : undefined),
      ),
    },
    node: opCat ? { name: opCat.name, title: opCat.title } : { name: 'daily', title: '日常' },
  };

  return {
    detail,
    repliesPage: {
      items: replies,
      page: requestedPage,
      hasMore: hasNextPage,
      source: 'web',
    },
    actionState: {
      mainCommentId,
      isCollected: false,
      isThanked: false,
      thankedReplyIds: [],
      replyThanksMap: {},
    },
  };
}

export function parseMyNodesHtml(_html: string): NodeSummary[] {
  return getNodeSeekNodesList().slice(0, 8);
}

export interface BalanceInfo {
  /** 星辰 (Stardust) */
  gold: number;
  /** 等级 (Lv Rank) */
  silver: number;
  /** 鸡腿 (Chicken Legs / Coin) */
  bronze: number;
  rank?: number;
  coin?: number;
  stardust?: number;
  unreadNotifications?: number;
}

export interface DailyCheckinStatus {
  checkedIn: boolean;
  redeemPath?: string;
  streakDays?: number;
}

export interface DailyCheckinResult {
  checkedIn: boolean;
  alreadyCheckedIn: boolean;
  amount: number;
  streakDays?: number;
  message?: string;
  balance?: BalanceInfo | null;
}

export function parseDailyMissionHtml(_html: string): DailyCheckinStatus {
  return { checkedIn: false };
}

export function parseDailyCheckinAmountFromBalanceHtml(_html: string): number {
  return 0;
}

export function parseUnreadNotificationsFromHtml(html: string): number | undefined {
  const user = parseWebUserFromHtml(html);
  return user?.unreadNotifications;
}

export function parseBalanceFromHtml(html: string): BalanceInfo | null {
  const user = parseWebUserFromHtml(html);
  if (!user) return null;
  const rank = user.rank ?? 0;
  const coin = user.coin ?? 0;
  const stardust = user.stardust ?? 0;
  return {
    gold: stardust,
    silver: rank,
    bronze: coin,
    rank,
    coin,
    stardust,
    unreadNotifications: user.unreadNotifications,
  };
}

export function parseTopicRepliesHtml(html: string, page = 1): PaginatedResult<Reply> {
  return parseNodeSeekPostPageHtml(html, 0, page).repliesPage;
}

export function parseNodeSeekMemberFromSpaceHtml(
  html: string,
  usernameOrUid: string,
): Member | null {
  const tempRoot = parseNodeSeekTempScript(html);

  // Check if temp-script contains space / member data or if viewing own profile
  if (
    tempRoot?.user &&
    (String(tempRoot.user.member_id) === usernameOrUid ||
      tempRoot.user.member_name?.toLowerCase() === usernameOrUid.toLowerCase())
  ) {
    const uid = Number(tempRoot.user.member_id || 0);
    return {
      id: uid,
      username: tempRoot.user.member_name || usernameOrUid,
      avatar: normalizeAvatarUrl(tempRoot.user.avatar ?? `/avatar/${uid}.png`),
      bio: tempRoot.user.bio ?? undefined,
      tagline:
        typeof tempRoot.user.rank === 'number'
          ? `Lv.${tempRoot.user.rank} · 鸡腿 ${tempRoot.user.coin ?? 0}`
          : undefined,
      created: tempRoot.user.created_at
        ? parseIsoOrDateToUnixSeconds(tempRoot.user.created_at)
        : undefined,
      rank: tempRoot.user.rank,
      coin: tempRoot.user.coin,
      stardust: tempRoot.user.stardust,
      nPost: tempRoot.user.nPost,
      nComment: tempRoot.user.nComment,
      follows: tempRoot.user.follows,
      fans: tempRoot.user.fans,
      // 注意：当请求 `/` 首页 HTML 解析自身信息时，整页 HTML 里包含 50 条其他人的帖子徽章（如公告帖的 `nsk-badge`「只读」），绝不能把整页 html 传给徽章提取器！
      badges: extractAuthorBadgesFromHtml(undefined, tempRoot.user.roles, tempRoot.user.isAdmin),
    };
  }

  // Also check any embedded member JSON in #temp-script (e.g. space user info)
  const rawRecord = tempRoot as Record<string, unknown> | null;
  const candidateObj =
    (rawRecord?.member as Record<string, unknown> | undefined) ??
    (rawRecord?.spaceUser as Record<string, unknown> | undefined) ??
    (rawRecord?.profileUser as Record<string, unknown> | undefined) ??
    (rawRecord?.targetUser as Record<string, unknown> | undefined);

  if (candidateObj && (candidateObj.member_id || candidateObj.uid)) {
    const uid = Number(candidateObj.member_id ?? candidateObj.uid ?? 0);
    const name = String(candidateObj.member_name ?? candidateObj.name ?? usernameOrUid);
    const rank = typeof candidateObj.rank === 'number' ? candidateObj.rank : undefined;
    const coin = typeof candidateObj.coin === 'number' ? candidateObj.coin : undefined;
    const stardust = typeof candidateObj.stardust === 'number' ? candidateObj.stardust : undefined;
    return {
      id: uid,
      username: name,
      avatar: normalizeAvatarUrl(`/avatar/${uid}.png`),
      bio: typeof candidateObj.bio === 'string' ? candidateObj.bio : undefined,
      tagline:
        rank !== undefined ? `Lv.${rank}${coin !== undefined ? ` · 鸡腿 ${coin}` : ''}` : undefined,
      created:
        typeof candidateObj.created_at === 'string'
          ? parseIsoOrDateToUnixSeconds(candidateObj.created_at)
          : undefined,
      rank,
      coin,
      stardust,
      badges: extractAuthorBadgesFromHtml(
        undefined,
        candidateObj.roles,
        Boolean(candidateObj.isAdmin),
      ),
    };
  }

  const uidMatch =
    (/^\d+$/.test(usernameOrUid) ? [usernameOrUid, usernameOrUid] : null) ??
    html.match(/href=["']\/space\/(\d+)["']/i) ??
    html.match(/\/avatar\/(\d+)\.png/i);
  const uid = uidMatch ? Number(uidMatch[1]) : 0;

  const titleMatch = html.match(/<title>([\s\S]*?)<\/title>/i);
  const rawTitle = stripHtml(titleMatch?.[1])
    .replace(/\s*[-|–]\s*NodeSeek.*$/i, '')
    .replace(/的个人空间|的主页/g, '')
    .trim();

  const resolvedName = rawTitle && rawTitle !== 'NodeSeek' ? rawTitle : usernameOrUid;

  if (!uid && resolvedName === usernameOrUid && !html.includes('nsk-body')) {
    return null;
  }

  const spaceCardHtml = extractBalancedElements(
    html,
    'div',
    /\bclass=["'][^"']*\b(?:space-card|user-info|member-info)\b[^"']*["']/i,
  )[0]?.innerHtml;

  return {
    id: uid,
    username: resolvedName,
    avatar: uid ? `${DEFAULT_API_HOST}/avatar/${uid}.png` : undefined,
    badges: spaceCardHtml ? extractAuthorBadgesFromHtml(spaceCardHtml) : undefined,
  };
}
