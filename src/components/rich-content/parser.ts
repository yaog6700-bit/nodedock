import {
  decodeHtmlEntities,
  DEFAULT_API_HOST,
  replaceNodeSeekStickerTokens,
  stripHtml,
} from '@/api';
import { upgradeInsecureImageUrl } from '@/components/rich-content/imageUrl';
import { registerAnsiTerminalBlock } from '@/utils/ansiTerminal';
import { isNodeSeekStickerUrl } from '@/utils/nodeseekImage';

const HTML_IMG_TAG_REGEX = /<img\b[^>]*>/gi;
const HTML_LINKED_IMG_TAG_REGEX = /<a\b[^>]*>\s*<img\b[^>]*>\s*<\/a>/gi;
const HTML_ANCHOR_TAG_REGEX = /<a\b[^>]*>([\s\S]*?)<\/a>/gi;
const HTML_IFRAME_TAG_REGEX = /<iframe\b[^>]*>(?:[\s\S]*?<\/iframe\s*>)?/gi;

const IMAGE_EXT_REGEX = /\.(?:png|jpe?g|gif|webp|bmp|avif|heic|heif|svg)(?:[?#][^\s]*|![^\s]*)?$/i;

const TRAILING_PUNCT_REGEX = /[.,;:!?)}\]>，。；：、！？）】》」』”’]+$/;

// Matches a Markdown link/image destination: either <...> or balanced single-level parentheses
const MD_DEST_PATTERN = '(?:<[^<>\\n]+>|(?:[^()\\n]|\\([^()\\n]*\\))+)';

// Matches fenced code blocks, inline code, HTML <a><img></a>, raw HTML <img>,
// HTML <a ...>...</a>, other raw HTML tags, linked markdown images [![alt](img)](link),
// markdown images ![alt](img), markdown links [text](url), angle autolinks <https://...>,
// bare http(s) URLs, or /categories/<node> & /go/<node> paths
const PREPROCESS_REGEX = new RegExp(
  [
    '(```[\\s\\S]*?```|~~~[\\s\\S]*?~~~|`[^`\\n]+`)',
    '(<a\\b[^>]*>\\s*<img\\b[^>]*>\\s*<\\/a>)',
    '(<a\\b[^>]*>[\\s\\S]*?<\\/a>)',
    '(<img\\b[^>]*>)',
    '(<\\/?[a-zA-Z][a-zA-Z0-9-]*(?:\\s+[^<>\\n]*)?\\/?>)',
    `(\\[!\\[[^\\]]*\\]\\(${MD_DEST_PATTERN}\\)\\]\\(${MD_DEST_PATTERN}\\))`,
    `(!\\[[^\\]]*\\]\\(${MD_DEST_PATTERN}\\))`,
    `(\\[(?:\\\\.|[^\\]\\\\])+\\]\\(${MD_DEST_PATTERN}\\))`,
    '(<https?:\\/\\/[^\\s<>]+>)',
    '(https?:\\/\\/[^\\s<>"{}|\\\\^`[\\]，。；：、！？（）【】《》「」『』“”‘’]+)',
    '(\\/(?:categories|go)\\/[a-zA-Z0-9_-]+)',
  ].join('|'),
  'gi',
);

const LINKED_MD_IMAGE_EXACT_REGEX = new RegExp(
  `^\\[!\\[([^\\]]*)\\]\\((${MD_DEST_PATTERN})\\)\\]\\((${MD_DEST_PATTERN})\\)$`,
);

const MD_IMAGE_EXACT_REGEX = new RegExp(`^!\\[([^\\]]*)\\]\\((${MD_DEST_PATTERN})\\)$`);

const LINE_IMAGE_TOKEN_REGEX = new RegExp(
  [
    '(`[^`\\n]+`)',
    `(\\[!\\[[^\\]]*\\]\\(${MD_DEST_PATTERN}\\)\\]\\(${MD_DEST_PATTERN}\\))`,
    `(!\\[[^\\]]*\\]\\(${MD_DEST_PATTERN}\\))`,
  ].join('|'),
  'g',
);

const EXTRACT_IMAGE_REGEX = new RegExp(
  [
    '(```[\\s\\S]*?```|~~~[\\s\\S]*?~~~|`[^`\\n]+`)',
    `!\\[[^\\]]*\\]\\((${MD_DEST_PATTERN})\\)`,
  ].join('|'),
  'gi',
);

const IMAGE_HOST_VIEWER_DOMAINS = [
  'postimg.cc',
  'postimages.org',
  'ibb.co',
  'imgbb.com',
  'sm.ms',
  'loli.net',
  'imgur.com',
  'imgse.com',
  'imgtu.com',
  'imgloc.com',
  'z4a.net',
  'picui.cn',
  'freeimage.host',
  'iili.io',
  'catbox.moe',
  'imgurl.org',
  'picgo.net',
  'imgchr.com',
  'tuchuang.org',
  'bmp.ovh',
  'sda1.dev',
  'nodeimage.com',
  '111666.best',
  'nodeseek.com',
  'v2ex.com',
  'v2ex.co',
];

const INLINE_EMOJI_PATH_REGEX =
  /(?:^|\/)(?:twemoji|emoji|emojis|emoticon|emoticons|smiley|smilies|emotions|sticker|stickers)(?:\/|$)/i;

const SEPARATOR_ONLY_REGEX = /^[\s,，、;；。.|/·•]+$/;

/**
 * EnrichedMarkdown (iOS) 以「前一个字符是否为换行」判断图片是否内联：
 * 位于行首的表情会被当成块级大图。在行首表情前插入不可见的 Word Joiner（U+2060），
 * 使其与行中表情一样按内联尺寸渲染。
 */
const INLINE_ANCHOR = '\u2060';
const LEADING_MD_IMAGE_REGEX = new RegExp(`^(\\s*)(!\\[[^\\]]*\\]\\((${MD_DEST_PATTERN})\\))`);

