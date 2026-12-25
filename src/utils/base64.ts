export type Base64DecodeResult =
  { ok: true; decoded: string; normalizedInput: string } | { ok: false; error: string };

export interface DetectedBase64Item {
  encoded: string;
  normalized: string;
  decoded: string;
}

const BASE64_PATTERN = /^[A-Za-z0-9+/]*={0,2}$/;
const SURROUNDING_EDGE_PUNCT_REGEX =
  /^[\s"'`()[\]{}<>《》「」『』【】（）,.;:!?，。；：、！？—–-]+|[\s"'`()[\]{}<>《》「」『』【】（）,.;:!?，。；：、！？—–-]+$/g;
const EMBEDDED_TOKEN_REGEX = /[A-Za-z0-9+/_-]{4,}={0,2}/g;

/**
 * Safe UTF-8 -> Base64 encoder using btoa.
 * Produces identical output to btoa() for ASCII strings and also supports Chinese/emoji without throwing.
 */
export function encodeTextToBase64(input: string): string {
  const bytes = new TextEncoder().encode(input);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function isContinuationByte(byte: number): boolean {
  return (byte & 0xc0) === 0x80;
}

function isDisallowedCodePoint(cp: number): boolean {
  if (cp === 0xfffd) return true;
  if (cp <= 0x08 || cp === 0x0b || cp === 0x0c || (cp >= 0x0e && cp <= 0x1f) || cp === 0x7f) {
    return true;
  }
  return false;
}

/**
 * Pure-JS strict UTF-8 decoder so behavior is consistent across Hermes and Node without TextDecoder fatal flags.
 */
function decodeUtf8Strict(bytes: Uint8Array): string | null {
  if (bytes.length === 0) return null;
  const chars: string[] = [];
  let i = 0;

  while (i < bytes.length) {
    const b0 = bytes[i];
    let cp: number;

    if (b0 <= 0x7f) {
      cp = b0;
      i += 1;
    } else if (b0 >= 0xc2 && b0 <= 0xdf) {
      if (i + 1 >= bytes.length) return null;
      const b1 = bytes[i + 1];
      if (!isContinuationByte(b1)) return null;
      cp = ((b0 & 0x1f) << 6) | (b1 & 0x3f);
      i += 2;
    } else if (b0 >= 0xe0 && b0 <= 0xef) {
      if (i + 2 >= bytes.length) return null;
      const b1 = bytes[i + 1];
      const b2 = bytes[i + 2];
      if (!isContinuationByte(b1) || !isContinuationByte(b2)) return null;
      if (b0 === 0xe0 && b1 < 0xa0) return null;
      if (b0 === 0xed && b1 > 0x9f) return null;
      cp = ((b0 & 0x0f) << 12) | ((b1 & 0x3f) << 6) | (b2 & 0x3f);
      i += 3;
    } else if (b0 >= 0xf0 && b0 <= 0xf4) {
      if (i + 3 >= bytes.length) return null;
      const b1 = bytes[i + 1];
      const b2 = bytes[i + 2];
      const b3 = bytes[i + 3];
      if (!isContinuationByte(b1) || !isContinuationByte(b2) || !isContinuationByte(b3))
        return null;
      if (b0 === 0xf0 && b1 < 0x90) return null;
      if (b0 === 0xf4 && b1 > 0x8f) return null;
      cp = ((b0 & 0x07) << 18) | ((b1 & 0x3f) << 12) | ((b2 & 0x3f) << 6) | (b3 & 0x3f);
      i += 4;
    } else {
      return null;
    }

    if (isDisallowedCodePoint(cp)) {
      return null;
    }
    chars.push(String.fromCodePoint(cp));
  }

  const decoded = chars.join('');
  return decoded.length > 0 ? decoded : null;
}

function tryDecodeCandidate(candidate: string): { decoded: string; normalized: string } | null {
  const compact = candidate.replace(/\s+/g, '');
  if (!compact) return null;

  const standard = compact.replace(/-/g, '+').replace(/_/g, '/');
  if (!BASE64_PATTERN.test(standard)) return null;

  const unpadded = standard.replace(/=+$/, '');
  if (unpadded.length < 2 || unpadded.length % 4 === 1) return null;

  const padLen = (4 - (unpadded.length % 4)) % 4;
  const padded = unpadded + '='.repeat(padLen);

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

  const decoded = decodeUtf8Strict(bytes);
  if (!decoded) return null;

  return { decoded, normalized: padded };
}

/**
 * Decode Base64 text (supports standard, URL-safe, missing padding, surrounding punctuation, or embedded tokens).
 */
export function decodeBase64Text(input: string): Base64DecodeResult {
  if (!input.trim()) {
    return { ok: false, error: '未选中任何文字' };
  }

  const direct = tryDecodeCandidate(input);
  if (direct) {
    return { ok: true, decoded: direct.decoded, normalizedInput: direct.normalized };
  }

  const stripped = input.replace(SURROUNDING_EDGE_PUNCT_REGEX, '');
  if (stripped && stripped !== input) {
    const strippedResult = tryDecodeCandidate(stripped);
    if (strippedResult) {
      return {
        ok: true,
        decoded: strippedResult.decoded,
        normalizedInput: strippedResult.normalized,
      };
    }
  }

  const tokens = input.match(EMBEDDED_TOKEN_REGEX);
  if (tokens) {
    const sorted = [...tokens].sort((a, b) => b.length - a.length);
    for (const token of sorted) {
      if (token.length < 6 && !token.endsWith('=')) continue;
      const tokenResult = tryDecodeCandidate(token);
      if (tokenResult) {
        return {
          ok: true,
          decoded: tokenResult.decoded,
          normalizedInput: tokenResult.normalized,
        };
      }
    }
  }

  return {
    ok: false,
    error: '无法解析为有效的 Base64 文本，请检查选中内容是否完整。',
  };
}

/**
 * Returns true if the decoded output itself looks like another layer of valid Base64 text.
 */
export function canDecodeBase64Again(decoded: string): boolean {
  const trimmed = decoded.trim();
  if (trimmed.length < 4 || /\s/.test(trimmed)) return false;
  const next = tryDecodeCandidate(trimmed);
  return Boolean(next && next.decoded !== trimmed);
}

const MAX_AUTO_DETECT_ITEMS = 5;
const MAX_SCAN_TEXT_LENGTH = 20000;
const DETECT_CACHE_MAX_ENTRIES = 256;

const EMPTY_DETECTED_ITEMS: readonly DetectedBase64Item[] = Object.freeze([]);
const detectCache = new Map<string, readonly DetectedBase64Item[]>();

const QUICK_CANDIDATE_PRECHECK_REGEX = /[A-Za-z0-9+/]{6}={1,2}|[A-Za-z0-9+/]{8}/;
const FENCED_CODE_REGEX =
  /(^|\n)[ \t]{0,3}(`{3,}|~{3,})[^\n]*\n[\s\S]*?(?:\n[ \t]{0,3}\2[ \t]*(?=\n|$)|$)/g;
const INLINE_CODE_REGEX = /``[^`\n]+``|`[^`\n]+`/g;
const MARKDOWN_IMAGE_REGEX = /!\[[^\]]*\]\([^)\s]+(?:\s+"[^"]*")?\)/g;
const MARKDOWN_LINK_REGEX = /\[([^\]]*)\]\(([^)\s]+(?:\s+"[^"]*")?)\)/g;
const AUTO_LINK_REGEX = /<(?:https?:\/\/|mailto:)[^>\s]+>/gi;
const BARE_URL_REGEX =
  /(?:https?:\/\/|ftp:\/\/|mailto:|data:|magnet:\?|tg:\/\/|weixin:\/\/)[^\s<>()[\]"'`]+|\bwww\.[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}(?:\/[^\s<>()[\]"'`]*)?/gi;

const CANDIDATE_BASE64_REGEX = /[A-Za-z0-9+/]{6,}={0,2}/g;
const PREFIX_DISALLOWED_CHAR_REGEX = /[A-Za-z0-9+/_.-]/;
const SUFFIX_DISALLOWED_CHAR_REGEX = /[A-Za-z0-9+/=_-]/;

const BASE64_HINT_CONTEXT_REGEX =
  /(?:base64|b64|解码|加密|密文|口令|兑换码|邀请码|节点|订阅|抽奖|微信|vx|wx|wechat|v信号|微信号|绿色|绿泡泡|企鹅|qq|电报|tg|telegram|联系|私聊|邮箱|mail|email)\s*[:：\-—~=(（【「[\s]*$/i;

const PURE_DIGITS_REGEX = /^\d+$/;
const PURE_HEX_REGEX = /^[0-9a-fA-F]+$/;
const PURE_LOWER_REGEX = /^[a-z]+$/;
const PURE_UPPER_REGEX = /^[A-Z]+$/;
const CAMEL_OR_PASCAL_REGEX = /^[A-Z]?[a-z]+(?:[A-Z][a-z]+)+$/;
const REPEATED_CHAR_REGEX = /^(.)\1+$/;
const WEIRD_ASCII_SYMBOL_REGEX = /[^A-Za-z0-9\s._\-:/?&=+@#,;!()'"[\]%*]/;
const SAFE_URL_PREFIX_REGEX = /^https?:\/\/[^\s]+$/i;
const EMAIL_LIKE_REGEX = /^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/;

function maskWithSpaces(match: string): string {
  return ' '.repeat(match.length);
}

function stripNonDetectableRegions(markdown: string): string {
  let text = markdown;
  if (text.includes('```') || text.includes('~~~')) {
    text = text.replace(FENCED_CODE_REGEX, (m) => m.replace(/[^\n]/g, ' '));
  }
  if (text.includes('`')) {
    text = text.replace(INLINE_CODE_REGEX, maskWithSpaces);
  }
  if (text.includes('](')) {
    text = text
      .replace(MARKDOWN_IMAGE_REGEX, maskWithSpaces)
      .replace(MARKDOWN_LINK_REGEX, (_m, label: string) => ` ${label} `);
  }
  if (text.includes('<') && text.includes(':')) {
    text = text.replace(AUTO_LINK_REGEX, maskWithSpaces);
  }
  if (text.includes(':') || text.includes('www.') || text.includes('WWW.')) {
    text = text.replace(BARE_URL_REGEX, maskWithSpaces);
  }
  return text;
}

function getCachedDetectResult(key: string): readonly DetectedBase64Item[] | undefined {
  const hit = detectCache.get(key);
  if (hit !== undefined) {
    detectCache.delete(key);
    detectCache.set(key, hit);
  }
  return hit;
}

function setCachedDetectResult(key: string, value: readonly DetectedBase64Item[]): void {
  if (detectCache.size >= DETECT_CACHE_MAX_ENTRIES) {
    const oldestKey = detectCache.keys().next().value;
    if (oldestKey !== undefined) {
      detectCache.delete(oldestKey);
    }
  }
  detectCache.set(key, value);
}

function hasBase64HintBefore(text: string, index: number): boolean {
  const lineStart = text.lastIndexOf('\n', Math.max(0, index - 1)) + 1;
  const windowStart = Math.max(lineStart, index - 28);
  const before = text.slice(windowStart, index);
  return BASE64_HINT_CONTEXT_REGEX.test(before);
}

function countCaseTransitions(token: string): number {
  let transitions = 0;
  let prevCase: 'upper' | 'lower' | null = null;
  for (let i = 0; i < token.length; i += 1) {
    const code = token.charCodeAt(i);
    if (code >= 65 && code <= 90) {
      if (prevCase === 'lower') transitions += 1;
      prevCase = 'upper';
    } else if (code >= 97 && code <= 122) {
      if (prevCase === 'upper') transitions += 1;
      prevCase = 'lower';
    }
  }
  return transitions;
}

function passesTokenHeuristics(raw: string, hasHint: boolean): boolean {
  if (raw.length % 4 !== 0) return false;

  const hasPadding = raw.endsWith('=');
  const body = hasPadding ? raw.replace(/=+$/, '') : raw;
  if (body.length < 4 || REPEATED_CHAR_REGEX.test(body)) return false;

  if (PURE_DIGITS_REGEX.test(body)) return false;

  if (hasPadding) {
    return raw.length >= 8;
  }

  if (PURE_HEX_REGEX.test(raw)) return false;

  const minLen = hasHint ? 8 : 12;
  if (raw.length < minLen) return false;

  if (PURE_LOWER_REGEX.test(raw) || PURE_UPPER_REGEX.test(raw)) {
    return false;
  }

  const hasUpper = /[A-Z]/.test(raw);
  const hasLower = /[a-z]/.test(raw);
  const hasDigit = /\d/.test(raw);
  const hasSymbol = /[+/]/.test(raw);

  if (hasHint) {
    if (CAMEL_OR_PASCAL_REGEX.test(raw) && !hasDigit && !hasSymbol) {
      return countCaseTransitions(raw) >= 3;
    }
    return (hasUpper && hasLower) || hasDigit || hasSymbol;
  }

  if (hasDigit || hasSymbol) {
    return (hasUpper && hasLower) || (hasSymbol && (hasUpper || hasLower));
  }

  if (CAMEL_OR_PASCAL_REGEX.test(raw)) return false;
  return raw.length >= 16 && hasUpper && hasLower && countCaseTransitions(raw) >= 4;
}

function isCommonReadableCodePoint(cp: number): boolean {
  if ((cp >= 0x20 && cp <= 0x7e) || cp === 0x09 || cp === 0x0a || cp === 0x0d) {
    return true;
  }
  if ((cp >= 0x4e00 && cp <= 0x9fff) || (cp >= 0x3400 && cp <= 0x4dbf)) {
    return true;
  }
  if (
    (cp >= 0x3000 && cp <= 0x303f) ||
    (cp >= 0xff00 && cp <= 0xffef) ||
    (cp >= 0x2000 && cp <= 0x206f)
  ) {
    return true;
  }
  if (cp >= 0x00c0 && cp <= 0x024f) {
    return true;
  }
  if (
    (cp >= 0x1f300 && cp <= 0x1faff) ||
    (cp >= 0x2600 && cp <= 0x27bf) ||
    cp === 0xfe0f ||
    cp === 0x200d
  ) {
    return true;
  }
  return false;
}

function isHumanReadableDecoded(decoded: string, rawToken: string, hasHint: boolean): boolean {
  const trimmed = decoded.trim();
  if (trimmed.length < 2 || trimmed === rawToken) return false;

  let total = 0;
  let readable = 0;
  let cjkCount = 0;
  let asciiAlnum = 0;
  let asciiSpace = 0;
  let weirdAscii = 0;

  for (const ch of trimmed) {
    const cp = ch.codePointAt(0);
    if (cp === undefined) return false;
    if ((cp >= 0x80 && cp <= 0x9f) || (cp >= 0xe000 && cp <= 0xf8ff)) {
      return false;
    }
    total += 1;
    if (isCommonReadableCodePoint(cp)) {
      readable += 1;
    }
    if ((cp >= 0x4e00 && cp <= 0x9fff) || (cp >= 0x3400 && cp <= 0x4dbf)) {
      cjkCount += 1;
    } else if (
      (cp >= 0x30 && cp <= 0x39) ||
      (cp >= 0x41 && cp <= 0x5a) ||
      (cp >= 0x61 && cp <= 0x7a)
    ) {
      asciiAlnum += 1;
    } else if (cp === 0x20 || cp === 0x09 || cp === 0x0a || cp === 0x0d) {
      asciiSpace += 1;
    } else if (cp < 0x80 && WEIRD_ASCII_SYMBOL_REGEX.test(ch)) {
      weirdAscii += 1;
    }
  }

  if (total === 0 || readable / total < 0.9) {
    return false;
  }

  if (cjkCount > 0) {
    return true;
  }

  if (SAFE_URL_PREFIX_REGEX.test(trimmed) || EMAIL_LIKE_REGEX.test(trimmed)) {
    return true;
  }

  if (asciiAlnum < 2) return false;
  if (total < 16 && weirdAscii > 0) return false;
  if (weirdAscii / total > 0.08) return false;

  const punctCount = total - asciiAlnum - asciiSpace;
  if (punctCount / total > 0.45) return false;

  if (!hasHint && !rawToken.endsWith('=') && trimmed.length < 6) {
    return false;
  }

  return true;
}

export function detectBase64Candidates(markdown: string): readonly DetectedBase64Item[] {
  if (!markdown || markdown.length < 8) return EMPTY_DETECTED_ITEMS;

  const cached = getCachedDetectResult(markdown);
  if (cached !== undefined) {
    return cached;
  }

  const source =
    markdown.length > MAX_SCAN_TEXT_LENGTH ? markdown.slice(0, MAX_SCAN_TEXT_LENGTH) : markdown;

  if (!QUICK_CANDIDATE_PRECHECK_REGEX.test(source)) {
    setCachedDetectResult(markdown, EMPTY_DETECTED_ITEMS);
    return EMPTY_DETECTED_ITEMS;
  }

  const masked = stripNonDetectableRegions(source);

  const results: DetectedBase64Item[] = [];
  const seenNormalized = new Set<string>();
  const seenDecoded = new Set<string>();

  CANDIDATE_BASE64_REGEX.lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = CANDIDATE_BASE64_REGEX.exec(masked)) !== null) {
    const raw = match[0];
    const start = match.index;
    const end = start + raw.length;

    const prevChar = start > 0 ? masked[start - 1] : '';
    const nextChar = end < masked.length ? masked[end] : '';
    if (prevChar && PREFIX_DISALLOWED_CHAR_REGEX.test(prevChar)) continue;
    if (nextChar && SUFFIX_DISALLOWED_CHAR_REGEX.test(nextChar)) continue;

    const hasHint = hasBase64HintBefore(masked, start);
    if (!passesTokenHeuristics(raw, hasHint)) continue;

    const decodedResult = tryDecodeCandidate(raw);
    if (!decodedResult) continue;

    if (!isHumanReadableDecoded(decodedResult.decoded, raw, hasHint)) continue;

    const dedupeDecodedKey = decodedResult.decoded.trim();
    if (seenNormalized.has(decodedResult.normalized) || seenDecoded.has(dedupeDecodedKey)) {
      continue;
    }

    seenNormalized.add(decodedResult.normalized);
    seenDecoded.add(dedupeDecodedKey);
    results.push({
      encoded: raw,
      normalized: decodedResult.normalized,
      decoded: decodedResult.decoded,
    });

    if (results.length >= MAX_AUTO_DETECT_ITEMS) {
      break;
    }
  }

  const finalResult: readonly DetectedBase64Item[] =
    results.length === 0 ? EMPTY_DETECTED_ITEMS : Object.freeze(results);
  setCachedDetectResult(markdown, finalResult);
  return finalResult;
}
