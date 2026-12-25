/**
 * NodeDock 客户端零宽隐形指纹（方案 A，零后端服务器）：
 * - 发帖 / 回帖末尾追加 4 个 Unicode 格式字符（WORD JOINER + ZWSP + ZWNJ + WORD JOINER）：
 *   在网页端和其他客户端中为 0 像素、不换行、完全不可见；
 * - NodeDock 解析帖子详情与楼层时检测到该指纹后自动剥离（保证应用内复制与二次编辑 100% 纯净），
 *   并在作者昵称旁点亮专属「NodeDock」客户端徽章。
 */
export const NODEDOCK_CLIENT_STAMP = '\u2060\u200B\u200C\u2060';

const LITERAL_OR_ENTITY_STAMP_REGEX =
  /\u2060\u200B\u200C\u2060|&#(?:8288|x2060);&#(?:8203|x200b);&#(?:8204|x200c);&#(?:8288|x2060);/i;

const STRIP_STAMP_GLOBAL_REGEX =
  /[ \t]*(?:\n\n)?(?:\u2060\u200B\u200C\u2060|&#(?:8288|x2060);&#(?:8203|x200b);&#(?:8204|x200c);&#(?:8288|x2060);)/gi;

const ENDS_WITH_BLOCK_STRUCTURE_REGEX = /(?:```|~~~)[ \t]*$|\|[ \t]*$|<\/[a-z0-9-]+>[ \t]*$/i;
const ENDS_WITH_BARE_URL_REGEX = /https?:\/\/[^\s<>)\]`]+$/i;

export function hasClientBadgeStamp(input?: string | null): boolean {
  if (!input) return false;
  return LITERAL_OR_ENTITY_STAMP_REGEX.test(input);
}

export function stripClientBadgeStamp<T extends string | null | undefined>(input: T): T {
  if (!input || !hasClientBadgeStamp(input)) {
    return input;
  }
  const stripped = input.replace(STRIP_STAMP_GLOBAL_REGEX, '').replace(/<p>\s*<\/p>\s*$/i, '');
  return stripped as T;
}

/**
 * 在发往 NodeSeek 的 Markdown 末尾安全追加隐形指纹（幂等，自动避开围栏代码块、表格与裸 URL 尾部）。
 */
export function appendClientBadgeStamp(markdown: string, enabled = true): string {
  const clean = stripClientBadgeStamp(markdown).trimEnd();
  if (!enabled || !clean.trim()) {
    return clean;
  }
  if (ENDS_WITH_BLOCK_STRUCTURE_REGEX.test(clean)) {
    return `${clean}\n\n${NODEDOCK_CLIENT_STAMP}`;
  }
  if (ENDS_WITH_BARE_URL_REGEX.test(clean)) {
    return `${clean} ${NODEDOCK_CLIENT_STAMP}`;
  }
  return `${clean}${NODEDOCK_CLIENT_STAMP}`;
}
