export type AuthMode = 'guest' | 'web';

export interface WebSession {
  username: string;
  uid?: number;
  avatar?: string;
  once?: string;
  csrfToken?: string;
  cookie?: string;
  rank?: number;
  coin?: number;
  stardust?: number;
  loggedInAt: number;
}

export interface V2ApiResponse<T> {
  success: boolean;
  message?: string;
  result: T;
}

export interface RateLimitInfo {
  limit: number;
  remaining: number;
  reset: number;
  updatedAt: number;
}

export interface Member {
  id: number;
  username: string;
  url?: string;
  website?: string;
  twitter?: string;
  github?: string;
  bio?: string;
  tagline?: string;
  avatar?: string;
  created?: number;
  isPro?: boolean;
  badges?: string[];
  rank?: number;
  coin?: number;
  stardust?: number;
  nPost?: number;
  nComment?: number;
  follows?: number;
  fans?: number;
}

export interface NodeSummary {
  id?: number;
  name: string;
  title: string;
  header?: string;
  footer?: string;
  avatar?: string;
  topics?: number;
  stars?: number;
  url?: string;
  parentNodeName?: string;
}

export interface TopicSupplement {
  id: number;
  content: string;
  content_rendered?: string;
  created: number;
}

export interface TopicSummary {
  id: number;
  title: string;
  content?: string;
  contentRendered?: string;
  url?: string;
  replies: number;
  /** 数据源没有提供回复数（例如个人主页的主题列表接口），此时 replies 只是占位的 0，界面不显示回复数。 */
  repliesUnknown?: boolean;
  views?: number;
  created: number;
  lastModified?: number;
  lastTouched?: number;
  lastReplyBy?: string;
  isPinned?: boolean;
  isLocked?: boolean;
  requiredReadingLevel?: number;
  member?: {
    id?: number;
    username: string;
    avatar?: string;
    isPro?: boolean;
    badges?: string[];
  };
  node?: {
    name: string;
    title: string;
    avatar?: string;
  };
}

export interface TopicDetail extends TopicSummary {
  supplements?: TopicSupplement[];
  mainCommentId?: number;
  rawMarkdown?: string;
  isMe?: boolean;
  editedText?: string;
  totalPages?: number;
  /** Replies per page reported by NodeSeek (`commmentPerPage`), used to locate a floor's page. */
  commentsPerPage?: number;
  likeCount?: number;
  isLiked?: boolean;
  chickenLegCount?: number;
  isChickenLegged?: boolean;
  favoriteCount?: number;
  isCollected?: boolean;
  isRestricted?: boolean;
  signature?: string;
  /** 检测到由 NodeDock 客户端发布（通过零宽隐形指纹识别） */
  viaNodeDock?: boolean;
}

export interface Reply {
  id: number;
  content: string;
  rawMarkdown?: string;
  contentRendered?: string;
  created: number;
  createdText?: string;
  editedText?: string;
  isMe?: boolean;
  floor?: number;
  thanks?: number;
  thanked?: boolean;
  likeCount?: number;
  isLiked?: boolean;
  chickenLegCount?: number;
  isChickenLegged?: boolean;
  isPoster?: boolean;
  isHot?: boolean;
  isPinned?: boolean;
  /** 第 1 页顶部展示的置顶热评副本（该评论在其真实楼层位置仍会再次出现） */
  isPinnedCopy?: boolean;
  signature?: string;
  badges?: string[];
  /** 检测到由 NodeDock 客户端回复（通过零宽隐形指纹识别） */
  viaNodeDock?: boolean;
  member: {
    id?: number;
    username: string;
    avatar?: string;
    isPro?: boolean;
    badges?: string[];
  };
}

export interface EditReplyParams {
  topicId: number;
  commentId: number;
  floor: number;
  page?: number;
  content: string;
}

export interface EditTopicParams {
  topicId: number;
  mainCommentId?: number;
  title: string;
  content: string;
}

export type NotificationKind = 'reply' | 'mention' | 'collect' | 'thank' | 'other';

export interface RawNotification {
  id: number;
  member_id?: number;
  for_member_id?: number;
  text: string;
  payload?: string | null;
  payload_rendered?: string | null;
  created: number;
  member?: {
    username: string;
    avatar?: string;
  };
}

export type NotificationTabCategory = 'reply' | 'atMe' | 'message';

export interface NotificationUnreadCounts {
  reply: number;
  atMe: number;
  message: number;
  total: number;
}

export interface NotificationItem {
  id: number;
  kind: NotificationKind;
  actorUsername: string;
  actorAvatar?: string;
  actorUid?: number;
  topicId?: number;
  topicTitle?: string;
  floor?: number;
  isUnread?: boolean;
  tab?: 'atMe' | 'reply' | 'message';
  summary: string;
  payload?: string;
  created: number;
  rawText: string;
  timeText?: string;
  once?: string;
}

export interface MemberReplyItem {
  id: string;
  topicId: number;
  topicTitle: string;
  topicAuthor?: string;
  nodeName?: string;
  nodeTitle?: string;
  floor?: number;
  content: string;
  timeText: string;
}

export interface MemberRepliesResult {
  items: MemberReplyItem[];
  isPrivate: boolean;
  page: number;
  hasMore: boolean;
}

export interface PaginatedResult<T> {
  items: T[];
  page: number;
  hasMore: boolean;
  source: 'v2' | 'v1' | 'web' | 'rss';
}

/** NodeSeek 站内私信单条消息（`/api/notification/message/with/{uid}`） */
export interface PrivateMessage {
  id: number;
  senderId: number;
  receiverId: number;
  senderName: string;
  receiverName: string;
  /** 服务端返回的正文（通常为渲染后的 HTML，也可能是纯文本 / Markdown） */
  content: string;
  created: number;
  viewed: boolean;
  isMine: boolean;
  /** 本地乐观发送中的临时消息 */
  pending?: boolean;
}

export interface PrivateMessageThread {
  peer: {
    uid: number;
    username: string;
    avatar?: string;
  };
  messages: PrivateMessage[];
}
