const mockStorage = new Map<string, string>();
const mockNativeResolveAvatarUri = jest.fn();
const mockNativeDropLocalUploadedAvatar = jest.fn().mockResolvedValue(undefined);
const mockRequestNodeSeekJson = jest.fn();

jest.mock('@/store/storage', () => ({
  STORAGE_KEYS: {
    LUCKY_DRAWS: 'ns2_lucky_draws_v1',
    BG_NOTIFICATIONS_ENABLED: 'ns2_bg_notify_enabled',
    LAST_NOTIFIED_UNREAD_COUNT: 'ns2_last_notified_unread_count',
    LAST_NOTIFIED_ID: 'ns2_last_notified_id',
    NOTIFY_QUIET_HOURS_ENABLED: 'ns2_quiet_hours_enabled',
    NOTIFY_QUIET_HOURS_START_MINUTES: 'ns2_quiet_hours_start',
    NOTIFY_QUIET_HOURS_END_MINUTES: 'ns2_quiet_hours_end',
    MEMBER_META_CACHE: 'ns2_member_meta_cache_v1',
  },
  getPrefItem: jest.fn(async (key: string) => mockStorage.get(key) ?? null),
  setPrefItem: jest.fn(async (key: string, val: string) => {
    mockStorage.set(key, val);
  }),
}));

jest.mock('expo-notifications', () => ({
  setNotificationHandler: jest.fn(),
  setBadgeCountAsync: jest.fn().mockResolvedValue(true),
  getPermissionsAsync: jest.fn().mockResolvedValue({ granted: false, canAskAgain: false }),
  requestPermissionsAsync: jest.fn().mockResolvedValue({ granted: false }),
  scheduleNotificationAsync: jest.fn(),
  cancelScheduledNotificationAsync: jest.fn(),
  addNotificationResponseReceivedListener: jest.fn(() => ({ remove: jest.fn() })),
  getLastNotificationResponse: jest.fn(() => null),
  clearLastNotificationResponse: jest.fn(),
  AndroidImportance: { DEFAULT: 3 },
  SchedulableTriggerInputTypes: { DATE: 'date' },
}));

jest.mock('expo-task-manager', () => ({
  isTaskDefined: jest.fn(() => true),
  defineTask: jest.fn(),
  isTaskRegisteredAsync: jest.fn().mockResolvedValue(false),
}));

jest.mock('expo-background-task', () => ({
  registerTaskAsync: jest.fn().mockResolvedValue(undefined),
  unregisterTaskAsync: jest.fn().mockResolvedValue(undefined),
  getStatusAsync: jest.fn().mockResolvedValue(1),
  BackgroundTaskStatus: { Available: 1 },
  BackgroundTaskResult: { Success: 1, Failed: 2 },
}));

jest.mock('@/utils/cookieBridge', () => ({
  canNativeRasterizeSvg: () => false,
  canNativeRenderAnsiTerminal: () => false,
  canNativeResolveAvatar: () => true,
  getCachedNodeSeekCookieHeader: () => 'session=abc',
  getNativeCookieHeader: jest.fn().mockResolvedValue('session=abc'),
  getNodeSeekCookieVersion: () => 1,
  nativeClearAvatarCache: jest.fn().mockResolvedValue(undefined),
  nativeDropLocalUploadedAvatar: (...args: unknown[]) => mockNativeDropLocalUploadedAvatar(...args),
  nativeRasterizeSvgToPngFile: jest.fn(),
  nativeRenderAnsiTerminalToPngFile: jest.fn(),
  nativeResolveAvatarUri: (...args: unknown[]) => mockNativeResolveAvatarUri(...args),
  setCachedNodeSeekCookieHeader: jest.fn(),
  subscribeNodeSeekCookieHeader: () => () => {},
  syncWebViewCookies: jest.fn().mockResolvedValue(undefined),
}));

jest.mock('@/api/client', () => {
  const actual = jest.requireActual('@/api/client');
  return {
    ...actual,
    getWebSession: jest.fn(() => ({
      uid: 888,
      username: 'dododook',
      cookie: 'session=abc',
    })),
    requestNodeSeekJson: (...args: unknown[]) => mockRequestNodeSeekJson(...args),
    requestWeb: jest.fn(),
  };
});

import * as Notifications from 'expo-notifications';

