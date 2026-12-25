export const queryKeys = {
  all: ['ns2'] as const,
  me: () => [...queryKeys.all, 'me'] as const,
  feeds: () => [...queryKeys.all, 'feed'] as const,
  feed: (
    feedKey: string,
    isAuthenticated: boolean,
    sortBy: 'replyTime' | 'postTime' = 'replyTime',
  ) =>
    feedKey.startsWith('node:') && sortBy === 'postTime'
      ? ([...queryKeys.feeds(), feedKey, isAuthenticated ? 'authed' : 'anon', 'postTime'] as const)
      : ([...queryKeys.feeds(), feedKey, isAuthenticated ? 'authed' : 'anon'] as const),
  trending: (limit = 10) => [...queryKeys.feeds(), 'trending', limit] as const,
  hotLists: () => [...queryKeys.all, 'hotList'] as const,
  hotList: (kind: 'realtime' | 'daily' | 'weekly') => [...queryKeys.hotLists(), kind] as const,
  nodes: () => [...queryKeys.all, 'node'] as const,
  allNodes: () => [...queryKeys.nodes(), 'all'] as const,
  node: (nodeName: string) => [...queryKeys.nodes(), nodeName] as const,
  nodeTopics: (
    nodeName: string,
    isAuthenticated: boolean,
    sortBy: 'replyTime' | 'postTime' = 'replyTime',
  ) =>
    sortBy === 'postTime'
      ? ([
          ...queryKeys.nodes(),
          nodeName,
          'topics',
          isAuthenticated ? 'authed' : 'anon',
          'postTime',
        ] as const)
      : ([...queryKeys.nodes(), nodeName, 'topics', isAuthenticated ? 'authed' : 'anon'] as const),
  topics: () => [...queryKeys.all, 'topic'] as const,
  topic: (topicId: number) => [...queryKeys.topics(), topicId] as const,
  topicPreview: (topicId: number, accountKey: string) =>
    [...queryKeys.topics(), topicId, 'preview', accountKey] as const,
  topicActionState: (topicId: number) => [...queryKeys.topics(), topicId, 'actionState'] as const,
  topicRepliesAll: (topicId: number) => [...queryKeys.topics(), topicId, 'replies'] as const,
  topicReplies: (topicId: number, isAuthenticated: boolean, anchorPage = 1) =>
    anchorPage > 1
      ? ([
          ...queryKeys.topicRepliesAll(topicId),
          isAuthenticated ? 'authed' : 'anon',
          'anchor',
          anchorPage,
        ] as const)
      : ([...queryKeys.topicRepliesAll(topicId), isAuthenticated ? 'authed' : 'anon'] as const),
  notifications: () => [...queryKeys.all, 'notifications'] as const,
  notificationUnreadCounts: () => [...queryKeys.all, 'notifications', 'unreadCounts'] as const,
  messageThread: (uid: number) => [...queryKeys.all, 'messages', uid] as const,
  member: (username: string) => [...queryKeys.all, 'member', username] as const,
  memberActionState: (username: string) =>
    [...queryKeys.all, 'member', username, 'actionState'] as const,
  memberTopics: (username: string) => [...queryKeys.all, 'member', username, 'topics'] as const,
  memberReplies: (username: string) => [...queryKeys.all, 'member', username, 'replies'] as const,
  favoriteTopics: () => [...queryKeys.all, 'my', 'favoriteTopics'] as const,
  favoriteNodes: () => [...queryKeys.all, 'my', 'favoriteNodes'] as const,
  balance: () => [...queryKeys.all, 'my', 'balance'] as const,
  stardustReceiptStatus: (accountKey: string, memberId: number, refId: number) =>
    [...queryKeys.all, 'stardustReceipt', accountKey, memberId, refId] as const,
  checkinStatus: () => [...queryKeys.all, 'my', 'checkinStatus'] as const,
  searchTopics: (query: string) => [...queryKeys.all, 'search', query] as const,
} as const;
