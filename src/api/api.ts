import { getWebSession, hasWebSession, NodeSeekApiError } from '@/api/client';
import type { HotListKind, HotListSnapshot } from '@/api/hotList';
import type { BalanceInfo, DailyCheckinResult, DailyCheckinStatus } from '@/api/parsers';
import type {
  EditReplyParams,
  EditTopicParams,
  Member,
  MemberRepliesResult,
  NodeSummary,
  NotificationItem,
  NotificationTabCategory,
  NotificationUnreadCounts,
  PaginatedResult,
  PrivateMessageThread,
  Reply,
  TopicDetail,
  TopicSummary,
} from '@/api/types';
import { v1 } from '@/api/v1';
import {
  web,
  type CreateTopicParams,
  type MemberActionState,
  type SigninInfo,
  type SigninParams,
  type SigninResult,
  type TopicActionState,
  type TwoStepSigninParams,
  type TwoStepSigninResult,
  type WebSessionIdentity,
} from '@/api/web';
import { syncHotTopicsToWidget } from '@/widgets/syncHotTopicsWidget';
import { syncNodeTopicsToWidget } from '@/widgets/syncNodeTopicsWidget';
import { getNodeSortMode, type NodeSortMode } from '@/store/nodeSortPrefs';

/**
 * NodeSeek 统一语义化 API 门面（HTML / `#temp-script` + 站内 JSON `/api/*` + 官方 RSS `rss.nodeseek.com` 兜底）
 */
export const auth = {
  async me(): Promise<Member> {
    const webSession = getWebSession();
    if (webSession?.username) {
      return web.members.get(webSession.username);
    }
    const status = await web.auth.sessionStatus();
    if (status.username) {
      return web.members.get(status.username);
    }
    throw new NodeSeekApiError('尚未登录 NodeSeek', 401, 'UNAUTHORIZED');
  },

  sessionStatus(): Promise<WebSessionIdentity> {
    return web.auth.sessionStatus();
  },

  signinInfo(): Promise<SigninInfo> {
    return web.auth.signinInfo();
  },

  signin(params: SigninParams): Promise<SigninResult> {
    return web.auth.signin(params);
  },

  twoStepSignin(params: TwoStepSigninParams): Promise<TwoStepSigninResult> {
    return web.auth.twoStepSignin(params);
  },

  signout(onceFallback?: string): Promise<void> {
    return web.auth.signout(onceFallback);
  },
} as const;

export const nodes = {
  list(): Promise<NodeSummary[]> {
    return v1.nodes.list();
  },

  get(nodeName: string): Promise<NodeSummary> {
    return v1.nodes.get(nodeName);
  },

  async topics(
    nodeName: string,
    page = 1,
    signal?: AbortSignal,
    sortBy?: NodeSortMode,
  ): Promise<PaginatedResult<TopicSummary>> {
    const effectiveSort = sortBy ?? getNodeSortMode(nodeName);
    const result = await web.topics.byNode(nodeName, page, signal, effectiveSort);
    if (page === 1 && result.items.length > 0) {
      void syncNodeTopicsToWidget(nodeName, result.items);
    }
    return result;
  },
} as const;

