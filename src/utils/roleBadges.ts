export type RoleBadgeTone =
  'admin' | 'mod' | 'dev' | 'vendor' | 'bot' | 'warning' | 'muted' | 'neutral';

export interface ResolvedBadgeVisual {
  label: string;
  tone: RoleBadgeTone;
}

const CANONICAL_ROLE_MAP: Record<string, ResolvedBadgeVisual> = {
  admin: { label: '管理', tone: 'admin' },
  administrator: { label: '管理', tone: 'admin' },
  superadmin: { label: '超管', tone: 'admin' },
  管理: { label: '管理', tone: 'admin' },
  管理员: { label: '管理', tone: 'admin' },
  超管: { label: '超管', tone: 'admin' },
  站长: { label: '站长', tone: 'admin' },
  mod: { label: '版主', tone: 'mod' },
  moderator: { label: '版主', tone: 'mod' },
  版主: { label: '版主', tone: 'mod' },
  协管: { label: '协管', tone: 'mod' },
  dev: { label: 'DEV', tone: 'dev' },
  developer: { label: 'DEV', tone: 'dev' },
  开发: { label: 'DEV', tone: 'dev' },
  开发者: { label: 'DEV', tone: 'dev' },
  技术: { label: 'DEV', tone: 'dev' },
  sponsor: { label: '赞助', tone: 'vendor' },
  赞助: { label: '赞助', tone: 'vendor' },
  赞助商: { label: '赞助', tone: 'vendor' },
  vendor: { label: '商家', tone: 'vendor' },
  merchant: { label: '商家', tone: 'vendor' },
  商家: { label: '商家', tone: 'vendor' },
  认证商家: { label: '认证商家', tone: 'vendor' },
  官方: { label: '官方', tone: 'admin' },
  channel: { label: '频道', tone: 'vendor' },
  频道: { label: '频道', tone: 'vendor' },
  bot: { label: 'BOT', tone: 'bot' },
  机器人: { label: 'BOT', tone: 'bot' },
  active: { label: '活跃', tone: 'dev' },
  活跃: { label: '活跃', tone: 'dev' },
  arrange: { label: '公关策划', tone: 'mod' },
  公关策划: { label: '公关策划', tone: 'mod' },
  contributor: { label: '贡献者', tone: 'dev' },
  贡献者: { label: '贡献者', tone: 'dev' },
  reviewer: { label: '审核', tone: 'mod' },
  audit: { label: '审核', tone: 'mod' },
  审核: { label: '审核', tone: 'mod' },
  vip: { label: 'VIP', tone: 'vendor' },
  pro: { label: 'PRO', tone: 'neutral' },
  已停用: { label: '已停用', tone: 'muted' },
  停用: { label: '已停用', tone: 'muted' },
  已注销: { label: '已注销', tone: 'muted' },
};

const NON_ROLE_TOPIC_TAGS = new Set([
  '楼主',
  'op',
  '置顶',
  '热',
  '只读',
  'readonly',
  'read-only',
  '锁定',
  '已锁定',
  '精华',
  '推荐',
]);

export function resolveAuthorBadgeVisual(rawBadge: string): ResolvedBadgeVisual | null {
  const trimmed = rawBadge.replace(/\s+/g, ' ').trim();
  if (!trimmed) return null;
  const lower = trimmed.toLowerCase();
  if (NON_ROLE_TOPIC_TAGS.has(lower)) {
    return null;
  }

  const direct = CANONICAL_ROLE_MAP[lower] ?? CANONICAL_ROLE_MAP[trimmed];
  if (direct) return direct;

  if (/(?:禁言|封禁|风险|违规|警告|处罚)/.test(trimmed)) {
    return { label: trimmed, tone: 'warning' };
  }
  if (/(?:停用|注销)/.test(trimmed)) {
    return { label: trimmed, tone: 'muted' };
  }
  if (/(?:管理|站长|官方)/.test(trimmed)) {
    return { label: trimmed, tone: 'admin' };
  }
  if (/(?:版主|协管|巡查)/.test(trimmed)) {
    return { label: trimmed, tone: 'mod' };
  }
  if (/\bdev\b|开发/i.test(trimmed)) {
    return { label: trimmed, tone: 'dev' };
  }
  if (/(?:商家|赞助|认证|频道)/.test(trimmed)) {
    return { label: trimmed, tone: 'vendor' };
  }

  return { label: trimmed, tone: 'neutral' };
}