function protectLeadingInlineEmoji(text: string): string {
  const match = text.match(LEADING_MD_IMAGE_REGEX);
  if (!match) return text;
  const url = parseMarkdownDestination(match[3]);
  if (!url || !isLikelyInlineEmoji(url)) return text;
  const rest = text.slice(match[0].length);
  // 独占一行的单个表情交给 BlockImage（已按表情尺寸渲染），无需处理
  if (!rest.trim()) return text;
  return `${match[1]}${INLINE_ANCHOR}${match[2]}${rest}`;
}

export function isImageUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    const pathnameLower = parsed.pathname.toLowerCase();
    if (IMAGE_EXT_REGEX.test(pathnameLower)) {
      return true;
    }
    if (pathnameLower.endsWith('/image') && pathnameLower.length > '/image'.length) {
      return true;
    }
    const formatParam = parsed.searchParams.get('format') || parsed.searchParams.get('fm');
    if (formatParam && /^(?:png|jpe?g|gif|webp|avif|svg)$/i.test(formatParam)) {
      return true;
    }
    return false;
  } catch {
    return IMAGE_EXT_REGEX.test(url);
  }
}

function hostMatchesDomain(host: string, domain: string): boolean {
  return host === domain || host.endsWith(`.${domain}`);
}

function isLikelyInlineEmoji(url: string): boolean {
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.toLowerCase();
    const pathname = parsed.pathname.toLowerCase();

    if (hostMatchesDomain(host, 'nodeseek.com') && pathname.startsWith('/static/image/')) {
      return true;
    }
    if (hostMatchesDomain(host, 'v2ex.com') && pathname.startsWith('/static/img/')) {
      return true;
    }
    if (host === 'img.shields.io' || host === 'badgen.net' || host === 'badge.fury.io') {
      return true;
    }
    if (host === 'face.t.sinajs.cn') {
      return true;
    }
    if (host === 'img.t.sinajs.cn' && pathname.includes('/expression/')) {
      return true;
    }
    if (host === 'abs.twimg.com' && pathname.startsWith('/emoji/')) {
      return true;
    }
    if (
      (host === 'github.githubassets.com' || host === 'assets-cdn.github.com') &&
      pathname.includes('/images/icons/emoji/')
    ) {
      return true;
    }
    return INLINE_EMOJI_PATH_REGEX.test(pathname);
  } catch {
    return false;
  }
}

function isRedundantImageLink(imgUrl: string, linkUrl: string): boolean {
  if (!linkUrl) return true;
  if (linkUrl === imgUrl || upgradeInsecureImageUrl(linkUrl) === upgradeInsecureImageUrl(imgUrl)) {
    return true;
  }
  if (isImageUrl(linkUrl)) return true;

  try {
    const host = new URL(linkUrl).hostname.toLowerCase();
    return IMAGE_HOST_VIEWER_DOMAINS.some((domain) => hostMatchesDomain(host, domain));
  } catch {
    return false;
  }
}

function stripTrailingPunct(raw: string): { url: string; trailing: string } {
  let url = raw;
  let trailing = '';

  const match = url.match(TRAILING_PUNCT_REGEX);
  if (match) {
    let suffix = match[0];
    while (suffix.startsWith(')')) {
      const openCount = (url.slice(0, url.length - suffix.length).match(/\(/g) ?? []).length;
      const closeCount = (url.slice(0, url.length - suffix.length).match(/\)/g) ?? []).length;
      if (openCount > closeCount) {
        suffix = suffix.slice(1);
      } else {
        break;
      }
    }
    if (suffix.length > 0) {
      url = url.slice(0, url.length - suffix.length);
      trailing = suffix;
    }
  }

  return { url, trailing };
}

function resolveUrl(rawSrc: string): string {
  const decoded = decodeHtmlEntities(rawSrc.trim());
  if (!decoded) return '';
  if (decoded.startsWith('//')) return `https:${decoded}`;
  if (decoded.startsWith('/')) return `${DEFAULT_API_HOST}${decoded}`;
  if (/^http:\/\/(?:[\w-]+\.)*(?:nodeseek\.com|nodeimage\.com)\//i.test(decoded)) {
    return decoded.replace(/^http:\/\//i, 'https://');
  }
  return decoded;
}

function parseMarkdownDestination(rawDest: string): string {
  const trimmed = rawDest.trim();
  if (!trimmed) return '';

  let rawUrl = trimmed;
  if (trimmed.startsWith('<')) {
    const closeIdx = trimmed.indexOf('>');
    if (closeIdx > 1) {
      rawUrl = trimmed.slice(1, closeIdx).trim();
    }
  } else {
    const spaceIdx = trimmed.search(/\s/);
    if (spaceIdx > 0) {
      rawUrl = trimmed.slice(0, spaceIdx);
    }
  }

  const resolved = resolveUrl(rawUrl).replace(/ /g, '%20');
  return /^https?:\/\//i.test(resolved) ? resolved : '';
}

function sanitizeMarkdownImageUrl(url: string): string {
  return upgradeInsecureImageUrl(url)
    .replace(/ /g, '%20')
    .replace(/\(/g, '%28')
    .replace(/\)/g, '%29')
    .replace(/</g, '%3C')
    .replace(/>/g, '%3E');
}

function formatMarkdownImage(alt: string, url: string): string {
  const safeAlt = alt
    .replace(/[\r\n]+/g, ' ')
    .replace(/[[\]]/g, '')
    .trim();
  return `![${safeAlt}](${sanitizeMarkdownImageUrl(url)})`;
}

function extractHtmlAttr(tag: string, attrName: string): string {
  const regex = new RegExp(
    `\\b${attrName}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'=<>` + '`]+))',
    'i',
  );
  const match = tag.match(regex);
  return match?.[1] ?? match?.[2] ?? match?.[3] ?? '';
}

function isValidAutolinkUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return false;
    }
    const host = parsed.hostname;
    return Boolean(host) && (host.includes('.') || host === 'localhost' || host.startsWith('['));
  } catch {
    return false;
  }
}

function sanitizeAutolinkUrl(url: string): string {
  return url.replace(/ /g, '%20').replace(/</g, '%3C').replace(/>/g, '%3E');
}

function escapeMarkdownLinkText(text: string): string {
  return text
    .replace(/[\r\n]+/g, ' ')
    .replace(/([\\[\]])/g, '\\$1')
    .trim();
}