export const topics = {
  hot(page = 1, signal?: AbortSignal): Promise<PaginatedResult<TopicSummary>> {
    return web.topics.hot(page, signal);
  },

  latest(page = 1, signal?: AbortSignal): Promise<PaginatedResult<TopicSummary>> {
    return web.topics.recent(page, signal);
  },

  async trending(limit = 10): Promise<TopicSummary[]> {
    const items = await web.topics.trending(limit);
    if (items.length > 0) {
      syncHotTopicsToWidget(items);
    }
    return items;
  },

  async hotList(
    kind: HotListKind = 'daily',
    options?: { userInitiated?: boolean; signal?: AbortSignal },
  ): Promise<HotListSnapshot> {
    const snapshot = await web.topics.hotList(kind, options);
    if (kind === 'daily' && snapshot.items.length > 0) {
      syncHotTopicsToWidget(snapshot.items);
    }
    return snapshot;
  },

  feed(
    feedKey: string,
    page = 1,
    signal?: AbortSignal,
    sortBy?: NodeSortMode,
  ): Promise<PaginatedResult<TopicSummary>> {
    if (feedKey === 'hot') {
      return topics.hot(page, signal);
    }
    if (feedKey === 'latest') {
      return topics.latest(page, signal);
    }
    const nodeName = feedKey.startsWith('node:') ? feedKey.slice(5) : feedKey;
    return nodes.topics(nodeName, page, signal, sortBy ?? getNodeSortMode(nodeName));
  },

  get(topicId: number, signal?: AbortSignal): Promise<TopicDetail> {
    return web.topics.detail(topicId, signal);
  },

  replies(topicId: number, page = 1, signal?: AbortSignal): Promise<PaginatedResult<Reply>> {
    return web.topics.replies(topicId, page, signal);
  },

  reply(topicId: number, content: string): Promise<Reply> {
    if (hasWebSession()) {
      return web.topics.reply(topicId, content);
    }
    throw new NodeSeekApiError('请先登录 NodeSeek 后再发表回复', 401, 'UNAUTHORIZED');
  },

  create(params: CreateTopicParams): Promise<{ topicId?: number }> {
    if (hasWebSession()) {
      return web.topics.create(params);
    }
    throw new NodeSeekApiError('发帖需要先登录 NodeSeek', 401, 'UNAUTHORIZED');
  },

  editReply(params: EditReplyParams): Promise<void> {
    if (hasWebSession()) {
      return web.topics.editReply(params);
    }
    throw new NodeSeekApiError('编辑回复需要先登录 NodeSeek', 401, 'UNAUTHORIZED');
  },

  editTopic(params: EditTopicParams): Promise<void> {
    if (hasWebSession()) {
      return web.topics.editTopic(params);
    }
    throw new NodeSeekApiError('编辑主题需要先登录 NodeSeek', 401, 'UNAUTHORIZED');
  },

  actionState(topicId: number): Promise<TopicActionState> {
    if (hasWebSession()) {
      return web.topics.actionState(topicId);
    }
    return Promise.resolve({
      isCollected: false,
      isThanked: false,
      thankedReplyIds: [],
      replyThanksMap: {},
    });
  },

  toggleFavorite(
    topicId: number,
    currentlyCollected: boolean,
    onceOverride?: string,
  ): Promise<boolean> {
    if (hasWebSession()) {
      return web.topics.toggleFavorite(topicId, currentlyCollected, onceOverride);
    }
    throw new NodeSeekApiError('收藏帖子需要先登录 NodeSeek', 401, 'UNAUTHORIZED');
  },

  thank(
    topicId: number,
    onceOverride?: string,
    reaction: 'upvote' | 'chickenLeg' = 'chickenLeg',
  ): Promise<void> {
    if (hasWebSession()) {
      return web.topics.thank(topicId, onceOverride, reaction);
    }
    throw new NodeSeekApiError('点赞/投喂鸡腿需要先登录 NodeSeek', 401, 'UNAUTHORIZED');
  },

  thankReply(
    topicId: number,
    replyId: number,
    onceOverride?: string,
    reaction: 'upvote' | 'chickenLeg' = 'chickenLeg',
  ): Promise<void> {
    if (hasWebSession()) {
      return web.topics.thankReply(topicId, replyId, onceOverride, reaction);
    }
    throw new NodeSeekApiError('点赞/投喂鸡腿需要先登录 NodeSeek', 401, 'UNAUTHORIZED');
  },
} as const;

