import type { Member } from '@/api/types';

/**
 * 校验缓存/查询到的当前账号资料是否归属于当前活跃用户名，
 * 避免账号切换或退出过程中短暂暴露上一个账号的头像与资料。
 */
export function matchMemberForUsername(
  member: Member | undefined,
  activeUsername?: string,
): Member | undefined {
  if (!member) {
    return undefined;
  }
  if (
    activeUsername &&
    member.username &&
    member.username.toLowerCase() !== activeUsername.toLowerCase()
  ) {
    return undefined;
  }
  return member;
}

/**
 * 首页顶部仅用于展示头像时，若本地已缓存可用头像则跳过冷启动全量资料请求；
 * 当本地无可用头像缓存时按需拉取补全。
 */
export function shouldFetchCurrentMemberForHome(localAvatar?: string): boolean {
  return !localAvatar?.trim();
}

/**
 * 若当前会话头像带有换头像后的时间戳版本号（`?v=...`），而后续页面观测到同路径无版本号头像（`/avatar/{uid}.png`），
 * 保留带版本号的 URL，防止旧缓存头像回退覆盖新头像。
 */
const LOCAL_AVATAR_PROTECTION_MS = 24 * 60 * 60 * 1000;

/**
 * 将历史遗留的沙盒绝对路径 `file:///.../avatar-{uid}-{stamp}.png` 自愈还原为标准线上带版本号地址
 * `https://www.nodeseek.com/avatar/{uid}.png?v={stamp}`，由原生层基于当前容器路径动态映射本地覆盖文件，
 * 彻底避免重装/更新 App 后 iOS 数据容器 UUID 变更导致 `file://` 路径失效。
 */
export function sanitizePersistedSessionAvatarUrl(rawAvatar?: string): string | undefined {
  if (!rawAvatar) return rawAvatar;
  if (rawAvatar.startsWith('file:')) {
    const m = rawAvatar.match(/avatar-(\d+)-(\d+)\.png$/i);
    if (m) {
      return `https://www.nodeseek.com/avatar/${m[1]}.png?v=${m[2]}`;
    }
  }
  return rawAvatar;
}

export function preserveVersionedAvatarUrl(
  prevAvatar?: string,
  observedAvatar?: string,
  nowMs = Date.now(),
): string | undefined {
  const normalizedPrev = sanitizePersistedSessionAvatarUrl(prevAvatar);
  if (!observedAvatar) return normalizedPrev;
  if (!normalizedPrev) return observedAvatar;

  const vMatch = normalizedPrev.match(/[?&]v=(\d+)/);
  if (!vMatch) return observedAvatar;
  const stamp = Number(vMatch[1]);
  if (
    Number.isFinite(stamp) &&
    stamp > 1_000_000_000_000 &&
    nowMs - stamp >= LOCAL_AVATAR_PROTECTION_MS
  ) {
    return observedAvatar;
  }

  const prevBase = normalizedPrev.split('?')[0];
  const observedBase = observedAvatar.split('?')[0];
  return prevBase === observedBase ? normalizedPrev : observedAvatar;
}
