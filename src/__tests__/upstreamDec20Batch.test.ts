import { QueryClient } from '@tanstack/react-query';
import { router } from 'expo-router';

import { queryKeys } from '@/api/queryKeys';
import { openRichContentLink } from '@/components/rich-content/linkHandler';
import { resolveHasVisited } from '@/hooks/useHasVisitedScreen';
import {
  EMPTY_MODERATION_STATE,
  isTopicModeratedSnapshot,
  setTitleFilterSnapshot,
  syncModerationSnapshot,
} from '@/store/moderationSnapshot';
import { FONT_SIZE_SCALE, getScaledTypography } from '@/theme/tokens';
import {
  drawerReleaseDistance,
  isMissedFeedSwipe,
  SWIPE_EDGE_WIDTH,
  SWIPE_MIN_DISTANCE,
} from '@/utils/drawerSwipe';
import {
  matchMemberForUsername,
  shouldFetchCurrentMemberForHome,
} from '@/utils/memberProfilePolicy';
import {
  parseProfileCoverPreference,
  PROFILE_COVER_PRESETS,
  resolvePeerCoverPreset,
  resolveProfileCover,
} from '@/utils/profileCoverTheme';
import { isNodesListScrollMounted, supportsTabBarMinimize } from '@/utils/tabBarScrollSync';
import { compileTitleFilters } from '@/utils/titleFilter';
import {
  buildUserListsSnapshot,
  parseUserListsSnapshot,
  seedUserListsSnapshotToQueryClient,
  trimMemberRepliesPageForSnapshot,
  trimNotificationItemForSnapshot,
  USER_LISTS_SNAPSHOT_MAX_AGE_MS,
  USER_LISTS_STALE_UPDATED_AT,
  type UserListsSnapshotKeyBuilders,
} from '@/utils/userListsSnapshotCache';

const KEY_BUILDERS: UserListsSnapshotKeyBuilders = {
  memberTopicsKey: (username) => queryKeys.memberTopics(username),
  memberRepliesKey: (username) => queryKeys.memberReplies(username),
  favoriteTopicsKey: queryKeys.favoriteTopics(),
  favoriteNodesKey: queryKeys.favoriteNodes(),
  notificationsKey: queryKeys.notifications(),
};