function formatMarkdownLink(label: string, url: string): string {
  const safeUrl = sanitizeAutolinkUrl(url);
  const trimmedLabel = label.trim();
  if (!trimmedLabel || trimmedLabel === url || trimmedLabel === safeUrl) {
    return `<${safeUrl}>`;
  }
  const safeLabel = escapeMarkdownLinkText(trimmedLabel);
  if (!safeLabel) {
    return `<${safeUrl}>`;
  }
  return `[${safeLabel}](<${safeUrl}>)`;
}

function extractPreferredImgSrc(tag: string): string {
  const direct =
    extractHtmlAttr(tag, 'src') ||
    extractHtmlAttr(tag, 'data-src') ||
    extractHtmlAttr(tag, 'data-original');
  if (direct) {
    return resolveUrl(direct);
  }
  const srcset = extractHtmlAttr(tag, 'srcset');
  if (srcset) {
    const candidates = srcset
      .split(',')
      .map((part) => part.trim().split(/\s+/)[0])
      .filter(Boolean);
    const preferred = candidates[candidates.length - 1];
    if (preferred) {
      return resolveUrl(preferred);
    }
  }
  return '';
}

function convertHtmlImgTag(tag: string): string {
  const src = extractPreferredImgSrc(tag);
  if (!src || !/^https?:\/\//i.test(src)) return '';
  const alt = decodeHtmlEntities(extractHtmlAttr(tag, 'alt'));
  return formatMarkdownImage(alt, src);
}

function convertHtmlLinkedImgTag(tag: string): string {
  const imgTagMatch = tag.match(/<img\b[^>]*>/i);
  const mdImage = imgTagMatch ? convertHtmlImgTag(imgTagMatch[0]) : '';
  if (!mdImage) return '';

  const href = resolveUrl(extractHtmlAttr(tag, 'href'));
  const imgSrc = imgTagMatch ? extractPreferredImgSrc(imgTagMatch[0]) : '';
  if (!href || !isValidAutolinkUrl(href) || isRedundantImageLink(imgSrc, href)) {
    return mdImage;
  }
  return `[${mdImage}](<${sanitizeAutolinkUrl(href)}>)`;
}

function convertHtmlAnchorTag(tag: string, innerHtml: string): string | null {
  const href = resolveUrl(extractHtmlAttr(tag, 'href'));
  if (!href || !isValidAutolinkUrl(href)) return null;

  if (/<img\b/i.test(innerHtml)) {
    const safeHref = sanitizeAutolinkUrl(href);
    const parts: string[] = [];
    let lastIndex = 0;
    const imgRegex = /<img\b[^>]*>/gi;
    let match: RegExpExecArray | null;
    while ((match = imgRegex.exec(innerHtml)) !== null) {
      const textChunk = stripHtml(innerHtml.slice(lastIndex, match.index)).trim();
      if (textChunk) {
        parts.push(formatMarkdownLink(textChunk, href));
      }
      const mdImg = convertHtmlImgTag(match[0]);
      if (mdImg) {
        const imgSrc = extractPreferredImgSrc(match[0]);
        parts.push(isRedundantImageLink(imgSrc, href) ? mdImg : `[${mdImg}](<${safeHref}>)`);
      }
      lastIndex = match.index + match[0].length;
    }
    const tailText = stripHtml(innerHtml.slice(lastIndex)).trim();
    if (tailText) {
      parts.push(formatMarkdownLink(tailText, href));
    }
    if (parts.length > 0) {
      return parts.join(' ');
    }
  }

  const label = stripHtml(innerHtml).trim();
  return formatMarkdownLink(label, href);
}

function convertHtmlIframeTag(tag: string): string {
  const src = resolveUrl(extractHtmlAttr(tag, 'src') || extractHtmlAttr(tag, 'data-src'));
  if (!src || !isValidAutolinkUrl(src)) return '';
  let domain = src;
  try {
    domain = new URL(src).hostname || src;
  } catch {
    // keep raw url
  }
  return `\n\n[🎬 查看嵌入内容（${domain}）](<${sanitizeAutolinkUrl(src)}>)\n\n`;
}

function findBalancedDivChildren(
  html: string,
  classFilter?: RegExp,
): { start: number; end: number; innerStart: number; innerEnd: number; attrs: string }[] {
  const results: {
    start: number;
    end: number;
    innerStart: number;
    innerEnd: number;
    attrs: string;
  }[] = [];
  const divTagRegex = /<(\/)?div\b([^>]*)>/gi;
  let searchFrom = 0;

  while (searchFrom < html.length) {
    divTagRegex.lastIndex = searchFrom;
    const openMatch = divTagRegex.exec(html);
    if (!openMatch) break;
    const isClosing = Boolean(openMatch[1]);
    const attrs = openMatch[2] ?? '';
    if (isClosing || (classFilter && !classFilter.test(attrs))) {
      searchFrom = divTagRegex.lastIndex;
      continue;
    }

    const start = openMatch.index;
    const innerStart = divTagRegex.lastIndex;
    let depth = 1;
    let innerEnd = -1;
    let end = -1;

    while (depth > 0) {
      const next = divTagRegex.exec(html);
      if (!next) break;
      const selfClosing = /\/\s*$/.test(next[2] ?? '');
      if (next[1]) {
        depth -= 1;
        if (depth === 0) {
          innerEnd = next.index;
          end = divTagRegex.lastIndex;
        }
      } else if (!selfClosing) {
        depth += 1;
      }
    }

    if (innerEnd >= innerStart && end > start) {
      results.push({ start, end, innerStart, innerEnd, attrs });
      searchFrom = end;
    } else {
      break;
    }
  }

  return results;
}

function expandHtmlMagicTabs(html: string): string {
  if (!/nsk-magic-tabs/i.test(html)) return html;
  const containers = findBalancedDivChildren(
    html,
    /\bclass=["'][^"']*\bnsk-magic-tabs\b[^"']*["']/i,
  );
  if (containers.length === 0) return html;

  let out = '';
  let cursor = 0;
  for (const box of containers) {
    out += html.slice(cursor, box.start);
    const inner = html.slice(box.innerStart, box.innerEnd);
    const titleDivs = findBalancedDivChildren(
      inner,
      /\bclass=["'][^"']*\bnsk-magic-tab-title\b[^"']*["']/i,
    );
    const bodyDivs = findBalancedDivChildren(
      inner,
      /\bclass=["'][^"']*\bnsk-magic-tab-body\b[^"']*["']/i,
    );

    const count = Math.min(titleDivs.length, bodyDivs.length);
    if (count === 0) {
      out += html.slice(box.start, box.end);
    } else {
      const tabBlocks: string[] = ['\n:::: tabs'];
      for (let idx = 0; idx < count; idx += 1) {
        const rawTitle = inner.slice(titleDivs[idx].innerStart, titleDivs[idx].innerEnd);
        const title = stripHtml(rawTitle).trim() || `标签 ${idx + 1}`;
        const rawBody = inner.slice(bodyDivs[idx].innerStart, bodyDivs[idx].innerEnd);
        const isXterm =
          /xterm-rows/i.test(rawBody) ||
          (/terminal-container/i.test(rawBody) && /embedMode/i.test(rawBody));
        const bodyMd = isXterm
          ? '> 此终端交互内容暂不支持直接显示，请前往网页查看。'
          : htmlToMarkdown(rawBody);
        tabBlocks.push(`::: tab-item ${title}\n${bodyMd}\n:::`);
      }
      tabBlocks.push('::::\n');
      out += tabBlocks.join('\n');
    }
    cursor = box.end;
  }
  out += html.slice(cursor);
  return out;
}

function convertHtmlTableToMarkdown(tableHtml: string): string {
  const rowMatches = tableHtml.match(/<tr\b[^>]*>[\s\S]*?<\/tr>/gi);
  if (!rowMatches || rowMatches.length === 0) return stripHtml(tableHtml);

  const parsedRows: { cells: string[]; isHeader: boolean }[] = [];
  for (const rowHtml of rowMatches) {
    const cellRegex = /<(th|td)\b[^>]*>([\s\S]*?)<\/\1>/gi;
    const cells: string[] = [];
    let isHeader = false;
    let m: RegExpExecArray | null;
    while ((m = cellRegex.exec(rowHtml)) !== null) {
      if (m[1].toLowerCase() === 'th') isHeader = true;
      const cellTokens: string[] = [];
      const stashCell = (md: string): string => {
        if (!md) return '';
        const idx = cellTokens.length;
        cellTokens.push(md);
        return `\u0000CELL_MD_${idx}\u0000`;
      };
      const cellInner = m[2]
        .replace(/<br\s*\/?>/gi, ' / ')
        .replace(HTML_LINKED_IMG_TAG_REGEX, (t) => stashCell(convertHtmlLinkedImgTag(t)))
        .replace(HTML_ANCHOR_TAG_REGEX, (t, inner: string) => {
          const converted = convertHtmlAnchorTag(t, inner);
          return converted ? stashCell(converted) : inner;
        })
        .replace(HTML_IMG_TAG_REGEX, (t) => stashCell(convertHtmlImgTag(t)));
      let cellText = stripHtml(cellInner);
      for (let pass = 0; pass < 6 && /\u0000CELL_MD_\d+\u0000/.test(cellText); pass += 1) {
        cellText = cellText.replace(
          /\u0000CELL_MD_(\d+)\u0000/g,
          (_, idx: string) => cellTokens[Number(idx)] ?? '',
        );
      }
      cellText = cellText.replace(/\s+/g, ' ').replace(/\|/g, '\\|').trim();
      cells.push(cellText || ' ');
    }
    if (cells.length > 0) {
      parsedRows.push({ cells, isHeader });
    }
  }

  if (parsedRows.length === 0) return '';
  const colCount = Math.max(...parsedRows.map((r) => r.cells.length));
  const padCells = (cells: string[]) => {
    const copy = [...cells];
    while (copy.length < colCount) copy.push(' ');
    return `| ${copy.join(' | ')} |`;
  };

  const lines: string[] = [padCells(parsedRows[0].cells)];
  lines.push(`| ${Array.from({ length: colCount }, () => '---').join(' | ')} |`);
  for (let i = 1; i < parsedRows.length; i += 1) {
    lines.push(padCells(parsedRows[i].cells));
  }
  return `\n\n${lines.join('\n')}\n\n`;
}

export function htmlToMarkdown(html: string): string {
  if (!html) return '';
  const tokens: string[] = [];
  const stash = (md: string): string => {
    if (!md) return '';
    const idx = tokens.length;
    tokens.push(md);
    return `\u0000MD_TOKEN_${idx}\u0000`;
  };

  let working = expandHtmlMagicTabs(html)
    .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, '')
    // 1. Protect <pre><code>...</code></pre> code blocks first (restoring data-ansicode ESC/BS spans for ansi terminal reports)
    .replace(/<pre\b[^>]*>([\s\S]*?)<\/pre>/gi, (_m, preInner: string) => {
      const langMatch = preInner.match(/\bclass=["'][^"']*\blanguage-([a-zA-Z0-9_+-]+)/i);
      const rawLang = (langMatch?.[1] ?? '').toLowerCase();
      const isAnsi = rawLang === 'ansi' || /data-ansicode/i.test(preInner);
      const restored = isAnsi
        ? preInner.replace(
            /<span\b[^>]*\bdata-ansicode=["'](\d+)["'][^>]*>\s*<\/span>/gi,
            (_sp, numStr: string) => {
              const cp = Number(numStr);
              return Number.isSafeInteger(cp) &&
                cp > 0 &&
                cp <= 0x10ffff &&
                (cp < 0xd800 || cp > 0xdfff)
                ? String.fromCodePoint(cp)
                : '';
            },
          )
        : preInner;
      let codeBody = decodeHtmlEntities(
        restored
          .replace(/<(?:button|svg)\b[^>]*>[\s\S]*?<\/(?:button|svg)>/gi, '')
          .replace(/<br\s*\/?>/gi, '\n')
          .replace(/<[^>]+>/g, ''),
      )
        .replace(/\r\n?/g, '\n')
        .replace(/^\n+|\n+$/g, '');
      if (!isAnsi) {
        codeBody = codeBody.replace(/\u001b\[[0-9;]*[A-Za-z]/g, '');
      }
      if (!codeBody.trim()) return '';
      const lang = isAnsi ? 'ansi' : rawLang;
      const fence = codeBody.includes('```') ? '~~~~' : '```';
      return stash(`\n\n${fence}${lang}\n${codeBody}\n${fence}\n\n`);
    })
    // 2. <details><summary>...</summary>...</details>
    .replace(
      /<details\b[^>]*>\s*(?:<summary\b[^>]*>([\s\S]*?)<\/summary>)?([\s\S]*?)<\/details>/gi,
      (_m, summaryHtml?: string, bodyHtml?: string) => {
        const title = stripHtml(summaryHtml ?? '').trim() || '点击展开详情';
        const innerMd = htmlToMarkdown(bodyHtml ?? '').trim();
        return stash(`\n\n:::details ${title}\n${innerMd}\n:::\n\n`);
      },
    )
    // 3. Tables
    .replace(/<table\b[^>]*>[\s\S]*?<\/table>/gi, (tableHtml) =>
      stash(convertHtmlTableToMarkdown(tableHtml)),
    )
    // 4. Iframes
    .replace(HTML_IFRAME_TAG_REGEX, (tag) => stash(convertHtmlIframeTag(tag)));

  // 5. Nested blockquotes (innermost first, up to 6 nesting levels — handles post-720543-1)
  for (let depth = 0; depth < 6 && /<blockquote\b/i.test(working); depth += 1) {
    working = working.replace(
      /<blockquote\b[^>]*>((?:(?!<blockquote\b)[\s\S])*?)<\/blockquote>/gi,
      (_m, inner: string) => {
        const innerMd = htmlToMarkdown(inner).trim();
        if (!innerMd) return '';
        const quoted = innerMd
          .split('\n')
          .map((line) => (line.startsWith('>') ? `>${line}` : `> ${line}`))
          .join('\n');
        return `\n\n${quoted}\n\n`;
      },
    );
  }

  // 6. Media & anchors
  working = working
    .replace(HTML_LINKED_IMG_TAG_REGEX, (tag) => stash(convertHtmlLinkedImgTag(tag)))
    .replace(HTML_ANCHOR_TAG_REGEX, (tag, inner: string) => {
      const converted = convertHtmlAnchorTag(tag, inner);
      return converted ? stash(converted) : inner;
    })
    .replace(HTML_IMG_TAG_REGEX, (tag) => stash(convertHtmlImgTag(tag)))
    // 7. Inline code
    .replace(/<code\b[^>]*>([\s\S]*?)<\/code>/gi, (_m, inner: string) => {
      const text = decodeHtmlEntities(inner.replace(/<[^>]+>/g, '')).replace(/\r?\n/g, ' ');
      if (!text) return '';
      const tick = text.includes('`') ? '``' : '`';
      const pad = text.startsWith('`') || text.endsWith('`') ? ' ' : '';
      return stash(`${tick}${pad}${text}${pad}${tick}`);
    })
    // 8. Headings, lists, inline emphasis, horizontal rules & breaks
    .replace(/<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1>/gi, (_m, lvl: string, inner: string) => {
      const hashes = '#'.repeat(Number(lvl));
      return `\n\n${hashes} ${inner.replace(/\r?\n/g, ' ').trim()}\n\n`;
    })
    .replace(/<ol\b[^>]*>([\s\S]*?)<\/ol>/gi, (_m, listInner: string) => {
      let idx = 0;
      const items = listInner.replace(/<li\b[^>]*>([\s\S]*?)<\/li>/gi, (_li, itemInner: string) => {
        idx += 1;
        return `\n${idx}. ${itemInner.trim()}`;
      });
      return `\n\n${items}\n\n`;
    })
    .replace(/<ul\b[^>]*>([\s\S]*?)<\/ul>/gi, (_m, listInner: string) => {
      const items = listInner.replace(
        /<li\b[^>]*>([\s\S]*?)<\/li>/gi,
        (_li, itemInner: string) => `\n- ${itemInner.trim()}`,
      );
      return `\n\n${items}\n\n`;
    })
    .replace(/<li\b[^>]*>([\s\S]*?)<\/li>/gi, (_m, inner: string) => `\n- ${inner.trim()}`)
    .replace(/<(?:strong|b)\b[^>]*>([\s\S]*?)<\/(?:strong|b)>/gi, '**$1**')
    .replace(/<(?:em|i)\b[^>]*>([\s\S]*?)<\/(?:em|i)>/gi, '*$1*')
    .replace(/<(?:del|s|strike)\b[^>]*>([\s\S]*?)<\/(?:del|s|strike)>/gi, '~~$1~~')
    .replace(/<mark\b[^>]*>([\s\S]*?)<\/mark>/gi, '==$1==')
    .replace(/<kbd\b[^>]*>([\s\S]*?)<\/kbd>/gi, '`$1`')
    .replace(
      /<span\b[^>]*\bclass=["'][^"']*\bspoiler\b[^"']*["'][^>]*>([\s\S]*?)<\/span>/gi,
      '||$1||',
    )
    .replace(/<hr\b[^>]*\/?>/gi, '\n\n---\n\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(?:p|div|section|article|header|footer)>/gi, '\n\n');

  let stripped = decodeHtmlEntities(working.replace(/<[^>]+>/g, ''));
  for (let pass = 0; pass < 8 && /\u0000MD_TOKEN_\d+\u0000/.test(stripped); pass += 1) {
    stripped = stripped.replace(
      /\u0000MD_TOKEN_(\d+)\u0000/g,
      (_, idx: string) => tokens[Number(idx)] ?? '',
    );
  }
  return stripped
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function extractHtmlImageUris(html: string): string[] {
  const uris: string[] = [];
  const seen = new Set<string>();
  HTML_IMG_TAG_REGEX.lastIndex = 0;

  let match: RegExpExecArray | null;
  while ((match = HTML_IMG_TAG_REGEX.exec(html)) !== null) {
    const resolved = upgradeInsecureImageUrl(extractPreferredImgSrc(match[0]));
    if (resolved && /^https?:\/\//i.test(resolved) && !seen.has(resolved)) {
      seen.add(resolved);
      uris.push(resolved);
    }
  }
  return uris;
}

function sourceContainsImageUri(source: string, uri: string): boolean {
  if (source.includes(uri)) return true;
  const sanitized = sanitizeMarkdownImageUrl(uri);
  if (sanitized !== uri && source.includes(sanitized)) return true;
  const protocolRelative = uri.replace(/^https:/i, '');
  if (protocolRelative !== uri && source.includes(protocolRelative)) return true;
  if (uri.includes('&') && source.includes(uri.replace(/&/g, '&amp;'))) return true;
  return false;
}

interface LineSegment {
  type: 'text' | 'image';
  value: string;
}

function splitLineOnPromotableImages(text: string): LineSegment[] | null {
  LINE_IMAGE_TOKEN_REGEX.lastIndex = 0;
  const segments: LineSegment[] = [];
  let lastIndex = 0;
  let hasPromoted = false;

  let match: RegExpExecArray | null;
  while ((match = LINE_IMAGE_TOKEN_REGEX.exec(text)) !== null) {
    const [fullMatch, inlineCode, linkedImg, mdImg] = match;
    if (inlineCode) continue;

    let imgUrl = '';
    if (linkedImg) {
      const inner = linkedImg.match(LINKED_MD_IMAGE_EXACT_REGEX);
      imgUrl = inner ? parseMarkdownDestination(inner[2]) : '';
    } else if (mdImg) {
      const inner = mdImg.match(MD_IMAGE_EXACT_REGEX);
      imgUrl = inner ? parseMarkdownDestination(inner[2]) : '';
    }

    if (!imgUrl) continue;

    const beforeText = text.slice(0, match.index).trim();
    const afterText = text.slice(match.index + fullMatch.length).trim();
    const sharesLineWithText = beforeText.length > 0 || afterText.length > 0;

    // Keep known small emoji / badge images inline when they sit mid-sentence.
    if (sharesLineWithText && isLikelyInlineEmoji(imgUrl)) {
      continue;
    }

    const preceding = text.slice(lastIndex, match.index);
    if (preceding.trim()) {
      segments.push({ type: 'text', value: protectLeadingInlineEmoji(preceding.trim()) });
    }
    segments.push({ type: 'image', value: fullMatch });
    lastIndex = match.index + fullMatch.length;
    hasPromoted = true;
  }

  if (!hasPromoted) return null;

  const tail = text.slice(lastIndex);
  if (tail.trim()) {
    segments.push({ type: 'text', value: protectLeadingInlineEmoji(tail.trim()) });
  }

  // Drop pure-separator glue (like `,` / `、` / `。`) sitting between or after promoted images
  const cleaned: LineSegment[] = [];
  for (let i = 0; i < segments.length; i += 1) {
    const seg = segments[i];
    if (
      seg.type === 'text' &&
      SEPARATOR_ONLY_REGEX.test(seg.value) &&
      (cleaned[cleaned.length - 1]?.type === 'image' || segments[i + 1]?.type === 'image')
    ) {
      continue;
    }
    cleaned.push(seg);
  }

  return cleaned.length > 0 ? cleaned : null;
}

/**
 * In CommonMark/GFM, EnrichedMarkdownText only routes an image to renderers.image
 * (BlockImage) when it is the sole child of a paragraph at root or blockquote level.
 * Any image sharing a line with text, punctuation, or another image falls back to
 * native inlineImage (24x24px). Promote all non-emoji images into standalone blocks
 * while preserving fenced code blocks, tables, blockquotes, and list numbering.
 */
function promoteBlockImages(markdown: string): string {
  const lines = markdown.split('\n');
  const output: string[] = [];

  let fenceChar: '`' | '~' | null = null;
  let fenceLen = 0;
  let inList = false;

  for (const line of lines) {
    // Track fenced code blocks so code examples are never modified
    if (fenceChar) {
      output.push(line);
      const closeMatch = line.match(/^\s{0,3}(`{3,}|~{3,})\s*$/);
      if (closeMatch && closeMatch[1][0] === fenceChar && closeMatch[1].length >= fenceLen) {
        fenceChar = null;
        fenceLen = 0;
      }
      continue;
    }

    const openFence = line.match(/^\s{0,3}(`{3,}|~{3,})(.*)$/);
    if (openFence && !(openFence[1][0] === '`' && openFence[2].includes('`'))) {
      fenceChar = openFence[1][0] as '`' | '~';
      fenceLen = openFence[1].length;
      inList = false;
      output.push(line);
      continue;
    }

    const trimmed = line.trim();
    if (!trimmed) {
      inList = false;
      output.push(line);
      continue;
    }

    // Do not split GFM table rows
    if (/^\s*\|.*\|\s*$/.test(line)) {
      inList = false;
      output.push(line);
      continue;
    }

    // Blockquote lines (`> ...`, `> > ...`)
    const quoteMatch = line.match(/^(\s*(?:>\s*)+)(.*)$/);
    if (quoteMatch) {
      inList = false;
      const quotePrefix = quoteMatch[1];
      const bareQuote = quotePrefix.trimEnd();
      const body = quoteMatch[2];
      const segments = splitLineOnPromotableImages(body);
      if (!segments) {
        output.push(`${quotePrefix}${protectLeadingInlineEmoji(body)}`);
        continue;
      }

      const prefix = quotePrefix.endsWith(' ') ? quotePrefix : `${quotePrefix} `;
      const joined = segments.map((seg) => `${prefix}${seg.value}`).join(`\n${bareQuote}\n`);
      const prevLine = output[output.length - 1];
      const prevIsQuoteContent =
        typeof prevLine === 'string' &&
        prevLine.trimStart().startsWith('>') &&
        prevLine.trim() !== bareQuote;
      const leading = segments[0].type === 'image' && prevIsQuoteContent ? `${bareQuote}\n` : '';
      const trailing = segments[segments.length - 1].type === 'image' ? `\n${bareQuote}` : '';
      output.push(`${leading}${joined}${trailing}`);
      continue;
    }

    // List item lines (`- ...`, `* ...`, `1. ...`, `- [ ] ...`)
    const listMatch = line.match(/^( *)((?:[-*+]|\d+[.)]) +(?:\[[ xX]\] +)?)(.*)$/);
    if (listMatch) {
      inList = true;
      const listPrefix = `${listMatch[1]}${listMatch[2]}`;
      const continuationIndent = ' '.repeat(listPrefix.length);
      const body = listMatch[3];
      const segments = splitLineOnPromotableImages(body);
      if (!segments) {
        output.push(`${listPrefix}${protectLeadingInlineEmoji(body)}`);
        continue;
      }

      const rendered = segments
        .map((seg, idx) => `${idx === 0 ? listPrefix : continuationIndent}${seg.value}`)
        .join('\n');
      output.push(rendered);
      continue;
    }

    // Indented continuation line inside an active list item
    const indentMatch = line.match(/^(\s+)(\S.*)$/);
    if (inList && indentMatch) {
      const indent = indentMatch[1];
      const body = indentMatch[2];
      const segments = splitLineOnPromotableImages(body);
      if (!segments) {
        output.push(`${indent}${protectLeadingInlineEmoji(body)}`);
        continue;
      }
      output.push(segments.map((seg) => `${indent}${seg.value}`).join('\n'));
      continue;
    }

    inList = false;

    const segments = splitLineOnPromotableImages(line);
    if (!segments) {
      output.push(protectLeadingInlineEmoji(line));
      continue;
    }

    const joined = segments.map((seg) => seg.value).join('\n\n');
    const leading = segments[0].type === 'image' ? '\n' : '';
    const trailing = segments[segments.length - 1].type === 'image' ? '\n' : '';
    output.push(`${leading}${joined}${trailing}`);
  }

  return output
    .join('\n')
    .replace(/\n((?:>[ \t]*)+)(?:\n\1)+(?=\n|$)/g, '\n$1')
    .replace(/\n(?:>[ \t]*)+(?=\n(?![ \t]*>)|$)/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

const MAX_PARSE_CACHE_SIZE = 300;
const prepareMarkdownCache = new Map<string, string>();
const extractImageUrisCache = new Map<string, string[]>();
const EMPTY_IMAGE_URIS: string[] = [];

function getLruValue<T>(cache: Map<string, T>, key: string): T | undefined {
  const value = cache.get(key);
  if (value === undefined) return undefined;
  cache.delete(key);
  cache.set(key, value);
  return value;
}

function setLruValue<T>(cache: Map<string, T>, key: string, value: T): void {
  if (cache.has(key)) {
    cache.delete(key);
  } else if (cache.size >= MAX_PARSE_CACHE_SIZE) {
    const oldestKey = cache.keys().next().value;
    if (oldestKey !== undefined) {
      cache.delete(oldestKey);
    }
  }
  cache.set(key, value);
}

/**
 * Prepare NodeSeek post/reply content for EnrichedMarkdownText:
 * 1. Preserves <img src="..."> from HTML payloads (including web-parsed replies and
 *    raw HTML pasted into Markdown posts) as standard Markdown images.
 * 2. Unwraps image-host linked images ([![alt](img)](viewer)) and normalizes image syntax.
 * 3. Promotes bare image URLs outside code/links into ![](url), and converts valid
 *    CJK-adjacent bare URLs into explicit <autolink> syntax.
 * 4. Isolates non-emoji images into standalone blocks so they render via BlockImage
 *    instead of shrinking to 24px inlineImages.
 */
/**
 * 对齐 Markdown 源文本与服务端渲染 HTML（替换 NodeSeek 表情代码、空 Markdown 回退为 HTML 转 Markdown、补齐仅存在于 HTML 的外链图片）。
 * 必须在按 `:::: tabs` / `:::details` 拆分容器块之前对整篇内容执行一次，避免把其他标签页的图片重复追加到每个子块末尾。
 */
function normalizeInlineHtmlAndCodeReports(source: string): string {
  const codeSegments: string[] = [];

  // 1. 先把 ```ansi / ~~~ansi 终端报告代码块直接注册为彩色终端图片块（与 tyrad/nodeseek 一致：不渲染普通灰白代码块，也不重复附带底部图）
  const withAnsiImages = source.replace(
    /(```+|~~~+)ansi\b[^\n]*\n([\s\S]*?)\1/gi,
    (_m, _fence: string, ansiBody: string) => {
      if (!ansiBody.trim()) return '';
      const ansiUri = registerAnsiTerminalBlock(ansiBody);
      return `\n\n![终端报告](${ansiUri})\n\n`;
    },
  );

  const masked = withAnsiImages.replace(/```[\s\S]*?```|~~~[\s\S]*?~~~|`[^`\n]+`/g, (codeChunk) => {
    const idx = codeSegments.length;
    codeSegments.push(codeChunk);
    return `\u0000CODE_SEG_${idx}\u0000`;
  });

  // Normalize raw HTML tags frequently written directly inside NodeSeek Markdown posts
  const normalized = masked
    .replace(HTML_IFRAME_TAG_REGEX, (tag) => convertHtmlIframeTag(tag) || tag)
    .replace(/<hr\b[^>]*\/?>/gi, '\n\n---\n\n')
    .replace(/<kbd\b[^>]*>([^<\n]+)<\/kbd>/gi, '`$1`')
    .replace(/<mark\b[^>]*>([^<\n]+)<\/mark>/gi, '==$1==')
    .replace(/<(?:del|s|strike)\b[^>]*>([^<\n]+)<\/(?:del|s|strike)>/gi, '~~$1~~')
    .replace(/<(?:strong|b)\b[^>]*>([^<\n]+)<\/(?:strong|b)>/gi, '**$1**')
    .replace(/<(?:em|i)\b[^>]*>([^<\n]+)<\/(?:em|i)>/gi, '*$1*')
    .replace(
      /<span\b[^>]*\bclass=["'][^"']*\bspoiler\b[^"']*["'][^>]*>([^<\n]+)<\/span>/gi,
      '||$1||',
    )
    .replace(/<\/?center\b[^>]*>/gi, '')
    .split('\n')
    .map((line) => {
      if (!/<br\s*\/?>/i.test(line)) return line;
      // GFM 表格行内的 <br> 转为斜杠分隔，避免直接换行打断表格结构
      if (/^\s*\|.*\|\s*$/.test(line)) {
        return line.replace(/<br\s*\/?>/gi, ' / ');
      }
      return line.replace(/<br\s*\/?>/gi, '\n');
    })
    .join('\n');

  return normalized.replace(
    /\u0000CODE_SEG_(\d+)\u0000/g,
    (_, idx: string) => codeSegments[Number(idx)] ?? '',
  );
}

export function reconcileRichContentSource(
  content?: string | null,
  contentRendered?: string | null,
): string {
  const renderedImages = contentRendered ? extractHtmlImageUris(contentRendered) : [];
  let source = replaceNodeSeekStickerTokens(content?.trim() ?? '', contentRendered);

  if (contentRendered) {
    if (!source || source === stripHtml(contentRendered)) {
      source = replaceNodeSeekStickerTokens(htmlToMarkdown(contentRendered), contentRendered);
    } else if (renderedImages.length > 0) {
      const missingImages = renderedImages.filter((uri) => !sourceContainsImageUri(source, uri));
      if (missingImages.length > 0) {
        source = `${source}\n\n${missingImages.map((uri) => formatMarkdownImage('', uri)).join('\n\n')}`;
      }
    }
  }

  return source;
}

export function prepareMarkdownSource(
  content?: string | null,
  contentRendered?: string | null,
): string {
  const cacheKey = `${content ?? ''}\0${contentRendered ?? ''}`;
  const cached = getLruValue(prepareMarkdownCache, cacheKey);
  if (cached !== undefined) {
    return cached;
  }

  const renderedImages = contentRendered ? extractHtmlImageUris(contentRendered) : [];
  const renderedImageSet = new Set(renderedImages);
  const source = reconcileRichContentSource(content, contentRendered);

  if (!source) {
    setLruValue(prepareMarkdownCache, cacheKey, '');
    return '';
  }

  const normalized = normalizeInlineHtmlAndCodeReports(source.replace(/\r\n/g, '\n'));

  const withMarkdownImages = normalized.replace(
    PREPROCESS_REGEX,
    (
      fullMatch,
      codeSegment?: string,
      htmlLinkedImg?: string,
      htmlAnchor?: string,
      htmlImg?: string,
      htmlTag?: string,
      linkedMdImg?: string,
      mdImg?: string,
      mdLink?: string,
      angleAutolink?: string,
      bareUrl?: string,
      goPath?: string,
      offset?: number,
      fullStr?: string,
    ) => {
      if (codeSegment || htmlTag || mdLink || angleAutolink) {
        return fullMatch;
      }

      if (htmlLinkedImg) {
        return convertHtmlLinkedImgTag(htmlLinkedImg) || fullMatch;
      }

      if (htmlImg) {
        return convertHtmlImgTag(htmlImg) || fullMatch;
      }

      if (htmlAnchor) {
        const inner = htmlAnchor.replace(/^<a\b[^>]*>/i, '').replace(/<\/a>$/i, '');
        return convertHtmlAnchorTag(htmlAnchor, inner) ?? fullMatch;
      }

      if (linkedMdImg) {
        const parts = linkedMdImg.match(LINKED_MD_IMAGE_EXACT_REGEX);
        if (!parts) return fullMatch;
        const alt = parts[1];
        const imgUrl = parseMarkdownDestination(parts[2]);
        const linkUrl = parseMarkdownDestination(parts[3]);
        if (!imgUrl) return fullMatch;

        const normalizedImg = formatMarkdownImage(alt, imgUrl);
        if (!linkUrl || isRedundantImageLink(imgUrl, linkUrl)) {
          return normalizedImg;
        }
        return `[${normalizedImg}](${linkUrl})`;
      }

      if (mdImg) {
        const parts = mdImg.match(MD_IMAGE_EXACT_REGEX);
        if (!parts) return fullMatch;
        const imgUrl = parseMarkdownDestination(parts[2]);
        return imgUrl ? formatMarkdownImage(parts[1], imgUrl) : fullMatch;
      }

      if (bareUrl) {
        const { url, trailing } = stripTrailingPunct(bareUrl);
        const upgradedUrl = upgradeInsecureImageUrl(url);
        if (isImageUrl(url) || renderedImageSet.has(upgradedUrl)) {
          return `${formatMarkdownImage('', upgradedUrl)}${trailing}`;
        }
        if (isValidAutolinkUrl(url)) {
          return `<${sanitizeAutolinkUrl(url)}>${trailing}`;
        }
        return fullMatch;
      }

      if (goPath) {
        const prevChar =
          typeof offset === 'number' && offset > 0 && fullStr ? fullStr[offset - 1] : '';
        if (prevChar && /[a-zA-Z0-9_./:-]/.test(prevChar)) {
          return fullMatch;
        }
        return `[${goPath}](${DEFAULT_API_HOST}${goPath})`;
      }

      return fullMatch;
    },
  );

  const result = promoteBlockImages(withMarkdownImages);
  setLruValue(prepareMarkdownCache, cacheKey, result);
  return result;
}

/** Extract all unique image URLs in document order for gallery preview */
export function extractMarkdownImageUris(markdown: string): string[] {
  if (!markdown) return EMPTY_IMAGE_URIS;
  const cached = getLruValue(extractImageUrisCache, markdown);
  if (cached !== undefined) {
    return cached;
  }

  const uris: string[] = [];
  const seen = new Set<string>();
  EXTRACT_IMAGE_REGEX.lastIndex = 0;

  let match: RegExpExecArray | null;
  while ((match = EXTRACT_IMAGE_REGEX.exec(markdown)) !== null) {
    if (match[1]) continue; // Skip code blocks & inline code
    const uri = match[2] ? parseMarkdownDestination(match[2]) : '';
    if (uri && !isNodeSeekStickerUrl(uri) && !seen.has(uri)) {
      seen.add(uri);
      uris.push(uri);
    }
  }
  setLruValue(extractImageUrisCache, markdown, uris);
  return uris;
}
