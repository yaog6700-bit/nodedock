const ANSI_TERMINAL_URL_PREFIX = 'https://ansi.nodedock.local/report/';
const MAX_ANSI_STORE_SIZE = 250;

const ansiSourceStore = new Map<string, string>();

function fnv1a64Hex(input: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0xcbf29ce4;
  for (let i = 0; i < input.length; i += 1) {
    const code = input.charCodeAt(i);
    h1 ^= code & 0xff;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= (code >> 8) & 0xff;
    h2 = Math.imul(h2, 0x01000193);
  }
  const p1 = (h1 >>> 0).toString(16).padStart(8, '0');
  const p2 = (h2 >>> 0).toString(16).padStart(8, '0');
  return `${p1}${p2}-${input.length.toString(16)}`;
}

export function isAnsiTerminalImageUrl(rawUri?: string | null): boolean {
  if (!rawUri) return false;
  return rawUri.toLowerCase().startsWith(ANSI_TERMINAL_URL_PREFIX);
}

export function registerAnsiTerminalBlock(rawAnsi: string): string {
  const normalized = rawAnsi.replace(/\r\n/g, '\n').replace(/^\n+|\n+$/g, '');
  const hash = fnv1a64Hex(normalized);
  const uri = `${ANSI_TERMINAL_URL_PREFIX}${hash}.png`;
  if (ansiSourceStore.has(uri)) {
    ansiSourceStore.delete(uri);
  } else if (ansiSourceStore.size >= MAX_ANSI_STORE_SIZE) {
    const oldest = ansiSourceStore.keys().next().value;
    if (oldest !== undefined) {
      ansiSourceStore.delete(oldest);
    }
  }
  ansiSourceStore.set(uri, normalized);
  return uri;
}

export function getAnsiTerminalSource(rawUri: string): string | undefined {
  return ansiSourceStore.get(rawUri);
}

export function stripAnsiControlSequences(ansi: string): string {
  return ansi
    .replace(/\u001b\[[0-9;?]*[A-Za-z]/g, '')
    .replace(/.\u0008/g, '')
    .replace(/\u0008/g, '');
}

export function extractReportUrlFromAnsi(ansi: string): string | undefined {
  const plain = stripAnsiControlSequences(ansi);
  const checkPlaceMatch = plain.match(
    /https?:\/\/(?:report\.check\.place\/[A-Za-z0-9/_-]+\.svg|(?:www\.)?(?:nodequality\.(?:com|org)|tcpquality\.[a-z0-9.-]+)\/[^\s]+)/i,
  );
  if (checkPlaceMatch) return checkPlaceMatch[0];
  const anyUrlMatch = plain.match(/报告链接[：:]\s*(https?:\/\/[^\s]+)/i);
  return anyUrlMatch?.[1];
}
