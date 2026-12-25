import {
  clearNativeCookies,
  clearWebGetMicroCache,
  getCsrfToken,
  getWebSession,
  hasWebSession,
  isAbortError,
  requestNodeSeekJson,
  requestNodeSeekRss,
  requestWeb,
  setCsrfToken,
  NodeSeekApiError,
} from '@/api/client';
import {
  buildNodeSeekListPath,
  DEFAULT_API_HOST,
  getNodeSeekCategory,
  getNodeSeekNodesList,
} from '@/api/config';
import {
  buildLocalFallbackHotList,
  fetchRemoteHotList,
  type HotListKind,
  type HotListSnapshot,
} from '@/api/hotList';
import {
  cleanNodeSeekMarkdown,
  parseBalanceFromHtml,
  parseIsoOrDateToUnixSeconds,
  parseNodeSeekMemberFromSpaceHtml,
  parseNodeSeekPostListHtml,
  parseNodeSeekPostPageHtml,
  parseNodeSeekRssXml,
  parseWebUserFromHtml,
  stripHtml,
  type BalanceInfo,
  type DailyCheckinResult,
  type DailyCheckinStatus,
  type ParsedNodeSeekPostPage,
} from '@/api/parsers';
import { parseMemberProfileDetail } from '@/utils/accountParsers';
import { getCachedMemberMeta, recordCachedMemberMeta } from '@/store/memberMetaCache';
import type {
  EditReplyParams,
  EditTopicParams,
  Member,
  MemberRepliesResult,
  MemberReplyItem,
  NodeSummary,
  NotificationItem,
  NotificationTabCategory,
  NotificationUnreadCounts,
  PaginatedResult,
  PrivateMessage,
  PrivateMessageThread,
  Reply,
  TopicDetail,
  TopicSummary,
} from '@/api/types';
import { recordClientBadgeUser } from '@/store/clientBadgeStore';
import { getDevicePrefs } from '@/store/devicePrefs';
import { getPrefItem, STORAGE_KEYS } from '@/store/storage';
import { appendClientBadgeStamp, stripClientBadgeStamp } from '@/utils/clientBadgeStamp';
import {
  editNodeSeekContentViaWebView,
  fetchNodeSeekJsonViaWebView,
  isNodeSeekWebActionHostMounted,
  submitCommentViaWebView,
  submitNewDiscussionViaWebView,
} from '@/services/nodeseekWebActionBridge';
import { normalizeAvatarUrl } from '@/utils/format';

export interface SigninInfo {
  isRateLimited: boolean;
  formUnavailable: boolean;
  captchaDataUri?: string;
  once?: string;
  next: string;
  usernameField?: string;
  passwordField?: string;
  codeField?: string;
  problem?: string;
  signinHost?: string;
}

export interface SigninParams {
  username: string;
  password: string;
  code: string;
  once: string;
  next?: string;
  usernameField: string;
  passwordField: string;
  codeField: string;
  signinHost?: string;
}

export interface WebSessionIdentity {
  uid?: number;
  username: string;
  avatar?: string;
  once?: string;
  csrfToken?: string;
  rank?: number;
  coin?: number;
  stardust?: number;
}

export type SigninResult =
  | { requires2fa: true; once: string; signinHost?: string }
  | { requires2fa: false; session: WebSessionIdentity };

export interface TwoStepSigninParams {
  code: string;
  once: string;
  signinHost?: string;
}

export type TwoStepSigninResult =
  { ok: true; session: WebSessionIdentity } | { ok: false; message: string; nextOnce?: string };

export interface TopicActionState {
  once?: string;
  mainCommentId?: number;
  isCollected: boolean;
  isThanked: boolean;
  isUpvoted?: boolean;
  isChickenLegged?: boolean;
  thankedReplyIds: number[];
  upvotedReplyIds?: number[];
  chickenLeggedReplyIds?: number[];
  replyThanksMap: Record<number, number>;
}

export interface MemberActionState {
  memberId?: number;
  once?: string;
  isFollowing: boolean;
}

export interface CreateTopicParams {
  title: string;
  content: string;
  nodeName: string;
  syntax?: 'default' | 'markdown';
}

export type SearchSortMode = 'sumup' | 'created';

/** 内存缓存：username(小写) -> NodeSeek UID */
const uidByUsernameCache = new Map<string, number>();

export function rememberMemberUid(username?: string | null, uid?: number | null) {
  if (!username || !uid || uid <= 0) return;
  uidByUsernameCache.set(username.trim().toLowerCase(), uid);
}

function rememberMembersFromTopics(topics: TopicSummary[]) {
  for (const t of topics) {
    if (t.member?.username && t.member?.id) {
      rememberMemberUid(t.member.username, t.member.id);
    }
  }
}

function rememberMembersFromReplies(replies: Reply[]) {
  for (const r of replies) {
    if (r.member?.username && r.member?.id) {
      rememberMemberUid(r.member.username, r.member.id);
    }
  }
}

/** 帖子页短时合并缓存：避免详情/评论第1页/操作状态并发触发 3 次相同 HTML 请求 */
interface CachedPostPageEntry {
  expiresAt: number;
  promise: Promise<ParsedNodeSeekPostPage>;
}

const POST_PAGE_CACHE_TTL_MS = 45_000;
const POST_PAGE_REQUEST_TIMEOUT_MS = 18_000;
const postPageCache = new Map<string, CachedPostPageEntry>();
const postPageNoCacheUntil = new Map<number, number>();

export function invalidatePostPageCache(topicId?: number) {
  clearWebGetMicroCache();
  if (topicId === undefined) {
    postPageCache.clear();
    postPageNoCacheUntil.clear();
    cachedRssEntry = null;
    return;
  }
  postPageNoCacheUntil.set(topicId, Date.now() + 10_000);
  const prefix = `${topicId}:`;
  for (const key of postPageCache.keys()) {
    if (key.startsWith(prefix)) {
      postPageCache.delete(key);
    }
  }
}

function createWebAbortError(): Error {
  const err = new Error('The operation was aborted.');
  err.name = 'AbortError';
  return err;
}

/**
 * 共享缓存请求不绑定单个调用方的 AbortSignal，防止其中一个并发调用方取消时拖死其他共享调用方；
 * 每个调用方在返回层独立监听自身的 signal。
 */
function withCallerAbort<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise;
  if (signal.aborted) {
    return Promise.reject(createWebAbortError());
  }
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => {
      reject(createWebAbortError());
    };
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (res) => {
        signal.removeEventListener('abort', onAbort);
        resolve(res);
      },
      (err) => {
        signal.removeEventListener('abort', onAbort);
        reject(err);
      },
    );
  });
}

/** RSS 短时缓存（避免游客模式下多个 Tab 同时拉取 RSS） */
let cachedRssEntry: { expiresAt: number; promise: Promise<TopicSummary[]> } | null = null;

async function fetchRssTopicsCached(signal?: AbortSignal): Promise<TopicSummary[]> {
  if (signal?.aborted) {
    throw createWebAbortError();
  }
  const now = Date.now();
  if (cachedRssEntry && cachedRssEntry.expiresAt > now) {
    return withCallerAbort(cachedRssEntry.promise, signal);
  }
  const promise = requestNodeSeekRss()
    .then((xml) => parseNodeSeekRssXml(xml))
    .catch((err) => {
      cachedRssEntry = null;
      throw err;
    });
  cachedRssEntry = {
    expiresAt: now + 60_000,
    promise,
  };
  return withCallerAbort(promise, signal);
}