export const members = {
  get(username: string): Promise<Member> {
    return web.members.get(username);
  },

  topics(username: string, page = 1): Promise<PaginatedResult<TopicSummary>> {
    return web.topics.byUsername(username, page);
  },

  replies(username: string, page = 1): Promise<MemberRepliesResult> {
    return web.members.replies(username, page);
  },

  favoriteTopics(page = 1): Promise<PaginatedResult<TopicSummary>> {
    if (hasWebSession()) {
      return web.members.favoriteTopics(page);
    }
    throw new NodeSeekApiError('查看收藏需要先登录 NodeSeek', 401, 'UNAUTHORIZED');
  },

  favoriteNodes(): Promise<NodeSummary[]> {
    return web.members.favoriteNodes();
  },

  actionState(username: string): Promise<MemberActionState> {
    if (hasWebSession()) {
      return web.members.actionState(username);
    }
    return Promise.resolve({ isFollowing: false });
  },

  toggleFollow(
    username: string,
    currentlyFollowing: boolean,
    memberIdOverride?: number,
  ): Promise<boolean> {
    if (hasWebSession()) {
      return web.members.toggleFollow(username, currentlyFollowing, memberIdOverride);
    }
    throw new NodeSeekApiError('关注用户需要先登录 NodeSeek', 401, 'UNAUTHORIZED');
  },

  balance(): Promise<BalanceInfo | null> {
    if (hasWebSession()) {
      return web.members.balance();
    }
    return Promise.resolve(null);
  },

  checkinStatus(): Promise<DailyCheckinStatus | null> {
    if (hasWebSession()) {
      return web.members.checkinStatus();
    }
    return Promise.resolve(null);
  },

  checkin(randomOverride?: boolean): Promise<DailyCheckinResult> {
    if (hasWebSession()) {
      return web.members.checkin(randomOverride);
    }
    throw new NodeSeekApiError('每日签到需要先登录 NodeSeek', 401, 'UNAUTHORIZED');
  },
} as const;

export const notifications = {
  unreadCount(): Promise<NotificationUnreadCounts> {
    if (hasWebSession()) {
      return web.notifications.unreadCount();
    }
    return Promise.resolve({ reply: 0, atMe: 0, message: 0, total: 0 });
  },

  list(page = 1, signal?: AbortSignal): Promise<PaginatedResult<NotificationItem>> {
    if (hasWebSession()) {
      return web.notifications.list(page, signal);
    }
    throw new NodeSeekApiError('请先登录 NodeSeek 后查看消息提醒', 401, 'UNAUTHORIZED');
  },

  markViewed(notificationId: number, onceOverride?: string): Promise<void> {
    if (hasWebSession()) {
      return web.notifications.markViewed(notificationId, onceOverride);
    }
    throw new NodeSeekApiError('请先登录 NodeSeek 后操作消息提醒', 401, 'UNAUTHORIZED');
  },

  markAllViewed(scope: NotificationTabCategory | 'all' = 'all'): Promise<void> {
    if (hasWebSession()) {
      return web.notifications.markAllViewed(scope);
    }
    throw new NodeSeekApiError('请先登录 NodeSeek 后操作消息提醒', 401, 'UNAUTHORIZED');
  },

  remove(notificationId: number, onceOverride?: string): Promise<void> {
    return notifications.markViewed(notificationId, onceOverride);
  },
} as const;

export const search = {
  topics(query: string, page = 1): Promise<PaginatedResult<TopicSummary>> {
    return web.search.topics(query, page);
  },
} as const;

export const messages = {
  thread(peerUid: number): Promise<PrivateMessageThread> {
    if (hasWebSession()) {
      return web.messages.thread(peerUid);
    }
    throw new NodeSeekApiError('请先登录 NodeSeek 后查看私信', 401, 'UNAUTHORIZED');
  },

  send(peerUid: number, content: string): Promise<void> {
    if (hasWebSession()) {
      return web.messages.send(peerUid, content);
    }
    throw new NodeSeekApiError('请先登录 NodeSeek 后发送私信', 401, 'UNAUTHORIZED');
  },
} as const;