describe('userListsSnapshotCache (NodeDock adaptations)', () => {
  it('preserves NodeSeek NotificationItem fields (floor, tab, actorUid, isUnread, safe once) while stripping unsafe once', () => {
    const trimmed = trimNotificationItemForSnapshot({
      id: 901,
      kind: 'mention',
      actorUsername: 'bob',
      actorUid: 12345,
      actorAvatar: 'https://www.nodeseek.com/avatar/12345.png',
      topicId: 8888,
      topicTitle: 'NodeDock 移植测试帖',
      floor: 37,
      isUnread: true,
      tab: 'atMe',
      summary: '@了你',
      payload: '37 楼提到了你',
      created: 1_750_000_000,
      rawText: 'raw text',
      timeText: '3 分钟前',
      once: 'secret-csrf-token',
    });

    expect(trimmed).toEqual({
      id: 901,
      kind: 'mention',
      actorUsername: 'bob',
      actorUid: 12345,
      actorAvatar: 'https://www.nodeseek.com/avatar/12345.png',
      topicId: 8888,
      topicTitle: 'NodeDock 移植测试帖',
      floor: 37,
      isUnread: true,
      tab: 'atMe',
      summary: '@了你',
      payload: '37 楼提到了你',
      created: 1_750_000_000,
      rawText: 'raw text',
      timeText: '3 分钟前',
    });
    expect(trimmed && 'once' in trimmed).toBe(false);

    const withSafeTag = trimNotificationItemForSnapshot({
      id: 902,
      kind: 'mention',
      actorUsername: 'bob',
      summary: '@了你',
      created: 1_750_000_001,
      rawText: 'raw',
      once: 'atMe:4567',
    });
    expect(withSafeTag?.once).toBe('atMe:4567');
  });

  it('preserves floor in MemberReplyItem snapshot', () => {
    const page = trimMemberRepliesPageForSnapshot({
      items: [
        {
          id: 'reply-88-12',
          topicId: 88,
          topicTitle: '回复跳楼测试',
          floor: 12,
          content: '支持自动跳到第 12 楼',
          timeText: '刚刚',
        },
      ],
      isPrivate: false,
      page: 1,
      hasMore: false,
    });

    expect(page?.items[0]?.floor).toBe(12);
  });

  it('builds, parses, validates TTL, and seeds QueryClient only for matching account scope', () => {
    const now = 1_760_000_000_000;
    const scope = {
      accountKey: 'user:alice',
      username: 'Alice',
      hasWebSession: true,
    };

    const built = buildUserListsSnapshot({
      scope,
      now,
      memberTopicsPage: {
        items: [{ id: 10, title: '我的主题', replies: 5, created: 100 }],
        page: 1,
        hasMore: false,
        source: 'web',
      },
      memberRepliesPage: {
        items: [
          {
            id: 'r-1',
            topicId: 10,
            topicTitle: '我的主题',
            floor: 6,
            content: '我的第 6 楼回复',
            timeText: '1 分钟前',
          },
        ],
        isPrivate: false,
        page: 1,
        hasMore: false,
      },
      favoriteNodes: [{ name: 'daily', title: '日常', topics: 100 }],
      notificationsPage: {
        items: [
          {
            id: 501,
            kind: 'mention',
            actorUsername: 'charlie',
            topicId: 10,
            topicTitle: '我的主题',
            floor: 6,
            tab: 'atMe',
            isUnread: true,
            summary: '@了你',
            created: 120,
            rawText: '@Alice',
          },
        ],
        page: 1,
        hasMore: false,
        source: 'web',
      },
    });

    expect(built).not.toBeNull();
    const raw = JSON.stringify(built);
    const parsed = parseUserListsSnapshot(raw, now + 1000);
    expect(parsed).not.toBeNull();
    expect(parseUserListsSnapshot(raw, now + USER_LISTS_SNAPSHOT_MAX_AGE_MS + 1000)).toBeNull();

    const qc = new QueryClient();
    const wrongOutcome = seedUserListsSnapshotToQueryClient(
      qc,
      parsed!,
      { accountKey: 'user:other', username: 'other', hasWebSession: true },
      KEY_BUILDERS,
    );
    expect(wrongOutcome.seededNotifications).toBe(false);

    const okOutcome = seedUserListsSnapshotToQueryClient(qc, parsed!, scope, KEY_BUILDERS);
    expect(okOutcome).toEqual({
      seededMemberTopics: true,
      seededMemberReplies: true,
      seededFavoriteTopics: false,
      seededFavoriteNodes: true,
      seededNotifications: true,
    });
    expect(qc.getQueryState(KEY_BUILDERS.notificationsKey)?.dataUpdatedAt).toBe(
      USER_LISTS_STALE_UPDATED_AT,
    );
  });
});

describe('drawerSwipe & cold-start lazy helpers', () => {
  it('compensates Pan activation translation reset and detects missed feed edge swipes', () => {
    const start = { x: 16, y: 200, time: 1000 };
    // Pan reset translationX to 4pt even though finger moved 36pt horizontally
    expect(
      drawerReleaseDistance(start, {
        absoluteX: 52,
        absoluteY: 204,
        translationX: 4,
        velocityX: 400,
      }),
    ).toBe(36);

    // Dragging left to cancel preserves negative velocity behavior
    expect(
      drawerReleaseDistance(start, {
        absoluteX: 52,
        absoluteY: 204,
        translationX: 8,
        velocityX: -200,
      }),
    ).toBe(8);

    // Short edge flick where horizontal pager consumed translationX === 0
    expect(
      isMissedFeedSwipe(
        { x: SWIPE_EDGE_WIDTH - 4, y: 200, time: 1000 },
        {
          absoluteX: SWIPE_EDGE_WIDTH - 4 + SWIPE_MIN_DISTANCE + 12,
          absoluteY: 204,
          translationX: 0,
          velocityX: 500,
        },
        1120,
      ),
    ).toBe(true);

    // Swipe starting outside edge zone is ignored
    expect(
      isMissedFeedSwipe(
        { x: SWIPE_EDGE_WIDTH + 30, y: 200, time: 1000 },
        {
          absoluteX: SWIPE_EDGE_WIDTH + 60,
          absoluteY: 204,
          translationX: 0,
          velocityX: 500,
        },
        1120,
      ),
    ).toBe(false);
  });

  it('resolves visited screen latch and resets cleanly when resetKey changes', () => {
    expect(resolveHasVisited(false, null, 'user:a')).toBe(false);
    expect(resolveHasVisited(true, null, 'user:a')).toBe(true);
    expect(resolveHasVisited(false, 'user:a', 'user:a')).toBe(true);
    expect(resolveHasVisited(false, 'user:a', 'user:b')).toBe(false);
  });

  it('matches current member case-insensitively and skips home fetch when local avatar exists', () => {
    expect(shouldFetchCurrentMemberForHome('https://www.nodeseek.com/avatar/1.png')).toBe(false);
    expect(shouldFetchCurrentMemberForHome('')).toBe(true);

    const member = { id: 1, username: 'Alice' };
    expect(matchMemberForUsername(member, 'alice')).toBe(member);
    expect(matchMemberForUsername(member, 'bob')).toBeUndefined();
  });
});