async function fetchParsedPostPage(
  topicId: number,
  page = 1,
  signal?: AbortSignal,
): Promise<ParsedNodeSeekPostPage> {
  if (signal?.aborted) {
    throw createWebAbortError();
  }
  const normalizedPage = Math.max(1, Math.floor(page));
  const cacheKey = `${topicId}:${normalizedPage}`;
  const now = Date.now();
  const hit = postPageCache.get(cacheKey);
  if (hit && hit.expiresAt > now) {
    return withCallerAbort(hit.promise, signal);
  }

  const noCache = (postPageNoCacheUntil.get(topicId) ?? 0) > now;
  const promise = (async (): Promise<ParsedNodeSeekPostPage> => {
    try {
      let html: string;
      try {
        html = await requestWeb(`/post-${topicId}-${normalizedPage}`, {
          refererPath: '/',
          noCache,
          timeoutMs: POST_PAGE_REQUEST_TIMEOUT_MS,
        });
      } catch (firstErr) {
        // 打开帖子/翻页偶遇瞬时突发限流（HTTP 429）或移动网络瞬时抖动超时（NETWORK_ERROR）时自动退避重试一次，避免 4G/5G 下直接掉进失败提示
        const retryDelayMs =
          !isAbortError(firstErr) && firstErr instanceof NodeSeekApiError
            ? firstErr.code === 'RATE_LIMITED'
              ? 1800
              : firstErr.code === 'NETWORK_ERROR'
                ? 900
                : 0
            : !isAbortError(firstErr) && firstErr instanceof TypeError
              ? 900
              : 0;
        if (retryDelayMs > 0) {
          await new Promise<void>((resolve) => {
            setTimeout(resolve, retryDelayMs);
          });
          html = await requestWeb(`/post-${topicId}-${normalizedPage}`, {
            refererPath: '/',
            noCache: true,
            timeoutMs: POST_PAGE_REQUEST_TIMEOUT_MS,
          });
        } else {
          throw firstErr;
        }
      }
      let parsed = parseNodeSeekPostPageHtml(html, topicId, normalizedPage);
      // 若目标页超出实际总页数（例如末尾若干楼被删除后旧通知仍指向原页码）且该页为空，自动回退到实际最后一页
      if (
        normalizedPage > 1 &&
        parsed.repliesPage.items.length === 0 &&
        parsed.detail.totalPages &&
        parsed.detail.totalPages >= 1 &&
        normalizedPage > parsed.detail.totalPages
      ) {
        const clampedPage = parsed.detail.totalPages;
        const fallbackHtml = await requestWeb(`/post-${topicId}-${clampedPage}`, {
          refererPath: '/',
          noCache,
          timeoutMs: POST_PAGE_REQUEST_TIMEOUT_MS,
        });
        parsed = parseNodeSeekPostPageHtml(fallbackHtml, topicId, clampedPage);
      }
      if (parsed.detail.member?.username && parsed.detail.member?.id) {
        rememberMemberUid(parsed.detail.member.username, parsed.detail.member.id);
      }
      rememberMembersFromReplies(parsed.repliesPage.items);
      return parsed;
    } catch (err) {
      postPageCache.delete(cacheKey);
      if (isAbortError(err)) {
        throw err;
      }
      // 游客未过盾时尝试从官方 RSS 缓存中提取摘要兜底
      if (
        normalizedPage === 1 &&
        !hasWebSession() &&
        err instanceof NodeSeekApiError &&
        (err.code === 'CHALLENGE_REQUIRED' || err.status === 403)
      ) {
        try {
          const rssItems = await fetchRssTopicsCached();
          const matched = rssItems.find((item) => item.id === topicId);
          if (matched) {
            return {
              detail: {
                ...matched,
                totalPages: 1,
              },
              repliesPage: {
                items: [],
                page: 1,
                hasMore: false,
                source: 'rss',
              },
              actionState: {
                isCollected: false,
                isThanked: false,
                thankedReplyIds: [],
                replyThanksMap: {},
              },
            };
          }
        } catch {
          // ignore RSS fallback failure and rethrow original error
        }
      }
      throw err;
    }
  })();

  postPageCache.set(cacheKey, {
    expiresAt: now + POST_PAGE_CACHE_TTL_MS,
    promise,
  });

  return withCallerAbort(promise, signal);
}

export async function ensureCsrfToken(refererPath = '/'): Promise<string | undefined> {
  const existing = getCsrfToken();
  if (existing) return existing;
  try {
    const html = await requestWeb(refererPath, { refererPath: '/' });
    const user = parseWebUserFromHtml(html);
    if (user?.once) {
      setCsrfToken(user.once);
      return user.once;
    }
  } catch {
    // ignore warmup failure; requestNodeSeekJson will proceed with session cookies
  }
  return getCsrfToken() ?? undefined;
}

async function resolveMemberUid(usernameOrUid: string): Promise<number | null> {
  const trimmed = usernameOrUid.trim();
  if (!trimmed) return null;
  if (/^\d+$/.test(trimmed)) {
    return Number(trimmed);
  }

  const session = getWebSession();
  if (
    session?.uid &&
    session.username &&
    session.username.toLowerCase() === trimmed.toLowerCase()
  ) {
    rememberMemberUid(session.username, session.uid);
    return session.uid;
  }

  const cached = uidByUsernameCache.get(trimmed.toLowerCase());
  if (cached) {
    return cached;
  }

  // Try searching posts by username to extract /space/{uid}
  try {
    const html = await requestWeb(`/search?q=${encodeURIComponent(trimmed)}`, {
      refererPath: '/',
    });
    const parsed = parseNodeSeekPostListHtml(html, 1);
    rememberMembersFromTopics(parsed.items);
    const hit = uidByUsernameCache.get(trimmed.toLowerCase());
    if (hit) return hit;
  } catch {
    // ignore search fallback error
  }

  return null;
}

/**
 * 「今日热议」排除抽奖 / 送福利帖：这类帖子靠「回复参与」刷高回复数，会霸占热议榜。
 * 匹配：抽奖、开奖、抽 N 个/位/名、评论抽、回复抽、送鸡腿、福利抽、lucky draw / giveaway 等。
 */
const LOTTERY_TITLE_REGEX =
  /抽奖|开奖|中奖|抽\s*[0-9一二两三四五六七八九十百千]+\s*[个位名份枚台只人楼]|[评回]论?\s*抽|回复\s*抽|楼层?\s*抽|抽\s*(?:鸡腿|红包|码|key|会员|兑换|激活)|送\s*[0-9一二两三四五六七八九十百千]*\s*(?:个|份)?\s*(?:鸡腿|红包)|鸡腿\s*抽|福利\s*抽|抽\s*福利|lucky\s*draw|giveaway/i;

export function isLotteryTopicTitle(title?: string | null): boolean {
  if (!title) return false;
  return LOTTERY_TITLE_REGEX.test(title);
}

interface NodeSeekUnreadCountJson {
  success?: boolean;
  unreadCount?: {
    message?: number;
    messages?: number;
    atMe?: number;
    reply?: number;
    all?: number;
  };
}

interface NodeSeekNotificationListItem {
  id: number;
  viewed: number;
  comment_id?: number;
  floor_id?: number;
  created_at?: string;
  commenter_id?: number;
  title?: string;
  post_id?: number;
  first_comment_id?: number;
  commenter_name?: string;
}

interface NodeSeekPrivateMessageRow {
  id: number;
  sender_id: number;
  receiver_id: number;
  sender_name?: string;
  receiver_name?: string;
  content?: string;
  created_at?: string;
  viewed?: number | boolean | string;
}

interface NodeSeekMessageListItem {
  receiver_id: number;
  sender_id: number;
  max_id: number;
  content: string;
  created_at?: string;
  viewed: number;
  sender_name: string;
  receiver_name: string;
}