import { NodeSeekApiError } from '@/api/client';
import { parseIsoOrDateToUnixSeconds } from '@/api/parsers';
import { web } from '@/api/web';
import {
  advanceNotificationWatermark,
  checkAndNotifyNewMessagesWithDetail,
  findNewUnreadItemsBeyondWatermark,
  serializeUnreadCountsBaseline,
} from '@/services/backgroundNotifications';
import { recordCachedMemberMeta } from '@/store/memberMetaCache';
import {
  attachReplyFloorToTrackedDraws,
  autoTrackTopicDrawsOnReply,
  computeRecordStatusFromWinners,
  loadLuckyDrawRecords,
  trackLuckyDraw,
  untrackLuckyDraw,
} from '@/store/luckyDrawsStore';
import { emitTabRetap, subscribeTabRetap } from '@/utils/homeTabRetapBus';
import { buildLuckyDrawUrl, parseLuckyDrawUrl } from '@/utils/luckyDrawMarker';
import {
  dropLocalUploadedAvatarForUri,
  getAvatarCacheVersion,
  getCachedResolvedAvatarUri,
  resolveNodeSeekAvatarUri,
} from '@/utils/nodeseekImage';

describe('Review Fixes Batch: Avatar Fallback, Same-Post Multi-Draw Isolation, & 15-Item Member Pagination', () => {
  beforeEach(async () => {
    mockStorage.clear();
    mockNativeResolveAvatarUri.mockReset();
    mockNativeDropLocalUploadedAvatar.mockClear();
    mockRequestNodeSeekJson.mockReset();
    const existing = await loadLuckyDrawRecords();
    for (const r of existing) {
      await untrackLuckyDraw(r.key);
    }
  });

  it('evicts expired local file:// avatar cache and bumps version via dropLocalUploadedAvatarForUri', async () => {
    const remoteUrl = 'https://www.nodeseek.com/avatar/888.png';
    const localFileUri =
      'file:///var/mobile/Containers/Data/Application/UUID/Library/Application%20Support/nodedock-uploaded-avatars/avatar-888-1790000000000.png';

    mockNativeResolveAvatarUri.mockResolvedValueOnce({ kind: 'svg', uri: localFileUri });
    const resolved1 = await resolveNodeSeekAvatarUri(remoteUrl);
    expect(resolved1).toBe(localFileUri);
    expect(getCachedResolvedAvatarUri(remoteUrl)).toBe(localFileUri);

    const prevVersion = getAvatarCacheVersion();
    dropLocalUploadedAvatarForUri(remoteUrl);

    expect(getCachedResolvedAvatarUri(remoteUrl)).toBeUndefined();
    expect(getAvatarCacheVersion()).toBeGreaterThan(prevVersion);
    expect(mockNativeDropLocalUploadedAvatar).toHaveBeenCalledWith(remoteUrl);

    // Next resolve falls back cleanly to online/rasterized avatar without restarting the app
    const fallbackRasterUri =
      'file:///var/mobile/Containers/Data/Application/UUID/Library/Caches/nodedock-avatar-cache/avatar-remote.png';
    mockNativeResolveAvatarUri.mockResolvedValueOnce({ kind: 'svg', uri: fallbackRasterUri });
    const resolved2 = await resolveNodeSeekAvatarUri(remoteUrl);
    expect(resolved2).toBe(fallbackRasterUri);
  });

  it('isolates reply floors across multiple draws in the same post by deadline and startFloor', async () => {
    const postId = 1159001;
    const now = 1_800_000_000_000;

    const expiredDrawUrl = buildLuckyDrawUrl({
      postId,
      drawTimeMs: now - 60_000, // Already ended 1 min ago
      prizeCount: 1,
      startFloor: 1,
    });
    const openRound1Url = buildLuckyDrawUrl({
      postId,
      drawTimeMs: now + 3_600_000, // Open, starts at floor 1
      prizeCount: 2,
      startFloor: 1,
    });
    const openRound2HighFloorUrl = buildLuckyDrawUrl({
      postId,
      drawTimeMs: now + 7_200_000, // Open, but requires floor >= 50
      prizeCount: 1,
      startFloor: 50,
    });

    // Manually pre-track the expired draw & high-floor draw to simulate user viewing the post earlier
    await trackLuckyDraw(parseLuckyDrawUrl(expiredDrawUrl, postId)!);
    await trackLuckyDraw(parseLuckyDrawUrl(openRound2HighFloorUrl, postId)!);

    // User replies at floor #18 at `now`
    const content = `${expiredDrawUrl}\n${openRound1Url}\n${openRound2HighFloorUrl}`;
    await autoTrackTopicDrawsOnReply(postId, {
      content,
      topicTitle: '多轮抽奖测试帖',
      myReplyFloor: 18,
      repliedAtMs: now,
    });

    const recordsAfter18 = await loadLuckyDrawRecords();
    const expiredRec = recordsAfter18.find((r) => r.luckyUrl === expiredDrawUrl);
    const round1Rec = recordsAfter18.find((r) => r.luckyUrl === openRound1Url);
    const round2Rec = recordsAfter18.find((r) => r.luckyUrl === openRound2HighFloorUrl);

    // Floor #18 MUST ONLY attach to openRound1 (open & startFloor <= 18)
    expect(expiredRec?.myReplyFloor).toBeUndefined();
    expect(round1Rec?.myReplyFloor).toBe(18);
    expect(round1Rec?.myReplyFloors).toEqual([18]);
    expect(round2Rec?.myReplyFloor).toBeUndefined();

    // Later user replies again at floor #55 while both open draws are still active
    await attachReplyFloorToTrackedDraws(postId, 55, now + 10_000);
    const recordsAfter55 = await loadLuckyDrawRecords();
    const round1After55 = recordsAfter55.find((r) => r.luckyUrl === openRound1Url);
    const round2After55 = recordsAfter55.find((r) => r.luckyUrl === openRound2HighFloorUrl);

    expect(round1After55?.myReplyFloors).toEqual([18, 55]);
    expect(round2After55?.myReplyFloors).toEqual([55]);

    // Winner status check: if floor #55 in winners belongs to another user (prediction off-by-1), do NOT falsely mark won
    expect(
      computeRecordStatusFromWinners(
        [{ floor: 55, username: 'someone_else', uid: 999 }],
        'dododook',
        round2After55?.myReplyFloors,
      ),
    ).toBe('lost');

    // Non-participated draw (`expiredRec` has no myReplyFloors) stays 'drawn', never triggers 'lost' toast
    expect(
      computeRecordStatusFromWinners(
        [{ floor: 18, username: 'someone_else', uid: 999 }],
        'dododook',
        expiredRec?.myReplyFloors,
      ),
    ).toBe('drawn');
  });

  it('paginates member replies, member topics, and favorite topics using NodeSeek 15-per-page threshold', async () => {
    // 15 comments on page 1 -> hasMore MUST be true
    mockRequestNodeSeekJson.mockResolvedValueOnce({
      success: true,
      comments: Array.from({ length: 15 }, (_, i) => ({
        post_id: 1000 + i,
        title: `帖子 ${i + 1}`,
        floor_id: i + 2,
        text: `回复内容 ${i + 1}`,
      })),
    });
    const page1 = await web.members.replies('dododook', 1);
    expect(page1.items).toHaveLength(15);
    expect(page1.hasMore).toBe(true);

    // 7 comments on page 2 -> hasMore MUST be false
    mockRequestNodeSeekJson.mockResolvedValueOnce({
      success: true,
      comments: Array.from({ length: 7 }, (_, i) => ({
        post_id: 2000 + i,
        title: `帖子二页 ${i + 1}`,
        floor_id: i + 2,
        text: `回复内容二页 ${i + 1}`,
      })),
    });
    const page2 = await web.members.replies('dododook', 2);
    expect(page2.items).toHaveLength(7);
    expect(page2.hasMore).toBe(false);
  });

  it('parses timezone-less NodeSeek timestamps strictly as UTC+8 regardless of device timezone', () => {
    const expectedSec = Math.floor(Date.parse('2026-04-27T13:46:32+08:00') / 1000);
    expect(parseIsoOrDateToUnixSeconds('2026-04-27 13:46:32')).toBe(expectedSec);
    expect(parseIsoOrDateToUnixSeconds('2026/04/27 13:46:32')).toBe(expectedSec);
    // Explicit Z ISO strings continue to parse as UTC
    expect(parseIsoOrDateToUnixSeconds('2026-04-27T05:46:32.000Z')).toBe(expectedSec);
  });

  it('detects new unread reply beyond per-tab watermark even when DM has +200M offset', () => {
    // Previously user had seen DM 210000050 and reply 4500010
    const initialWm = advanceNotificationWatermark('210000050', [
      {
        id: 4_500_010,
        kind: 'reply',
        tab: 'reply',
        isUnread: false,
        actorUsername: 'alice',
        summary: 's',
        created: 100,
        rawText: 'r',
      },
    ]);

    // User reads 1 old item on web and receives 1 new reply (4500011 < 210000050, but > reply watermark 4500010!)
    const fresh = findNewUnreadItemsBeyondWatermark(
      [
        {
          id: 4_500_011,
          kind: 'reply',
          tab: 'reply',
          isUnread: true,
          actorUsername: 'bob',
          summary: 'new reply',
          created: 200,
          rawText: 'new',
        },
        {
          id: 210_000_050,
          kind: 'other',
          tab: 'message',
          isUnread: true,
          actorUsername: 'carol',
          summary: 'old dm',
          created: 150,
          rawText: 'dm',
        },
      ],
      initialWm,
    );

    expect(fresh).toHaveLength(1);
    expect(fresh[0].id).toBe(4_500_011);
    expect(fresh[0].actorUsername).toBe('bob');
  });

  it('throws on notifications.list when all sub-requests fail or on 401/challenge instead of pretending empty', async () => {
    mockRequestNodeSeekJson
      .mockRejectedValueOnce(new Error('network down 1'))
      .mockRejectedValueOnce(new Error('network down 2'))
      .mockRejectedValueOnce(new Error('network down 3'));

    await expect(web.notifications.list(1)).rejects.toThrow('network down 1');

    // Immediate throw on UNAUTHORIZED even if another endpoint returned empty
    mockRequestNodeSeekJson
      .mockResolvedValueOnce({ success: true, data: [] })
      .mockRejectedValueOnce(new NodeSeekApiError('登录已失效', 401, 'UNAUTHORIZED'))
      .mockResolvedValueOnce({ success: true, msgArray: [] });

    await expect(web.notifications.list(1)).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
  });

  it('dispatches tab retap events independently across all 5 root tabs', () => {
    const hits: string[] = [];
    const unsubs = [
      subscribeTabRetap('home', () => hits.push('home')),
      subscribeTabRetap('nodes', () => hits.push('nodes')),
      subscribeTabRetap('notifications', () => hits.push('notifications')),
      subscribeTabRetap('me', () => hits.push('me')),
      subscribeTabRetap('search', () => hits.push('search')),
    ];

    emitTabRetap('nodes');
    emitTabRetap('me');
    emitTabRetap('search');
    expect(hits).toEqual(['nodes', 'me', 'search']);

    for (const unsub of unsubs) unsub();
  });

  it('keeps hasMore=true on member replies when deleted threads shrink a page below 15 items', async () => {
    recordCachedMemberMeta({
      username: 'dododook',
      uid: 888,
      rank: 4,
      nComment: 48,
    });

    // Only 12 items returned on page 1 (3 threads deleted), but page 1 * 15 < 48 -> hasMore MUST be true
    mockRequestNodeSeekJson.mockResolvedValueOnce({
      success: true,
      comments: Array.from({ length: 12 }, (_, i) => ({
        post_id: 3000 + i,
        title: `保留帖 ${i + 1}`,
        floor_id: i + 2,
        text: `内容 ${i + 1}`,
      })),
    });

    const page1 = await web.members.replies('dododook', 1);
    expect(page1.items).toHaveLength(12);
    expect(page1.hasMore).toBe(true);
  });

  it('sends system notification via per-category unread increase even when total stays flat and reply list fails', async () => {
    mockStorage.set('ns2_bg_notify_enabled', '1');
    mockStorage.set('ns2_quiet_hours_enabled', '0');
    // Previous state: 0 replies, 2 DMs (total = 2)
    mockStorage.set(
      'ns2_last_notified_unread_count',
      serializeUnreadCountsBaseline({ reply: 0, atMe: 0, message: 2, total: 2 }),
    );

    // Current state: user read 1 DM (2 -> 1) and received 1 new reply (0 -> 1), total stays 2!
    // Meanwhile reply-to-me/list transiently fails while at-me & message succeed.
    mockRequestNodeSeekJson
      .mockResolvedValueOnce({
        success: true,
        unreadCount: { reply: 1, atMe: 0, message: 1, all: 2 },
      })
      .mockRejectedValueOnce(new Error('transient reply list timeout'))
      .mockResolvedValueOnce({ success: true, data: [] })
      .mockResolvedValueOnce({
        success: true,
        msgArray: [
          {
            max_id: 10050,
            sender_id: 999,
            sender_name: 'carol',
            receiver_id: 888,
            receiver_name: 'dododook',
            content: 'old unread dm',
            viewed: 0,
            created_at: '2026-04-27 12:00:00',
          },
        ],
      });

    const scheduleSpy = Notifications.scheduleNotificationAsync as jest.Mock;
    scheduleSpy.mockClear();
    scheduleSpy.mockResolvedValueOnce('notif-1');

    const outcome = await checkAndNotifyNewMessagesWithDetail('foreground');
    expect(outcome.notified).toBe(true);
    expect(scheduleSpy).toHaveBeenCalledTimes(1);
    expect(scheduleSpy.mock.calls[0][0].content.title).toBe('NodeSeek 新回复提醒');

    // Follow-up poll: reply-to-me/list now recovers while unread counts remain { reply: 1, message: 1 } ->
    // MUST silently sync watermark via pendingWatermarkSync and NOT push a duplicate 2nd notification!
    mockRequestNodeSeekJson
      .mockResolvedValueOnce({
        success: true,
        unreadCount: { reply: 1, atMe: 0, message: 1, all: 2 },
      })
      .mockResolvedValueOnce({
        success: true,
        data: [
          {
            id: 4_500_099,
            commenter_id: 777,
            commenter_name: 'dave',
            post_id: 1150000,
            floor_id: 8,
            title: '测试防重推帖',
            viewed: 0,
            created_at: '2026-04-27 12:05:00',
          },
        ],
      })
      .mockResolvedValueOnce({ success: true, data: [] })
      .mockResolvedValueOnce({
        success: true,
        msgArray: [
          {
            max_id: 10050,
            sender_id: 999,
            sender_name: 'carol',
            receiver_id: 888,
            receiver_name: 'dododook',
            content: 'old unread dm',
            viewed: 0,
            created_at: '2026-04-27 12:00:00',
          },
        ],
      });

    const outcome2 = await checkAndNotifyNewMessagesWithDetail('foreground');
    expect(outcome2.notified).toBe(false);
    expect(scheduleSpy).toHaveBeenCalledTimes(1);
    expect(mockStorage.get('ns2_last_notified_id')).toContain('4500099');
  });

  it('silently migrates legacy single-number watermark without re-pushing old unreads, and never zeroes baseline on malformed unreadCount', async () => {
    mockStorage.set('ns2_bg_notify_enabled', '1');
    mockStorage.set('ns2_quiet_hours_enabled', '0');
    // Legacy v1.0.6 single-number format in storage with 2 existing unreads (1 old reply + 1 old DM)
    mockStorage.set('ns2_last_notified_unread_count', '2');
    mockStorage.set('ns2_last_notified_id', '200010050');

    const scheduleSpy = Notifications.scheduleNotificationAsync as jest.Mock;
    scheduleSpy.mockClear();

    mockRequestNodeSeekJson
      .mockResolvedValueOnce({
        success: true,
        unreadCount: { reply: 1, atMe: 0, message: 1, all: 2 },
      })
      .mockResolvedValueOnce({
        success: true,
        data: [
          {
            id: 4_500_001,
            commenter_id: 701,
            commenter_name: 'old_replier',
            post_id: 1100001,
            floor_id: 3,
            title: '历史未读帖',
            viewed: 0,
            created_at: '2026-04-26 10:00:00',
          },
        ],
      })
      .mockResolvedValueOnce({ success: true, data: [] })
      .mockResolvedValueOnce({
        success: true,
        msgArray: [
          {
            max_id: 10050,
            sender_id: 999,
            sender_name: 'carol',
            receiver_id: 888,
            receiver_name: 'dododook',
            content: 'old unread dm',
            viewed: 0,
            created_at: '2026-04-26 09:00:00',
          },
        ],
      });

    const migratedOutcome = await checkAndNotifyNewMessagesWithDetail('foreground');
    expect(migratedOutcome.notified).toBe(false);
    expect(scheduleSpy).not.toHaveBeenCalled();
    expect(mockStorage.get('ns2_last_notified_id')).toContain('"reply":4500001');

    // Now simulate malformed {} response on unread-count + failed balance HTML -> baseline MUST stay 2, NOT reset to 0!
    mockRequestNodeSeekJson.mockResolvedValueOnce({});
    const savedBaselineBeforeError = mockStorage.get('ns2_last_notified_unread_count');
    const errorOutcome = await checkAndNotifyNewMessagesWithDetail('foreground');
    expect(errorOutcome.notified).toBe(false);
    expect(mockStorage.get('ns2_last_notified_unread_count')).toBe(savedBaselineBeforeError);

    // Also verify single sub-list failure in web.notifications.list throws instead of returning empty tab
    mockRequestNodeSeekJson
      .mockRejectedValueOnce(new Error('reply list 502'))
      .mockResolvedValueOnce({ success: true, data: [] })
      .mockResolvedValueOnce({ success: true, msgArray: [] });
    await expect(web.notifications.list(1)).rejects.toThrow('reply list 502');
  });
});