describe('moderationSnapshot, tabBarScrollSync & typography cache', () => {
  afterEach(() => {
    syncModerationSnapshot(EMPTY_MODERATION_STATE);
    setTitleFilterSnapshot(compileTitleFilters([]));
  });

  it('filters titles, blocked users, and hidden topics via leaf snapshot module', () => {
    syncModerationSnapshot({
      blockedUsers: [{ username: 'Spammer', blockedAt: 1 }],
      hiddenTopics: [{ id: 404, hiddenAt: 1 }],
      hiddenReplyIds: [],
    });
    setTitleFilterSnapshot(compileTitleFilters([{ pattern: 'AFF推广', createdAt: 1 }]));

    expect(isTopicModeratedSnapshot(1, 'SPAMMER', '普通标题')).toBe(true);
    expect(isTopicModeratedSnapshot(404, 'normal', '普通标题')).toBe(true);
    expect(isTopicModeratedSnapshot(2, 'normal', '超值 AFF推广 活动')).toBe(true);
    expect(isTopicModeratedSnapshot(2, 'normal', '正常技术讨论')).toBe(false);
  });

  it('evaluates NodesList scroll mount state, iOS 26 minimize gate, and memoizes scaled typography', () => {
    expect(
      isNodesListScrollMounted({ isNodesLoading: true, allNodesCount: 0, hasNodesError: false }),
    ).toBe(false);
    expect(
      isNodesListScrollMounted({ isNodesLoading: true, allNodesCount: 12, hasNodesError: false }),
    ).toBe(true);
    expect(supportsTabBarMinimize('ios', '26.0')).toBe(true);
    expect(supportsTabBarMinimize('ios', '18.5')).toBe(false);

    const largeA = getScaledTypography(FONT_SIZE_SCALE.large);
    const largeB = getScaledTypography(FONT_SIZE_SCALE.large);
    expect(largeA).toBe(largeB);
  });

  it('routes internal NodeSeek topic link with #floor hash directly to target floor', () => {
    const pushSpy = jest.spyOn(router, 'push').mockImplementation(() => {});
    try {
      openRichContentLink('https://www.nodeseek.com/post-12345-2#25');
      expect(pushSpy).toHaveBeenCalledWith({
        pathname: '/topic/[id]',
        params: { id: '12345', floor: '25' },
      });
    } finally {
      pushSpy.mockRestore();
    }
  });

  it('resolves Telegram-style profile cover presets for self preference and deterministic peers', () => {
    expect(PROFILE_COVER_PRESETS).toHaveLength(8);
    expect(parseProfileCoverPreference('aurora')).toBe('aurora');
    expect(parseProfileCoverPreference('auto')).toBe('auto');
    expect(parseProfileCoverPreference('invalid-color')).toBe('ocean');

    const selfCustom = resolveProfileCover({
      isSelf: true,
      preference: 'sakura',
      memberId: 1001,
      username: 'alice',
    });
    expect(selfCustom.key).toBe('sakura');
    expect(selfCustom.backgroundImage).toContain('radial-gradient');
    expect(selfCustom.backgroundImage).toContain('linear-gradient');

    // Peer profiles ignore self preference and hash deterministically across the 7 vibrant colors
    const peerA1 = resolveProfileCover({
      isSelf: false,
      preference: 'slate',
      memberId: 31037,
      username: 'Bob',
    });
    const peerA2 = resolvePeerCoverPreset(31037, 'bob');
    expect(peerA1.key).toBe(peerA2.key);
    expect(peerA1.key).not.toBe('slate');

    // Case-insensitive username fallback when memberId is not yet loaded
    const byNameUpper = resolvePeerCoverPreset(undefined, 'NodeSeeker');
    const byNameLower = resolvePeerCoverPreset(undefined, 'nodeseeker');
    expect(byNameUpper.key).toBe(byNameLower.key);
  });
});