export const web = {
  auth: {
    async sessionStatus(): Promise<WebSessionIdentity> {
      const html = await requestWeb('/', { refererPath: '/' });
      const user = parseWebUserFromHtml(html);
      if (!user?.username) {
        return { username: '' };
      }
      if (user.uid) {
        rememberMemberUid(user.username, user.uid);
      }
      return {
        uid: user.uid,
        username: user.username,
        avatar: user.avatar,
        once: user.once,
        csrfToken: user.once,
        rank: user.rank,
        coin: user.coin,
        stardust: user.stardust,
      };
    },

    async signinInfo(): Promise<SigninInfo> {
      return {
        isRateLimited: false,
        formUnavailable: true,
        next: '/',
      };
    },

    async signin(_params: SigninParams): Promise<SigninResult> {
      throw new NodeSeekApiError('NodeSeek 请使用网页登录完成人机验证与账号登录', 400, 'API_ERROR');
    },

    async twoStepSignin(_params: TwoStepSigninParams): Promise<TwoStepSigninResult> {
      return {
        ok: false,
        message: 'NodeSeek 请在网页登录窗口中完成两步验证',
      };
    },

    async signout(_onceFallback?: string): Promise<void> {
      invalidatePostPageCache();
      await clearNativeCookies();
    },
  },

  topics: {
    async list(
      categoryName: string | null,
      page = 1,
      sortBy: 'replyTime' | 'postTime' = 'replyTime',
      signal?: AbortSignal,
    ): Promise<PaginatedResult<TopicSummary>> {
      const catMeta = categoryName ? getNodeSeekCategory(categoryName) : undefined;
      const fallbackNode = catMeta ? { name: catMeta.name, title: catMeta.title } : undefined;
      const path = buildNodeSeekListPath(categoryName, page, sortBy);

      try {
        const html = await requestWeb(path, { refererPath: '/', signal });
        const result = parseNodeSeekPostListHtml(html, page, fallbackNode);
        rememberMembersFromTopics(result.items);
        if (result.items.length > 0 || page > 1) {
          return result;
        }
      } catch (err) {
        if (isAbortError(err) || page > 1) {
          throw err;
        }
        // Page 1 fallback to official open RSS feed when main site hits Cloudflare challenge
        const canFallbackToRss =
          err instanceof NodeSeekApiError &&
          (err.code === 'CHALLENGE_REQUIRED' || err.code === 'NETWORK_ERROR' || err.status === 403);
        if (!canFallbackToRss) {
          throw err;
        }
      }

      const rssItems = await fetchRssTopicsCached(signal);
      const normalizedCat = categoryName?.trim().toLowerCase();
      const isSpecificCategory = Boolean(normalizedCat && normalizedCat !== 'all');
      const filtered = isSpecificCategory
        ? rssItems.filter(
            (t) =>
              t.node?.name?.toLowerCase() === (catMeta?.name ?? normalizedCat!).toLowerCase() ||
              (Boolean(catMeta?.title) && t.node?.title === catMeta?.title),
          )
        : rssItems;

      return {
        items: filtered,
        page: 1,
        hasMore: false,
        source: 'rss',
      };
    },

    recent(page = 1, signal?: AbortSignal): Promise<PaginatedResult<TopicSummary>> {
      return web.topics.list(null, page, 'replyTime', signal);
    },

    hot(page = 1, signal?: AbortSignal): Promise<PaginatedResult<TopicSummary>> {
      return web.topics.list(null, page, 'postTime', signal);
    },

    /**
     * 本地近 48 小时活跃热度回退算法：当远程社区热榜 CDN 不可达时自动无缝兜底。
     */
    async localTrendingSnapshot(
      kind: HotListKind = 'daily',
      signal?: AbortSignal,
    ): Promise<HotListSnapshot> {
      const pages = await Promise.allSettled(
        [1, 2].map((p) => web.topics.list(null, p, 'replyTime', signal)),
      );
      const pool: TopicSummary[] = [];
      for (const res of pages) {
        if (res.status !== 'fulfilled') continue;
        pool.push(...res.value.items);
      }
      if (pool.length === 0) {
        const firstError = pages.find((r) => r.status === 'rejected');
        if (firstError && firstError.status === 'rejected') throw firstError.reason;
      }
      return buildLocalFallbackHotList(pool, kind);
    },

    /**
     * 社区三档真实热榜（实时榜 2h / 日榜 24h / 周榜 7d）+ 本地活跃打分双保险自动兜底。
     * 远程接口走纯匿名 CDN JSON（无 Cookie、不占主站 429 配额），并自动过滤抽奖水帖。
     */
    async hotList(
      kind: HotListKind = 'daily',
      options?: { userInitiated?: boolean; signal?: AbortSignal },
    ): Promise<HotListSnapshot> {
      try {
        return await fetchRemoteHotList(kind, {
          userInitiated: options?.userInitiated,
          excludeLottery: true,
          signal: options?.signal,
        });
      } catch (err) {
        if (options?.signal?.aborted || isAbortError(err)) {
          throw err;
        }
        return web.topics.localTrendingSnapshot(kind, options?.signal);
      }
    },

    /**
     * 「今日热议」：优先使用 24 小时社区真实日榜，不可达时自动回退本地近 48h 热度算法。
     */
    async trending(limit = 10): Promise<TopicSummary[]> {
      const snapshot = await web.topics.hotList('daily');
      return snapshot.items.slice(0, limit);
    },

    byNode(
      nodeName: string,
      page = 1,
      signal?: AbortSignal,
      sortBy: 'replyTime' | 'postTime' = 'replyTime',
    ): Promise<PaginatedResult<TopicSummary>> {
      return web.topics.list(nodeName, page, sortBy, signal);
    },

    async detail(topicId: number, signal?: AbortSignal): Promise<TopicDetail> {
      const parsed = await fetchParsedPostPage(topicId, 1, signal);
      return parsed.detail;
    },

    async replies(
      topicId: number,
      page = 1,
      signal?: AbortSignal,
    ): Promise<PaginatedResult<Reply>> {
      const normalizedPage = Math.max(1, Math.floor(page));
      try {
        const parsed = await fetchParsedPostPage(topicId, normalizedPage, signal);
        // 若请求第 N 页（N > 1）但服务端回退返回了更早的页（如刚好卡在 10 楼边界尚无第 2 页），直接视为已到底
        if (normalizedPage > 1 && parsed.repliesPage.page < normalizedPage) {
          return {
            items: [],
            page: normalizedPage,
            hasMore: false,
            source: 'web',
          };
        }
        return parsed.repliesPage;
      } catch (err) {
        if (normalizedPage > 1 && err instanceof NodeSeekApiError && err.status === 404) {
          return {
            items: [],
            page: normalizedPage,
            hasMore: false,
            source: 'web',
          };
        }
        throw err;
      }
    },

    async reply(topicId: number, content: string): Promise<Reply> {
      const refererPath = `/post-${topicId}-1`;
      const stampEnabled = getDevicePrefs().clientBadgeStamp;
      const cleanInput = stripClientBadgeStamp(content);
      const payloadContent = appendClientBadgeStamp(cleanInput, stampEnabled);
      const startedAtSec = Math.floor(Date.now() / 1000) - 10;
      let newCommentId: number | undefined;
      let newFloor: number | undefined;

      if (isNodeSeekWebActionHostMounted()) {
        try {
          const submitted = await submitCommentViaWebView({
            topicId: Number(topicId),
            content: payloadContent,
          });
          newCommentId = submitted.commentId;
          newFloor = submitted.floor;
        } catch (err) {
          const isDefinitePreSubmitError =
            err instanceof NodeSeekApiError &&
            (err.code === 'CHALLENGE_REQUIRED' ||
              err.code === 'UNAUTHORIZED' ||
              err.status === 401 ||
              err.status === 403 ||
              /未找到回复|未能写入|关闭回复|安全验证|重新登录/.test(err.message));
          if (isDefinitePreSubmitError) {
            throw err;
          }
          // 兜底核验：若网页端已将评论成功落库但页面提前卸载导致 WebView 未能及时回传回执，
          // 拉取最新末页核对本人刚发的内容；若确实已发出则直接按成功返回真实楼层，避免误报错。
          invalidatePostPageCache(topicId);
          const session = getWebSession();
          const normalizedTarget = cleanInput.trim().replace(/\s+/g, '');
          const landed = await (async (): Promise<Reply | null> => {
            try {
              const first = await fetchParsedPostPage(topicId, 1);
              const totalPages = Math.max(1, first.detail.totalPages ?? 1);
              const tail = totalPages > 1 ? await fetchParsedPostPage(topicId, totalPages) : first;
              const items = tail.repliesPage.items;
              for (let i = items.length - 1; i >= 0; i -= 1) {
                const candidate = items[i];
                const isSelfCandidate =
                  Boolean(candidate.isMe) ||
                  Boolean(session?.uid && candidate.member.id === session.uid) ||
                  Boolean(
                    session?.username &&
                    candidate.member.username.toLowerCase() === session.username.toLowerCase(),
                  );
                if (!isSelfCandidate) continue;
                if (candidate.created && candidate.created < startedAtSec - 45) continue;
                const candidateNorm = (candidate.rawMarkdown || candidate.content || '')
                  .trim()
                  .replace(/\s+/g, '');
                if (
                  normalizedTarget.length > 0 &&
                  (candidateNorm === normalizedTarget || candidateNorm.includes(normalizedTarget))
                ) {
                  return candidate;
                }
              }
              return null;
            } catch {
              return null;
            }
          })();

          if (!landed) {
            throw err;
          }
          if (stampEnabled && session?.username) {
            recordClientBadgeUser(session.username);
          }
          invalidatePostPageCache(topicId);
          return landed;
        }
      } else {
        const csrf = await ensureCsrfToken(refererPath);
        const res = await requestNodeSeekJson<{
          success?: boolean;
          message?: string;
          msg?: string;
          error?: string;
          commentId?: number;
          floor?: number;
          floor_id?: number;
        }>('/api/content/new-comment', {
          method: 'POST',
          refererPath,
          csrfTokenOverride: csrf,
          body: {
            content: payloadContent,
            postId: Number(topicId),
            mode: 'new-comment',
          },
        });

        if (res && res.success === false) {
          throw new NodeSeekApiError(
            res.message || res.msg || res.error || '发表回复失败',
            400,
            'API_ERROR',
          );
        }
        newCommentId = res?.commentId ? Number(res.commentId) : undefined;
        const rawFloor = res?.floor ?? res?.floor_id;
        if (typeof rawFloor === 'number' && Number.isFinite(rawFloor) && rawFloor > 0) {
          newFloor = Math.floor(rawFloor);
        }
      }

      invalidatePostPageCache(topicId);
      const session = getWebSession();
      if (stampEnabled && session?.username) {
        recordClientBadgeUser(session.username);
      }
      const nowSec = Math.floor(Date.now() / 1000);

      return {
        id: Number(newCommentId || Date.now()),
        floor: newFloor,
        content: cleanNodeSeekMarkdown(cleanInput),
        rawMarkdown: cleanInput,
        viaNodeDock: stampEnabled || undefined,
        isMe: true,
        created: nowSec,
        thanks: 0,
        thanked: false,
        member: {
          id: session?.uid,
          username: session?.username || '我',
          avatar: session?.avatar,
        },
      };
    },

    async editReply(params: EditReplyParams): Promise<void> {
      if (!isNodeSeekWebActionHostMounted()) {
        throw new NodeSeekApiError('页面环境尚未就绪，请稍后重试', 503, 'API_ERROR');
      }
      const stampEnabled = getDevicePrefs().clientBadgeStamp;
      const payloadContent = appendClientBadgeStamp(params.content, stampEnabled);
      await editNodeSeekContentViaWebView({
        topicId: params.topicId,
        commentId: params.commentId,
        floor: params.floor,
        page: params.page,
        content: payloadContent,
      });
      if (stampEnabled) {
        recordClientBadgeUser(getWebSession()?.username);
      }
      invalidatePostPageCache(params.topicId);
    },

    async editTopic(params: EditTopicParams): Promise<void> {
      if (!isNodeSeekWebActionHostMounted()) {
        throw new NodeSeekApiError('页面环境尚未就绪，请稍后重试', 503, 'API_ERROR');
      }
      const stampEnabled = getDevicePrefs().clientBadgeStamp;
      const payloadContent = appendClientBadgeStamp(params.content, stampEnabled);
      await editNodeSeekContentViaWebView({
        topicId: params.topicId,
        commentId: params.mainCommentId,
        floor: 0,
        page: 1,
        title: params.title,
        content: payloadContent,
      });
      if (stampEnabled) {
        recordClientBadgeUser(getWebSession()?.username);
      }
      invalidatePostPageCache(params.topicId);
    },

    async create(params: CreateTopicParams): Promise<{ topicId?: number }> {
      const category = getNodeSeekCategory(params.nodeName)?.name ?? (params.nodeName || 'daily');
      const stampEnabled = getDevicePrefs().clientBadgeStamp;
      const payloadContent = appendClientBadgeStamp(params.content, stampEnabled);
      if (stampEnabled) {
        recordClientBadgeUser(getWebSession()?.username);
      }

      if (isNodeSeekWebActionHostMounted()) {
        return submitNewDiscussionViaWebView({
          title: params.title.trim(),
          content: payloadContent,
          category,
        });
      }

      const csrf = await ensureCsrfToken('/new-discussion');
      const res = await requestNodeSeekJson<{
        success?: boolean;
        message?: string;
        msg?: string;
        error?: string;
        postId?: number | string;
        post_id?: number | string;
        id?: number | string;
        url?: string;
        data?: {
          postId?: number | string;
          post_id?: number | string;
          id?: number | string;
          url?: string;
        };
      }>('/api/content/new-discussion', {
        method: 'POST',
        refererPath: '/new-discussion',
        csrfTokenOverride: csrf,
        body: {
          title: params.title.trim(),
          content: payloadContent,
          category,
          rank: 0,
          mode: 'new-discussion',
        },
      });

      if (res && res.success === false) {
        throw new NodeSeekApiError(
          res.message || res.msg || res.error || '发布主题失败',
          400,
          'API_ERROR',
        );
      }

      const rawId =
        res?.postId ??
        res?.post_id ??
        res?.id ??
        res?.data?.postId ??
        res?.data?.post_id ??
        res?.data?.id;
      if (rawId && Number(rawId) > 0) {
        return { topicId: Number(rawId) };
      }

      const urlStr = res?.url ?? res?.data?.url ?? '';
      const urlMatch = urlStr.match(/post[-/](\d+)/i);
      if (urlMatch) {
        return { topicId: Number(urlMatch[1]) };
      }

      return {};
    },

    async actionState(topicId: number): Promise<TopicActionState> {
      const parsed = await fetchParsedPostPage(topicId, 1);
      return {
        once: getCsrfToken() ?? undefined,
        mainCommentId: parsed.actionState.mainCommentId,
        isCollected: parsed.actionState.isCollected,
        isThanked: parsed.actionState.isThanked,
        isUpvoted: parsed.actionState.isUpvoted,
        isChickenLegged: parsed.actionState.isChickenLegged,
        thankedReplyIds: parsed.actionState.thankedReplyIds,
        upvotedReplyIds: parsed.actionState.upvotedReplyIds,
        chickenLeggedReplyIds: parsed.actionState.chickenLeggedReplyIds,
        replyThanksMap: parsed.actionState.replyThanksMap,
      };
    },

    async toggleFavorite(
      topicId: number,
      currentlyCollected: boolean,
      onceOverride?: string,
    ): Promise<boolean> {
      const refererPath = `/post-${topicId}-1`;
      const action = currentlyCollected ? 'remove' : 'add';
      const bodyPayload = {
        postId: Number(topicId),
        action,
      };

      const res = isNodeSeekWebActionHostMounted()
        ? await fetchNodeSeekJsonViaWebView<{
            success?: boolean;
            message?: string;
            msg?: string;
          }>({
            pagePath: refererPath,
            apiPath: '/api/statistics/collection',
            method: 'POST',
            body: bodyPayload,
            reuseAnyNodeSeekPage: true,
          })
        : await (async () => {
            const csrf = onceOverride ?? (await ensureCsrfToken(refererPath));
            return requestNodeSeekJson<{
              success?: boolean;
              message?: string;
              msg?: string;
            }>('/api/statistics/collection', {
              method: 'POST',
              refererPath,
              csrfTokenOverride: csrf,
              body: bodyPayload,
            });
          })();

      if (res && res.success === false) {
        throw new NodeSeekApiError(res.message || res.msg || '收藏操作失败', 400, 'API_ERROR');
      }

      invalidatePostPageCache(topicId);
      return !currentlyCollected;
    },

    async thank(
      topicId: number,
      onceOverride?: string,
      reaction: 'upvote' | 'chickenLeg' = 'chickenLeg',
    ): Promise<void> {
      const refererPath = `/post-${topicId}-1`;
      const parsed = await fetchParsedPostPage(topicId, 1);
      const commentId = parsed.actionState.mainCommentId ?? parsed.detail.mainCommentId;
      if (!commentId) {
        throw new NodeSeekApiError('未能定位主题主楼 ID，请刷新后重试', 404, 'API_ERROR');
      }

      const endpoint = reaction === 'upvote' ? '/api/statistics/upvote' : '/api/statistics/like';
      const bodyPayload = {
        commentId,
        action: 'add',
      };

      const res = isNodeSeekWebActionHostMounted()
        ? await fetchNodeSeekJsonViaWebView<{
            success?: boolean;
            message?: string;
            msg?: string;
          }>({
            pagePath: refererPath,
            apiPath: endpoint,
            method: 'POST',
            body: bodyPayload,
            reuseAnyNodeSeekPage: true,
          })
        : await (async () => {
            const csrf = onceOverride ?? (await ensureCsrfToken(refererPath));
            return requestNodeSeekJson<{
              success?: boolean;
              message?: string;
              msg?: string;
            }>(endpoint, {
              method: 'POST',
              refererPath,
              csrfTokenOverride: csrf,
              body: bodyPayload,
            });
          })();

      if (res && res.success === false) {
        throw new NodeSeekApiError(
          res.message || res.msg || (reaction === 'upvote' ? '点赞失败' : '投喂鸡腿失败'),
          400,
          'API_ERROR',
        );
      }

      invalidatePostPageCache(topicId);
    },

    async thankReply(
      topicId: number,
      replyId: number,
      onceOverride?: string,
      reaction: 'upvote' | 'chickenLeg' = 'chickenLeg',
    ): Promise<void> {
      const refererPath = `/post-${topicId}-1`;
      const endpoint = reaction === 'upvote' ? '/api/statistics/upvote' : '/api/statistics/like';
      const bodyPayload = {
        commentId: Number(replyId),
        action: 'add',
      };

      const res = isNodeSeekWebActionHostMounted()
        ? await fetchNodeSeekJsonViaWebView<{
            success?: boolean;
            message?: string;
            msg?: string;
          }>({
            pagePath: refererPath,
            apiPath: endpoint,
            method: 'POST',
            body: bodyPayload,
            reuseAnyNodeSeekPage: true,
          })
        : await (async () => {
            const csrf = onceOverride ?? (await ensureCsrfToken(refererPath));
            return requestNodeSeekJson<{
              success?: boolean;
              message?: string;
              msg?: string;
            }>(endpoint, {
              method: 'POST',
              refererPath,
              csrfTokenOverride: csrf,
              body: bodyPayload,
            });
          })();

      if (res && res.success === false) {
        throw new NodeSeekApiError(
          res.message || res.msg || (reaction === 'upvote' ? '点赞失败' : '投喂鸡腿失败'),
          400,
          'API_ERROR',
        );
      }

      invalidatePostPageCache(topicId);
    },

    async byUsername(username: string, page = 1): Promise<PaginatedResult<TopicSummary>> {
      const uid = await resolveMemberUid(username);
      if (!uid) {
        return { items: [], page, hasMore: false, source: 'web' };
      }

      const res = await requestNodeSeekJson<{
        success?: boolean;
        totalPages?: number;
        count?: number;
        discussions?: {
          post_id: number;
          title: string;
          rank?: number;
          category?: string;
          created_at?: string;
          comments?: number;
        }[];
      }>(`/api/content/list-discussions?uid=${uid}&page=${Math.max(1, page)}`, {
        refererPath: `/space/${uid}`,
      });

      const list = Array.isArray(res?.discussions) ? res.discussions : [];
      const items: TopicSummary[] = list.map((d) => {
        const cat = d.category ? getNodeSeekCategory(d.category) : undefined;
        return {
          id: Number(d.post_id),
          title: d.title,
          url: `${DEFAULT_API_HOST}/post-${d.post_id}-1`,
          // 这个接口目前只返回 post_id、title、rank，没有回复数和时间；
          // 没有回复数时标记为未知，界面不显示「0 回复」
          replies: typeof d.comments === 'number' ? d.comments : 0,
          repliesUnknown: typeof d.comments !== 'number',
          created: d.created_at ? parseIsoOrDateToUnixSeconds(d.created_at) : 0,
          requiredReadingLevel: d.rank ? Number(d.rank) : undefined,
          member: {
            id: uid,
            username,
            avatar: `${DEFAULT_API_HOST}/avatar/${uid}.png`,
          },
          node: cat ? { name: cat.name, title: cat.title } : undefined,
        };
      });

      // NodeSeek 个人主页每页按 15 条查库，若当页存在已删帖则过滤后可能不足 15 条；优先结合总帖数 nPost 判定
      const knownTotalPosts =
        typeof res?.count === 'number' && res.count >= 0
          ? res.count
          : getCachedMemberMeta(username)?.nPost;
      const hasMore =
        items.length > 0 &&
        (typeof res?.totalPages === 'number' && res.totalPages > 0
          ? page < res.totalPages
          : typeof knownTotalPosts === 'number'
            ? page * 15 < knownTotalPosts
            : items.length >= 15);

      return {
        items,
        page,
        hasMore,
        source: 'web',
      };
    },
  },

  members: {
    async get(usernameOrUid: string): Promise<Member> {
      const session = getWebSession();
      const isSelf =
        session &&
        (session.username.toLowerCase() === usernameOrUid.toLowerCase() ||
          (session.uid && String(session.uid) === usernameOrUid));

      const uid = await resolveMemberUid(usernameOrUid);

      const enrichMemberFromAccountInfo = async (
        base: Member,
        fallbackUid?: number,
      ): Promise<Member> => {
        const targetUid = base.id || fallbackUid || 0;
        let merged = base;
        if (targetUid > 0 && (merged.rank === undefined || merged.created === undefined)) {
          try {
            const rawInfo = await requestNodeSeekJson<unknown>(
              `/api/account/getInfo/${targetUid}?readme=0&signature=0`,
              { refererPath: `/space/${targetUid}` },
            );
            const detail = parseMemberProfileDetail(rawInfo);
            if (detail) {
              rememberMemberUid(detail.username, detail.uid);
              merged = {
                ...merged,
                id: detail.uid || targetUid,
                username: detail.username || merged.username,
                avatar:
                  merged.avatar ?? `${DEFAULT_API_HOST}/avatar/${detail.uid || targetUid}.png`,
                bio: detail.bio || merged.bio,
                created: detail.created ?? merged.created,
                rank: detail.rank ?? merged.rank,
                coin: detail.coin ?? merged.coin,
                stardust: detail.stardust ?? merged.stardust,
                nPost: detail.nPost ?? merged.nPost,
                nComment: detail.nComment ?? merged.nComment,
                follows: detail.follows ?? merged.follows,
                fans: detail.fans ?? merged.fans,
              };
            }
          } catch {
            // ignore account/getInfo enrichment errors
          }
        }
        recordCachedMemberMeta({
          username: merged.username,
          uid: merged.id || targetUid || undefined,
          rank: merged.rank,
          created: merged.created,
          coin: merged.coin,
          nPost: merged.nPost,
          nComment: merged.nComment,
          bio: merged.bio,
        });
        return merged;
      };

      if (isSelf) {
        try {
          const html = await requestWeb('/', { refererPath: '/' });
          const parsed = parseNodeSeekMemberFromSpaceHtml(html, session.username);
          if (parsed) {
            if (parsed.id) rememberMemberUid(parsed.username, parsed.id);
            return await enrichMemberFromAccountInfo(parsed, session.uid ?? uid ?? undefined);
          }
        } catch {
          // fall back to session info
        }
        return await enrichMemberFromAccountInfo(
          {
            id: session.uid ?? uid ?? 0,
            username: session.username,
            avatar:
              session.avatar ??
              (session.uid ? `${DEFAULT_API_HOST}/avatar/${session.uid}.png` : undefined),
            tagline:
              session.rank !== undefined
                ? `Lv.${session.rank}${session.coin !== undefined ? ` · 鸡腿 ${session.coin}` : ''}`
                : undefined,
            rank: session.rank,
            coin: session.coin,
            stardust: session.stardust,
          },
          session.uid ?? uid ?? undefined,
        );
      }

      if (uid) {
        try {
          const html = await requestWeb(`/space/${uid}`, { refererPath: '/' });
          const parsed = parseNodeSeekMemberFromSpaceHtml(html, usernameOrUid);
          if (parsed) {
            rememberMemberUid(parsed.username, parsed.id || uid);
            return await enrichMemberFromAccountInfo(
              {
                ...parsed,
                id: parsed.id || uid,
                avatar: parsed.avatar ?? `${DEFAULT_API_HOST}/avatar/${uid}.png`,
              },
              uid,
            );
          }
        } catch {
          // fall back to synthesized Member from known uid
        }

        return await enrichMemberFromAccountInfo(
          {
            id: uid,
            username: usernameOrUid,
            avatar: `${DEFAULT_API_HOST}/avatar/${uid}.png`,
            url: `${DEFAULT_API_HOST}/space/${uid}`,
          },
          uid,
        );
      }

      return {
        id: 0,
        username: usernameOrUid,
      };
    },

    async replies(username: string, page = 1): Promise<MemberRepliesResult> {
      const uid = await resolveMemberUid(username);
      if (!uid) {
        return { items: [], isPrivate: false, page, hasMore: false };
      }

      const res = await requestNodeSeekJson<{
        success?: boolean;
        totalPages?: number;
        count?: number;
        comments?: {
          post_id: number;
          title: string;
          rank?: number;
          floor_id: number;
          text: string;
          created_at?: string;
        }[];
      }>(`/api/content/list-comments?uid=${uid}&page=${Math.max(1, page)}`, {
        refererPath: `/space/${uid}`,
      });

      const list = Array.isArray(res?.comments) ? res.comments : [];
      const items: MemberReplyItem[] = list.map((c, idx) => ({
        id: `${c.post_id}_${c.floor_id}_${page}_${idx}`,
        topicId: Number(c.post_id),
        topicTitle: c.title,
        floor: Number(c.floor_id),
        content: c.text,
        timeText: `#${c.floor_id}`,
      }));

      const knownTotalComments =
        typeof res?.count === 'number' && res.count >= 0
          ? res.count
          : getCachedMemberMeta(username)?.nComment;
      const hasMore =
        items.length > 0 &&
        (typeof res?.totalPages === 'number' && res.totalPages > 0
          ? page < res.totalPages
          : typeof knownTotalComments === 'number'
            ? page * 15 < knownTotalComments
            : items.length >= 15);

      return {
        items,
        isPrivate: false,
        page,
        hasMore,
      };
    },

    async favoriteTopics(page = 1): Promise<PaginatedResult<TopicSummary>> {
      const session = getWebSession();
      const refererPath = session?.uid ? `/space/${session.uid}` : '/';
      const res = await requestNodeSeekJson<{
        success?: boolean;
        totalPages?: number;
        count?: number;
        collections?: {
          post_id: number;
          title: string;
          rank?: number;
        }[];
      }>(`/api/statistics/list-collection?page=${Math.max(1, page)}`, {
        refererPath,
      });

      const list = Array.isArray(res?.collections) ? res.collections : [];
      const items: TopicSummary[] = list.map((item) => ({
        id: Number(item.post_id),
        title: item.title,
        url: `${DEFAULT_API_HOST}/post-${item.post_id}-1`,
        replies: 0,
        created: 0,
        requiredReadingLevel: item.rank ? Number(item.rank) : undefined,
      }));

      const hasMore =
        typeof res?.totalPages === 'number' && res.totalPages > 0
          ? page < res.totalPages
          : items.length >= 15;

      return {
        items,
        page,
        hasMore,
        source: 'web',
      };
    },

    async favoriteNodes(): Promise<NodeSummary[]> {
      return getNodeSeekNodesList().slice(0, 8);
    },

    async actionState(_username: string): Promise<MemberActionState> {
      return { isFollowing: false };
    },

    async toggleFollow(
      _username: string,
      currentlyFollowing: boolean,
      _memberIdOverride?: number,
    ): Promise<boolean> {
      return currentlyFollowing;
    },

    async balance(): Promise<BalanceInfo | null> {
      let unreadNotifications: number | undefined;
      try {
        const unreadRes = await requestNodeSeekJson<NodeSeekUnreadCountJson>(
          '/api/notification/unread-count',
          { refererPath: '/notification' },
        );
        if (unreadRes?.success && unreadRes.unreadCount) {
          const u = unreadRes.unreadCount;
          const msg = u.message ?? u.messages ?? 0;
          const sum = msg + (u.atMe ?? 0) + (u.reply ?? 0);
          unreadNotifications = Math.max(u.all ?? 0, sum);
        }
      } catch {
        // ignore unread count error and fall back to HTML parse
      }

      const session = getWebSession();
      try {
        const html = await requestWeb('/', { refererPath: '/' });
        const parsed = parseBalanceFromHtml(html);
        if (parsed) {
          return {
            ...parsed,
            unreadNotifications: unreadNotifications ?? parsed.unreadNotifications,
          };
        }
      } catch {
        // fall back to cached session metrics
      }

      if (session?.username) {
        const rank = session.rank ?? 0;
        const coin = session.coin ?? 0;
        const stardust = session.stardust ?? 0;
        return {
          gold: stardust,
          silver: rank,
          bronze: coin,
          rank,
          coin,
          stardust,
          unreadNotifications,
        };
      }

      return null;
    },

    async checkinStatus(): Promise<DailyCheckinStatus | null> {
      const res = await requestNodeSeekJson<{
        record?: unknown;
        memberList?: Record<string, unknown>[];
      }>('/api/attendance/board?page=1', {
        refererPath: '/board',
      });

      if (!res || typeof res !== 'object') {
        return null;
      }

      const hasCurrentMarker = (item: unknown): boolean => {
        if (!item || typeof item !== 'object') return false;
        const obj = item as Record<string, unknown>;
        return Boolean(obj.current || obj.isCurrent || obj.self || obj.isSelf || obj.mine);
      };

      const record = res.record;
      const hasOwnRecordObj =
        Boolean(record) &&
        typeof record === 'object' &&
        !Array.isArray(record) &&
        Object.keys(record as Record<string, unknown>).length > 0;
      const recordArr = Array.isArray(record) ? record : [];
      const memberList = Array.isArray(res.memberList) ? res.memberList : [];

      const checkedIn =
        hasOwnRecordObj || recordArr.some(hasCurrentMarker) || memberList.some(hasCurrentMarker);

      return {
        checkedIn,
      };
    },

    async checkin(randomOverride?: boolean): Promise<DailyCheckinResult> {
      let useRandom = randomOverride;
      if (useRandom === undefined) {
        const savedPref = await getPrefItem(STORAGE_KEYS.AUTO_CHECKIN_RANDOM);
        // 默认开启「随机试试手气」（仅当显式保存为 '0' 时走保底 5 鸡腿）
        useRandom = savedPref !== '0';
      }

      const attendanceApiPath = `/api/attendance?random=${useRandom ? 'true' : 'false'}`;
      const res = isNodeSeekWebActionHostMounted()
        ? await fetchNodeSeekJsonViaWebView<{
            success?: boolean;
            message?: string;
            msg?: string;
            error?: string;
            gain?: number;
            current?: number;
          }>({
            pagePath: '/board',
            apiPath: attendanceApiPath,
            method: 'POST',
            reuseAnyNodeSeekPage: true,
          })
        : await (async () => {
            const csrf = await ensureCsrfToken('/board');
            return requestNodeSeekJson<{
              success?: boolean;
              message?: string;
              msg?: string;
              error?: string;
              gain?: number;
              current?: number;
            }>(attendanceApiPath, {
              method: 'POST',
              refererPath: '/board',
              csrfTokenOverride: csrf,
              body: {},
            });
          })();

      const msg = res?.message || res?.msg || res?.error || '';
      const alreadyCheckedIn =
        res?.success === false && /今天已完成签到|今日已签到|请勿重复|already/i.test(msg);

      if (res?.success === false && !alreadyCheckedIn) {
        throw new NodeSeekApiError(msg || '签到失败，请稍后重试', 400, 'API_ERROR');
      }

      const gainMatch = msg.match(/(\d+)\s*个?鸡腿/);
      const amount =
        typeof res?.gain === 'number'
          ? res.gain
          : gainMatch
            ? Number(gainMatch[1])
            : alreadyCheckedIn
              ? 0
              : useRandom
                ? 0
                : 5;

      const session = getWebSession();
      const nextCoin =
        typeof res?.current === 'number'
          ? res.current
          : session?.coin !== undefined
            ? session.coin + amount
            : undefined;

      const balance: BalanceInfo | null =
        nextCoin !== undefined
          ? {
              gold: session?.stardust ?? 0,
              silver: session?.rank ?? 0,
              bronze: nextCoin,
              rank: session?.rank ?? 0,
              coin: nextCoin,
              stardust: session?.stardust ?? 0,
            }
          : await web.members.balance().catch(() => null);

      return {
        checkedIn: true,
        alreadyCheckedIn,
        amount,
        message: msg || undefined,
        balance,
      };
    },
  },

  /**
   * 站内私信（接口参考开源脚本 nodeseek-personal / NodeSeek-Bot）：
   * - 会话详情：GET  /api/notification/message/with/{uid} → { success, msgArray, talkTo }
   * - 发送：    POST /api/notification/message/send      { receiverUid, content, markdown: true }
   * - 已读：    POST /api/notification/message/markViewed { messages: number[] }
   */
  messages: {
    async thread(peerUid: number): Promise<PrivateMessageThread> {
      const res = await requestNodeSeekJson<{
        success?: boolean;
        message?: string;
        msgArray?: NodeSeekPrivateMessageRow[];
        talkTo?: { member_id?: number; member_name?: string };
      }>(`/api/notification/message/with/${peerUid}`, {
        refererPath: '/notification',
      });

      if (res?.success === false) {
        throw new NodeSeekApiError(res.message || '读取私信失败', 400, 'API_ERROR');
      }

      const session = getWebSession();
      const selfUid = session?.uid;
      const rows = Array.isArray(res?.msgArray) ? res.msgArray : [];
      const messages: PrivateMessage[] = rows
        .filter(
          (row) =>
            (row.sender_id === peerUid && (!selfUid || row.receiver_id === selfUid)) ||
            (row.receiver_id === peerUid && (!selfUid || row.sender_id === selfUid)),
        )
        .map((row) => ({
          id: Number(row.id),
          senderId: Number(row.sender_id),
          receiverId: Number(row.receiver_id),
          senderName: row.sender_name ?? '',
          receiverName: row.receiver_name ?? '',
          content: row.content ?? '',
          created: parseIsoOrDateToUnixSeconds(row.created_at),
          viewed: row.viewed === true || Number(row.viewed) === 1,
          isMine: Number(row.sender_id) !== peerUid,
        }))
        .sort((a, b) => a.created - b.created || a.id - b.id);

      const peerName =
        res?.talkTo?.member_name?.trim() ||
        messages.find((m) => m.senderId === peerUid)?.senderName ||
        messages.find((m) => m.receiverId === peerUid)?.receiverName ||
        `用户 ${peerUid}`;
      rememberMemberUid(peerName, peerUid);

      // 异步标记对方发来的未读消息为已读
      const unreadIds = messages.filter((m) => !m.isMine && !m.viewed).map((m) => m.id);
      if (unreadIds.length > 0) {
        void web.messages.markViewed(unreadIds).catch(() => {});
      }

      return {
        peer: {
          uid: peerUid,
          username: peerName,
          avatar: normalizeAvatarUrl(`/avatar/${peerUid}.png`),
        },
        messages,
      };
    },

    async send(peerUid: number, content: string): Promise<void> {
      const body = { receiverUid: peerUid, content, markdown: true };
      let res: { success?: boolean; message?: string; msg?: string } | undefined;
      if (isNodeSeekWebActionHostMounted()) {
        res = await fetchNodeSeekJsonViaWebView({
          pagePath: '/notification',
          apiPath: '/api/notification/message/send',
          method: 'POST',
          body,
          reuseAnyNodeSeekPage: true,
        });
      } else {
        const csrf = await ensureCsrfToken('/notification');
        res = await requestNodeSeekJson('/api/notification/message/send', {
          method: 'POST',
          refererPath: '/notification',
          csrfTokenOverride: csrf,
          body,
        });
      }
      if (!res || res.success !== true) {
        throw new NodeSeekApiError(res?.message || res?.msg || '私信发送失败', 400, 'API_ERROR');
      }
    },

    async markViewed(messageIds: number[]): Promise<void> {
      if (messageIds.length === 0) return;
      if (isNodeSeekWebActionHostMounted()) {
        await fetchNodeSeekJsonViaWebView({
          pagePath: '/notification',
          apiPath: '/api/notification/message/markViewed',
          method: 'POST',
          body: { messages: messageIds },
          reuseAnyNodeSeekPage: true,
        });
        return;
      }
      const csrf = await ensureCsrfToken('/notification');
      await requestNodeSeekJson('/api/notification/message/markViewed', {
        method: 'POST',
        refererPath: '/notification',
        csrfTokenOverride: csrf,
        body: { messages: messageIds },
      });
    },
  },

  notifications: {
    async unreadCount(): Promise<NotificationUnreadCounts> {
      const unreadRes = await requestNodeSeekJson<NodeSeekUnreadCountJson & { message?: string }>(
        '/api/notification/unread-count',
        { refererPath: '/notification' },
      );
      if (
        !unreadRes ||
        unreadRes.success !== true ||
        !unreadRes.unreadCount ||
        typeof unreadRes.unreadCount !== 'object'
      ) {
        throw new NodeSeekApiError(
          typeof unreadRes?.message === 'string' && unreadRes.message
            ? unreadRes.message
            : '获取未读提醒数量失败',
          400,
          'API_ERROR',
        );
      }
      const u = unreadRes.unreadCount;
      const reply = Math.max(0, Number(u.reply ?? 0) || 0);
      const atMe = Math.max(0, Number(u.atMe ?? 0) || 0);
      const message = Math.max(0, Number(u.message ?? u.messages ?? 0) || 0);
      const total = Math.max(Number(u.all ?? 0) || 0, reply + atMe + message);
      return { reply, atMe, message, total };
    },

    async list(page = 1, signal?: AbortSignal): Promise<PaginatedResult<NotificationItem>> {
      const normalizedPage = Math.max(1, Math.floor(page));
      const pageQuery = normalizedPage > 1 ? `?page=${normalizedPage}` : '';

      const session = getWebSession();
      const currentUid = session?.uid;

      // 任一活跃子列表请求失败或返回 success: false 时直接抛错，避免用缺项数组把对应分栏缓存静默覆盖为空列表
      const [repliesRes, atMeRes, msgRes] = await Promise.all([
        requestNodeSeekJson<{
          success?: boolean;
          message?: string;
          data?: NodeSeekNotificationListItem[];
        }>(`/api/notification/reply-to-me/list${pageQuery}`, {
          refererPath: '/notification',
          signal,
        }).then((res) => {
          if (res?.success === false || !Array.isArray(res?.data)) {
            throw new NodeSeekApiError(res?.message || '获取回复提醒失败', 400, 'API_ERROR');
          }
          return res;
        }),
        requestNodeSeekJson<{
          success?: boolean;
          message?: string;
          data?: NodeSeekNotificationListItem[];
        }>(`/api/notification/at-me/list${pageQuery}`, {
          refererPath: '/notification',
          signal,
        }).then((res) => {
          if (res?.success === false || !Array.isArray(res?.data)) {
            throw new NodeSeekApiError(res?.message || '获取 @我 提醒失败', 400, 'API_ERROR');
          }
          return res;
        }),
        normalizedPage === 1
          ? requestNodeSeekJson<{
              success?: boolean;
              message?: string;
              msgArray?: NodeSeekMessageListItem[];
            }>('/api/notification/message/list', { refererPath: '/notification', signal }).then(
              (res) => {
                if (res?.success === false || !Array.isArray(res?.msgArray)) {
                  throw new NodeSeekApiError(res?.message || '获取私信列表失败', 400, 'API_ERROR');
                }
                return res;
              },
            )
          : Promise.resolve({ success: true, msgArray: [] as NodeSeekMessageListItem[] }),
      ]);

      const items: NotificationItem[] = [];
      const replyList = repliesRes.data ?? [];
      const atMeList = atMeRes.data ?? [];
      const msgList = msgRes.msgArray ?? [];

      for (const r of replyList) {
        const uid = Number(r.commenter_id || 0);
        const username = r.commenter_name || `uid_${uid}`;
        if (uid) rememberMemberUid(username, uid);
        const created = parseIsoOrDateToUnixSeconds(r.created_at);
        const isUnread = Number(r.viewed) === 0;

        items.push({
          id: Number(r.id),
          kind: 'reply',
          tab: 'reply',
          isUnread,
          actorUsername: username,
          actorUid: uid || undefined,
          actorAvatar: uid ? normalizeAvatarUrl(`/avatar/${uid}.png`) : undefined,
          topicId: r.post_id ? Number(r.post_id) : undefined,
          topicTitle: r.title,
          floor: r.floor_id ? Number(r.floor_id) : undefined,
          summary: `${username} 在 #${r.floor_id ?? 1} 回复了主题`,
          payload: r.title || undefined,
          created,
          rawText: r.title ?? '',
          once: `reply:${r.id}`,
        });
      }

      for (const a of atMeList) {
        const uid = Number(a.commenter_id || 0);
        const username = a.commenter_name || `uid_${uid}`;
        if (uid) rememberMemberUid(username, uid);
        const created = parseIsoOrDateToUnixSeconds(a.created_at);
        const isUnread = Number(a.viewed) === 0;

        items.push({
          id: Number(a.id) + 100_000_000,
          kind: 'mention',
          tab: 'atMe',
          isUnread,
          actorUsername: username,
          actorUid: uid || undefined,
          actorAvatar: uid ? normalizeAvatarUrl(`/avatar/${uid}.png`) : undefined,
          topicId: a.post_id ? Number(a.post_id) : undefined,
          topicTitle: a.title,
          floor: a.floor_id ? Number(a.floor_id) : undefined,
          summary: `${username} 在 #${a.floor_id ?? 1} 提到了你`,
          payload: a.title || undefined,
          created,
          rawText: a.title ?? '',
          once: `atMe:${a.id}`,
        });
      }

      for (const m of msgList) {
        const isSentByMe = Boolean(currentUid && Number(m.sender_id) === currentUid);
        const peerUid = isSentByMe ? m.receiver_id : m.sender_id;
        const peerName = isSentByMe ? m.receiver_name : m.sender_name;
        if (peerUid) rememberMemberUid(peerName, peerUid);
        const created = parseIsoOrDateToUnixSeconds(m.created_at);
        // 自己发出的最后一条私信在对方未读时 viewed 也是 0，只有对方发给我的才算我的未读私信
        const isUnread = !isSentByMe && Number(m.viewed) === 0;
        const cleanPreview = stripHtml(m.content ?? '')
          .replace(/\s+/g, ' ')
          .trim();

        items.push({
          id: Number(m.max_id) + 200_000_000,
          kind: 'other',
          tab: 'message',
          isUnread,
          actorUsername: peerName,
          actorUid: peerUid || undefined,
          actorAvatar: peerUid ? normalizeAvatarUrl(`/avatar/${peerUid}.png`) : undefined,
          summary: isSentByMe ? `发给 ${peerName} 的私信` : `${peerName} 发来私信`,
          payload: cleanPreview || undefined,
          created,
          rawText: cleanPreview,
          once: `message:${m.max_id}`,
        });
      }

      items.sort((a, b) => b.created - a.created);

      // NodeSeek 单页默认约 20 条，任一分类满页时允许继续上拉翻页以查看历史未读
      const hasMore =
        normalizedPage < 10 &&
        (replyList.length >= 20 || atMeList.length >= 20 || msgList.length >= 20);

      return {
        items,
        page: normalizedPage,
        hasMore,
        source: 'web',
      };
    },

    async markViewed(notificationId: number, onceOverride?: string): Promise<void> {
      let apiPath = '';
      let body: Record<string, number[]> | null = null;

      if (onceOverride?.startsWith('atMe:')) {
        const realId = Number(onceOverride.slice(5));
        if (realId > 0) {
          apiPath = '/api/notification/at-me/markViewed';
          body = { atMe: [realId] };
        }
      } else if (onceOverride?.startsWith('message:')) {
        const realId = Number(onceOverride.slice(8));
        if (realId > 0) {
          apiPath = '/api/notification/message/markViewed';
          body = { messages: [realId] };
        }
      } else if (onceOverride?.startsWith('reply:')) {
        const realId = Number(onceOverride.slice(6));
        if (realId > 0) {
          apiPath = '/api/notification/reply-to-me/markViewed';
          body = { replys: [realId] };
        }
      } else if (notificationId > 0 && notificationId < 100_000_000) {
        apiPath = '/api/notification/reply-to-me/markViewed';
        body = { replys: [notificationId] };
      } else if (notificationId >= 100_000_000 && notificationId < 200_000_000) {
        apiPath = '/api/notification/at-me/markViewed';
        body = { atMe: [notificationId - 100_000_000] };
      } else if (notificationId >= 200_000_000) {
        apiPath = '/api/notification/message/markViewed';
        body = { messages: [notificationId - 200_000_000] };
      }

      if (!apiPath || !body) return;

      if (isNodeSeekWebActionHostMounted()) {
        await fetchNodeSeekJsonViaWebView({
          pagePath: '/notification',
          apiPath,
          method: 'POST',
          body,
          reuseAnyNodeSeekPage: true,
        });
        return;
      }

      const csrf = await ensureCsrfToken('/notification');
      await requestNodeSeekJson(apiPath, {
        method: 'POST',
        refererPath: '/notification',
        csrfTokenOverride: csrf,
        body,
      });
    },

    async markAllViewed(scope: NotificationTabCategory | 'all' = 'all'): Promise<void> {
      const targets: NotificationTabCategory[] =
        scope === 'all' ? ['reply', 'atMe', 'message'] : [scope];
      const pathMap: Record<NotificationTabCategory, string> = {
        reply: '/api/notification/reply-to-me/markViewed?all=true',
        atMe: '/api/notification/at-me/markViewed?all=true',
        message: '/api/notification/message/markViewed?all=true',
      };

      if (isNodeSeekWebActionHostMounted()) {
        for (const tab of targets) {
          await fetchNodeSeekJsonViaWebView({
            pagePath: '/notification',
            apiPath: pathMap[tab],
            method: 'POST',
            reuseAnyNodeSeekPage: true,
          });
        }
        return;
      }

      const csrf = await ensureCsrfToken('/notification');
      await Promise.all(
        targets.map((tab) =>
          requestNodeSeekJson(pathMap[tab], {
            method: 'POST',
            refererPath: '/notification',
            csrfTokenOverride: csrf,
          }),
        ),
      );
    },

    async remove(notificationId: number, onceOverride?: string): Promise<void> {
      await web.notifications.markViewed(notificationId, onceOverride);
    },
  },

  search: {
    async topics(query: string, page = 1): Promise<PaginatedResult<TopicSummary>> {
      const trimmed = query.trim();
      if (!trimmed) {
        return { items: [], page: 1, hasMore: false, source: 'web' };
      }

      const normalizedPage = Math.max(1, Math.floor(page));
      const searchPath =
        normalizedPage > 1
          ? `/search?q=${encodeURIComponent(trimmed)}&page=${normalizedPage}`
          : `/search?q=${encodeURIComponent(trimmed)}`;

      try {
        const html = await requestWeb(searchPath, { refererPath: '/' });
        const parsed = parseNodeSeekPostListHtml(html, normalizedPage);
        rememberMembersFromTopics(parsed.items);
        return parsed;
      } catch (err) {
        // Guest RSS local search fallback if main site search requires Cloudflare verification
        if (
          normalizedPage === 1 &&
          err instanceof NodeSeekApiError &&
          (err.code === 'CHALLENGE_REQUIRED' || err.status === 403)
        ) {
          const rssItems = await fetchRssTopicsCached();
          const lower = trimmed.toLowerCase();
          const matched = rssItems.filter(
            (item) =>
              item.title.toLowerCase().includes(lower) ||
              (item.content && item.content.toLowerCase().includes(lower)) ||
              (item.member?.username && item.member.username.toLowerCase().includes(lower)),
          );
          return {
            items: matched,
            page: 1,
            hasMore: false,
            source: 'rss',
          };
        }
        throw err;
      }
    },
  },
} as const;
