interface LogEntry {
  time: string;
  level: 'DEBUG' | 'INFO' | 'WARN' | 'ERROR';
  message: string;
}

const MAX_RING_ENTRIES = 60;
const recentEntries: LogEntry[] = [];

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function formatNowTime(): string {
  const d = new Date();
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
}

function sanitizeLogText(input: string): string {
  return input
    .replace(
      /(cookie|csrf[-_]?token|x-api-key|authorization|bearer|session)\s*[:=]\s*[^\s,;]+/gi,
      '$1=[REDACTED]',
    )
    .replace(/\b[A-Za-z0-9_-]{32,}\b/g, '[TOKEN_REDACTED]')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 320);
}

function recordEntry(level: LogEntry['level'], args: unknown[]): void {
  try {
    const raw = args
      .map((item) => {
        if (item instanceof Error) {
          return `${item.name}: ${item.message}`;
        }
        if (typeof item === 'string') {
          return item;
        }
        try {
          return JSON.stringify(item);
        } catch {
          return String(item);
        }
      })
      .join(' ');
    const clean = sanitizeLogText(raw);
    if (!clean) return;
    recentEntries.push({
      time: formatNowTime(),
      level,
      message: clean,
    });
    if (recentEntries.length > MAX_RING_ENTRIES) {
      recentEntries.shift();
    }
  } catch {
    // Never let diagnostics collection interrupt runtime
  }
}

export function getRecentDiagnosticLogs(limit = 20): string[] {
  if (recentEntries.length === 0) {
    return [];
  }
  return recentEntries
    .slice(-limit)
    .map((entry) => `${entry.time} [${entry.level}] ${entry.message}`);
}

export function getFullDiagnosticSessionLog(header: string): string {
  const lines: string[] = [
    header,
    `Exported ${new Date().toISOString()}`,
    '',
    '-- Recent App Logs --',
  ];
  if (recentEntries.length === 0) {
    lines.push('(No warnings or error events recorded in current session)');
  } else {
    for (const entry of recentEntries) {
      lines.push(`${entry.time} [${entry.level}] ${entry.message}`);
    }
  }
  return lines.join('\n');
}

/**
 * 开发环境日志工具：控制台仅在 `__DEV__` 下输出（生产静默），
 * 同时在内存中保留脱敏后的最近会话摘要供「反馈与支持」诊断导出使用。
 */
export const logger = {
  debug(...args: unknown[]): void {
    if (__DEV__) {
      console.debug(...args);
    }
  },
  info(...args: unknown[]): void {
    recordEntry('INFO', args);
    if (__DEV__) {
      console.info(...args);
    }
  },
  warn(...args: unknown[]): void {
    recordEntry('WARN', args);
    if (__DEV__) {
      console.warn(...args);
    }
  },
  error(...args: unknown[]): void {
    recordEntry('ERROR', args);
    if (__DEV__) {
      console.error(...args);
    }
  },
} as const;
