import AsyncStorage from '@react-native-async-storage/async-storage';
import { onlineManager, QueryClient } from '@tanstack/react-query';
import * as Notifications from 'expo-notifications';
import * as WebBrowser from 'expo-web-browser';
import { Platform } from 'react-native';

import * as apiClient from '@/api/client';
import { configureApiClient, NodeSeekApiError } from '@/api/client';
import { fetchRemoteHotList, resetHotListCacheForTests } from '@/api/hotList';
import { decodeHtmlEntities, stripHtml } from '@/api/parsers';
import { queryKeys } from '@/api/queryKeys';
import { prepareFreshTopicOpen, replyOptions } from '@/api/readingQueries';
import { invalidatePostPageCache, web } from '@/api/web';
import {
  extractMarkdownImageUris,
  htmlToMarkdown,
  prepareMarkdownSource,
} from '@/components/rich-content/parser';
import {
  checkAndNotifyNewMessagesWithDetail,
  clearNotificationTrackingState,
} from '@/services/backgroundNotifications';
import { runKeywordAlertCheck } from '@/services/keywordAlertCheck';
import { prepareLocalImageFile } from '@/services/imageSaving';
import { getDevicePrefs, loadDevicePrefs, setHolidayEffects } from '@/store/devicePrefs';
import {
  addKeywordAlertKeyword,
  getKeywordAlertSettings,
  loadKeywordAlertSettings,
} from '@/store/keywordAlerts';
import {
  __resetLuckyDrawsStoreForTests,
  checkAndSaveLuckyDrawResult,
  loadLuckyDrawRecords,
  subscribeLuckyDrawRecords,
  trackLuckyDraw,
  type LuckyDrawRecord,
} from '@/store/luckyDrawsStore';
import { STORAGE_KEYS } from '@/store/storage';
import { extractReportUrlFromAnsi } from '@/utils/ansiTerminal';
import { openExternalUrl, setRuntimeExternalLinkMode } from '@/utils/externalLink';
import { parseLuckyDrawUrl } from '@/utils/luckyDrawMarker';
import * as nodeseekImage from '@/utils/nodeseekImage';
import { sleep } from '@/utils/rateGate';
import { buildReplyQuotesMap, extractReplyMentions } from '@/utils/replyQuotes';
import {
  buildReplyThreadRows,
  extractLeadingMention,
  stripLeadingQuoteForNestedReply,
} from '@/utils/replyThreading';

import { loadFixture } from './helpers/loadFixture';

const mockQueryLuckyDrawResult = jest.fn();
const mockNativeOpenUniversalLink = jest.fn<Promise<boolean>, [string]>();

jest.mock('@/utils/cookieBridge', () => ({
  ...jest.requireActual('@/utils/cookieBridge'),
  nativeOpenUniversalLink: (url: string) => mockNativeOpenUniversalLink(url),
}));

jest.mock('@/api', () => ({
  ...jest.requireActual('@/api/parsers'),
  ...jest.requireActual('@/api/config'),
}));

jest.mock('@/services/luckyDrawQuery', () => ({
  queryLuckyDrawResult: (...args: unknown[]) => mockQueryLuckyDrawResult(...args),
}));

jest.mock('@/widgets/syncHotTopicsWidget', () => ({
  syncHotTopicsToWidget: jest.fn(),
}));

jest.mock('@/widgets/syncNodeTopicsWidget', () => ({
  syncNodeTopicsToWidget: jest.fn(),
}));

jest.mock('expo-notifications', () => ({
  SchedulableTriggerInputTypes: { DATE: 'date' },
  setNotificationHandler: jest.fn(),
  getPermissionsAsync: jest.fn().mockResolvedValue({ granted: true, status: 'granted' }),
  requestPermissionsAsync: jest.fn().mockResolvedValue({ granted: true, status: 'granted' }),
  scheduleNotificationAsync: jest.fn().mockResolvedValue('notif-id-1'),
  cancelScheduledNotificationAsync: jest.fn().mockResolvedValue(undefined),
  setBadgeCountAsync: jest.fn().mockResolvedValue(true),
  setNotificationChannelAsync: jest.fn().mockResolvedValue(null),
  AndroidImportance: { DEFAULT: 3 },
}));

jest.mock('expo-web-browser', () => ({
  WebBrowserPresentationStyle: { PAGE_SHEET: 'pageSheet' },
  openBrowserAsync: jest.fn().mockResolvedValue({ type: 'cancel' }),
}));

jest.mock('expo-task-manager', () => ({
  isTaskDefined: jest.fn(() => true),
  defineTask: jest.fn(),
  isTaskRegisteredAsync: jest.fn().mockResolvedValue(false),
}));

jest.mock('expo-background-task', () => ({
  BackgroundTaskResult: { Success: 1, Failed: 2 },
  BackgroundTaskStatus: { Available: 2 },
  getStatusAsync: jest.fn().mockResolvedValue(2),
  registerTaskAsync: jest.fn(),
  unregisterTaskAsync: jest.fn(),
}));

describe('P0/P1 Audit Fixes Regression Suite', () => {
  beforeEach(async () => {
    await AsyncStorage.clear();
    __resetLuckyDrawsStoreForTests();
    resetHotListCacheForTests();
    invalidatePostPageCache();
    configureApiClient({ webSession: null, csrfToken: null });
    mockQueryLuckyDrawResult.mockReset();
    mockNativeOpenUniversalLink.mockReset().mockResolvedValue(false);
    jest.clearAllMocks();
  });

  describe('P0-1: luckyDrawsStore cold-start hydration & async snapshot race', () => {
    const sampleUrl =
      'https://www.nodeseek.com/lucky?post=888001&time=1898280298000&count=2&start=1&duplicate=false&mode=view';

    it('loads persisted records even when useLuckyDrawRecords subscribes before loadLuckyDrawRecords', async () => {
      const stored: LuckyDrawRecord[] = [
        {
          key: '888001:1898280298000:2:1:0',
          postId: 888001,
          topicTitle: '重启后仍应保留的抽奖',
          luckyUrl: sampleUrl,
          drawTimeMs: 1898280298000,
          prizeCount: 2,
          startFloor: 1,
          allowDuplicate: false,
          myReplyFloor: 5,
          myReplyFloors: [5],
          status: 'waiting',
          createdAt: 1700000000000,
        },
      ];
      await AsyncStorage.setItem(STORAGE_KEYS.LUCKY_DRAWS, JSON.stringify(stored));

      let emittedCount = 0;
      const unsubscribe = subscribeLuckyDrawRecords(() => {
        emittedCount += 1;
      });

      const loaded = await loadLuckyDrawRecords();
      expect(loaded).toHaveLength(1);
      expect(loaded[0]?.topicTitle).toBe('重启后仍应保留的抽奖');
      expect(emittedCount).toBeGreaterThanOrEqual(1);

      unsubscribe();
    });

    it('does not overwrite winner status updated while trackLuckyDraw awaits notification scheduling', async () => {
      const draw = parseLuckyDrawUrl(sampleUrl)!;
      let resolvePerm!: (val: { granted: boolean; status: string }) => void;
      (Notifications.getPermissionsAsync as jest.Mock).mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolvePerm = resolve;
          }),
      );

      mockQueryLuckyDrawResult.mockResolvedValueOnce({
        status: 'drawn',
        winners: [{ floor: 8, username: 'alice', uid: 1 }],
        summaryText: '已开奖',
        checkedAt: 1700000050000,
      });

      const trackPromise = trackLuckyDraw(draw, {
        topicTitle: '并发抽奖帖',
        myReplyFloor: 8,
        scheduleNotification: true,
      });

      // Wait a microtask so trackLuckyDraw reaches getPermissionsAsync
      await new Promise((r) => setTimeout(r, 10));

      // Draw result check completes while permission prompt is open
      await checkAndSaveLuckyDrawResult(draw, {
        activeUsername: 'alice',
        persistIfUntracked: true,
      });

      resolvePerm({ granted: true, status: 'granted' });
      const { record } = await trackPromise;

      expect(record.status).toBe('won');
      expect(record.winners).toEqual([{ floor: 8, username: 'alice', uid: 1 }]);
      expect(record.myReplyFloors).toEqual([8]);
    });
  });

  describe('P0-2 & P1-9: HTML entity bounds & rich-content parser fixes', () => {
    it('does not throw RangeError on out-of-range numeric HTML entities or surrogate codepoints', () => {
      expect(() => decodeHtmlEntities('越界 &#99999999; &#x110000; &#0; &#xd800;')).not.toThrow();
      expect(decodeHtmlEntities('正常 &#127881; 越界 &#99999999;')).toBe(
        '正常 🎉 越界 &#99999999;',
      );
      expect(stripHtml('<p>标题 &#x9999999;</p>')).toBe('标题 &#x9999999;');
    });

    it('does not throw RangeError on out-of-range data-ansicode spans', () => {
      const badAnsi =
        '<pre><code class="language-ansi"><span data-ansicode="99999999"></span>OK</code></pre>';
      expect(() => htmlToMarkdown(badAnsi)).not.toThrow();
      expect(htmlToMarkdown(badAnsi)).toContain('OK');
    });

    it('preserves link destinations inside HTML table cells', () => {
      const tableHtml = `
        <table>
          <tr><th>套餐</th><th>购买</th></tr>
          <tr><td>HK Pro</td><td><a href="https://example.com/buy?id=1">立即订购</a></td></tr>
        </table>
      `;
      const md = htmlToMarkdown(tableHtml);
      expect(md).toContain('[立即订购](<https://example.com/buy?id=1>)');
      expect(md).not.toContain('[立即订购]()');
    });

    it('preserves both image and caption text inside <a><img>文字</a> without leaking stash tokens', () => {
      const html =
        '<p><a href="https://example.com/detail"><img src="https://cdn.example.com/cover.png" alt="封面">查看详情</a></p>';
      const md = prepareMarkdownSource('', html);
      expect(md).not.toContain('MD_TOKEN');
      expect(md).toContain('https://cdn.example.com/cover.png');
      expect(md).toContain('[查看详情](<https://example.com/detail>)');
    });

    it('percent-encodes parentheses and spaces in Markdown image URLs', () => {
      const html = '<p><img src="https://cdn.example.com/my photo (1).png" alt="测试图"></p>';
      const md = prepareMarkdownSource('', html);
      expect(md).toContain('![测试图](https://cdn.example.com/my%20photo%20%281%29.png)');
      expect(extractMarkdownImageUris(md)).toEqual([
        'https://cdn.example.com/my%20photo%20%281%29.png',
      ]);
    });
  });

  describe('P1-12: @mention extraction with ASCII punctuation', () => {
    it('excludes trailing ASCII commas, colons, and periods from @mentions for quotes and threading', () => {
      expect(extractReplyMentions({ content: '@alice, 你好！ @bob: 同意 @charlie.' })).toEqual([
        { username: 'alice', floorHint: undefined },
        { username: 'bob', floorHint: undefined },
        { username: 'charlie', floorHint: undefined },
      ]);

      expect(extractLeadingMention({ content: '@alice, 说的很对' })).toEqual({
        username: 'alice',
        floor: undefined,
      });

      const replies = [
        {
          id: 1,
          floor: 1,
          content: '一楼发言',
          created: 1700000000,
          member: { id: 10, username: 'alice' },
        },
        {
          id: 2,
          floor: 2,
          content: '@alice, 我来回复你',
          created: 1700000010,
          member: { id: 11, username: 'bob' },
        },
      ];
      const quotesMap = buildReplyQuotesMap(replies);
      expect(quotesMap.get(2)?.[0]?.reply.id).toBe(1);

      const threaded = buildReplyThreadRows(replies);
      expect(threaded.rows[1]?.parentReplyId).toBe(1);
      expect(stripLeadingQuoteForNestedReply({ content: '@alice, 我来回复你' }).content).toBe(
        '我来回复你',
      );
    });
  });

  describe('P0-3: prepareFreshTopicOpen removes actual topicReplies query keys', () => {
    it('clears cached topicReplies queries across authed/anon and anchorPage variants', () => {
      const client = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity } } });
      const scope = { isAuthenticated: true, accountKey: 'user:alice' };
      const page1Key = replyOptions(12345, scope, 1).queryKey;
      const anchorKey = replyOptions(12345, scope, 4).queryKey;

      client.setQueryData(page1Key, { pages: [], pageParams: [] });
      client.setQueryData(anchorKey, { pages: [], pageParams: [] });
      expect(client.getQueryData(page1Key)).toBeDefined();
      expect(client.getQueryData(anchorKey)).toBeDefined();
      expect(queryKeys.topicRepliesAll(12345)).toEqual(['ns2', 'topic', 12345, 'replies']);

      // Simulate offline so prepareFreshTopicOpen only performs cache invalidation without network prefetch
      const spy = jest.spyOn(onlineManager, 'isOnline').mockReturnValue(false);
      try {
        prepareFreshTopicOpen(client, 12345, scope, 35);
      } finally {
        spy.mockRestore();
      }

      expect(client.getQueryData(page1Key)).toBeUndefined();
      expect(client.getQueryData(anchorKey)).toBeUndefined();
      client.clear();
    });
  });

  describe('P0-4: fetchRemoteHotList internal timeout vs external abort', () => {
    it('throws non-AbortError on internal timeout so hotList can fall back, while preserving external AbortError', async () => {
      jest.useFakeTimers();
      try {
        const hangingFetch: typeof fetch = ((_url: RequestInfo | URL, init?: RequestInit) =>
          new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () => {
              const err = new Error('The operation was aborted.');
              err.name = 'AbortError';
              reject(err);
            });
          })) as typeof fetch;

        const timeoutPromise = fetchRemoteHotList('daily', { customFetch: hangingFetch });
        let caughtErr: unknown = null;
        const done = timeoutPromise.catch((err) => {
          caughtErr = err;
        });
        await jest.advanceTimersByTimeAsync(7_000);
        await done;
        expect(caughtErr).toBeInstanceOf(Error);
        expect((caughtErr as Error).name).not.toBe('AbortError');
        expect((caughtErr as Error).message).toMatch(/timed out/i);

        const externalController = new AbortController();
        const abortedPromise = fetchRemoteHotList('realtime', {
          customFetch: hangingFetch,
          signal: externalController.signal,
        });
        externalController.abort();
        await expect(abortedPromise).rejects.toMatchObject({ name: 'AbortError' });
      } finally {
        jest.useRealTimers();
      }
    });
  });

  describe('P0-5 & P1-13: Shared postPageCache AbortSignal isolation & category RSS filtering', () => {
    it('keeps concurrent postPageCache consumers alive when the first caller aborts, and prevents cross-category RSS leakage', async () => {
      const requestWebSpy = jest.spyOn(apiClient, 'requestWeb');
      const requestRssSpy = jest.spyOn(apiClient, 'requestNodeSeekRss');

      try {
        let resolveHtml!: (html: string) => void;
        requestWebSpy.mockImplementationOnce(
          () =>
            new Promise<string>((resolve) => {
              resolveHtml = resolve;
            }),
        );

        const controllerA = new AbortController();
        const controllerB = new AbortController();

        const detailPromise = web.topics.detail(500001, controllerA.signal);
        const repliesPromise = web.topics.replies(500001, 1, controllerB.signal);

        controllerA.abort();
        await expect(detailPromise).rejects.toMatchObject({ name: 'AbortError' });

        resolveHtml(loadFixture('post-page-1.html'));
        const replies = await repliesPromise;
        expect(replies.items).toHaveLength(2);

        // Category RSS fallback when no items match 'review' in rss.xml -> returns empty list, NOT 'trade'/'daily' items
        invalidatePostPageCache();
        requestWebSpy.mockRejectedValueOnce(
          new NodeSeekApiError('安全验证', 403, 'CHALLENGE_REQUIRED'),
        );
        requestRssSpy.mockResolvedValueOnce(loadFixture('rss.xml'));

        const reviewFallback = await web.topics.list('review', 1);
        expect(reviewFallback.source).toBe('rss');
        expect(reviewFallback.items).toEqual([]);
      } finally {
        requestWebSpy.mockRestore();
        requestRssSpy.mockRestore();
      }
    });
  });

  describe('P1-7 & P1-8: Notification check mutex & background keyword session protection', () => {
    it('deduplicates concurrent checkAndNotifyNewMessagesWithDetail calls so notification schedules once', async () => {
      await clearNotificationTrackingState();
      await AsyncStorage.setItem(STORAGE_KEYS.BG_NOTIFICATIONS_ENABLED, '1');
      await AsyncStorage.setItem(
        STORAGE_KEYS.LAST_NOTIFIED_UNREAD_COUNT,
        JSON.stringify({ reply: 0, atMe: 0, message: 0, total: 0 }),
      );
      await AsyncStorage.setItem(
        STORAGE_KEYS.LAST_NOTIFIED_ID,
        JSON.stringify({ reply: 100, atMe: 0, message: 0 }),
      );

      configureApiClient({
        webSession: { username: 'alice', uid: 1, loggedInAt: Date.now() },
      });

      const unreadSpy = jest
        .spyOn(web.notifications, 'unreadCount')
        .mockImplementation(async () => {
          await new Promise((r) => setTimeout(r, 25));
          return { reply: 1, atMe: 0, message: 0, total: 1 };
        });
      const listSpy = jest.spyOn(web.notifications, 'list').mockResolvedValue({
        items: [
          {
            id: 105,
            kind: 'reply',
            tab: 'reply',
            isUnread: true,
            actorUsername: 'bob',
            topicId: 999,
            topicTitle: '测试并发通知',
            summary: '回复了你的主题',
            created: 1700000000,
            rawText: '回复了你的主题',
          },
        ],
        page: 1,
        hasMore: false,
        source: 'web',
      });

      try {
        const [r1, r2] = await Promise.all([
          checkAndNotifyNewMessagesWithDetail('foreground'),
          checkAndNotifyNewMessagesWithDetail('background'),
        ]);
        expect(r1.notified).toBe(true);
        expect(r2.notified).toBe(true);
        expect(Notifications.scheduleNotificationAsync).toHaveBeenCalledTimes(1);
      } finally {
        unreadSpy.mockRestore();
        listSpy.mockRestore();
      }
    });

    it('skips background hydrate callback in runKeywordAlertCheck when an active session is already in memory', async () => {
      await AsyncStorage.setItem(STORAGE_KEYS.KEYWORD_ALERT_ENABLED, '1');
      await AsyncStorage.setItem(STORAGE_KEYS.KEYWORD_ALERT_KEYWORDS, JSON.stringify(['vps']));

      configureApiClient({
        webSession: {
          username: 'live_user',
          uid: 42,
          csrfToken: 'fresh_csrf_token',
          loggedInAt: Date.now(),
        },
      });

      const hydrateSpy = jest.fn();
      const listSpy = jest
        .spyOn(web.topics, 'list')
        .mockResolvedValueOnce({ items: [], page: 1, hasMore: false, source: 'web' });

      try {
        await runKeywordAlertCheck(
          {
            source: 'background',
            hydrate: hydrateSpy,
          },
          true,
        );
        expect(hydrateSpy).not.toHaveBeenCalled();
      } finally {
        listSpy.mockRestore();
      }
    });
  });

  describe('Universal Links (GitHub / native apps) & P2 Fixes', () => {
    it('preflights iOS Universal Links before falling back to SFSafariViewController in in_app mode', async () => {
      setRuntimeExternalLinkMode('in_app');
      const originalOS = Platform.OS;
      Object.defineProperty(Platform, 'OS', { value: 'ios', configurable: true });

      try {
        // 1. GitHub link when GitHub App handles Universal Link -> opens native app directly, skips WebBrowser
        mockNativeOpenUniversalLink.mockResolvedValueOnce(true);
        await openExternalUrl('https://github.com/facebook/react-native');
        expect(mockNativeOpenUniversalLink).toHaveBeenCalledWith(
          'https://github.com/facebook/react-native',
        );
        expect(WebBrowser.openBrowserAsync).not.toHaveBeenCalled();

        // 2. Ordinary web link with no Universal Link handler -> falls back to SFSafariViewController
        mockNativeOpenUniversalLink.mockResolvedValueOnce(false);
        await openExternalUrl('https://example.com/article');
        expect(mockNativeOpenUniversalLink).toHaveBeenCalledWith('https://example.com/article');
        expect(WebBrowser.openBrowserAsync).toHaveBeenCalledTimes(1);
      } finally {
        Object.defineProperty(Platform, 'OS', { value: originalOS, configurable: true });
      }
    });

    it('rejects sleep() immediately when AbortSignal is already aborted', async () => {
      const controller = new AbortController();
      controller.abort();
      const started = Date.now();
      await expect(sleep(5_000, controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
      expect(Date.now() - started).toBeLessThan(200);
    });

    it('serializes concurrent addKeywordAlertKeyword calls without losing entries', async () => {
      await loadKeywordAlertSettings();
      const [e1, e2] = await Promise.all([
        addKeywordAlertKeyword('github'),
        addKeywordAlertKeyword('telegram'),
      ]);
      expect(e1).toBeNull();
      expect(e2).toBeNull();
      expect(getKeywordAlertSettings().keywords).toEqual(
        expect.arrayContaining(['github', 'telegram']),
      );
    });

    it('throws explicit error when SVG rasterization fails instead of saving raw SVG as .jpg', async () => {
      const svgRasterSpy = jest
        .spyOn(nodeseekImage, 'ensureRasterizedSvgUri')
        .mockResolvedValueOnce(null);
      try {
        await expect(
          prepareLocalImageFile('https://Report.Check.Place/ip/ABC.svg'),
        ).rejects.toThrow(/SVG/);
      } finally {
        svgRasterSpy.mockRestore();
      }
    });

    it('preserves early devicePrefs updates without crashing', async () => {
      setHolidayEffects(false);
      await loadDevicePrefs();
      expect(getDevicePrefs().holidayEffects).toBe(false);
    });

    it('strips HTML comments inside SVG <style> blocks and extracts nodequality.org / tcpquality.org report links', () => {
      const normalized = nodeseekImage.normalizeSvgMarkup(
        '<svg width="74ch" height="10em"><style>tspan { fill: #bbbbbb; } <!-- Background ANSI colors --> .ba1 { fill: #bb0000; }</style></svg>',
      );
      expect(normalized).not.toContain('<!--');
      expect(normalized).toContain('tspan { fill: #bbbbbb; }');
      expect(normalized).toContain('.ba1 { fill: #bb0000; }');

      expect(
        extractReportUrlFromAnsi('\u001b[3m报告链接：https://nodequality.org/r/abc123\u001b[0m'),
      ).toBe('https://nodequality.org/r/abc123');
      expect(extractReportUrlFromAnsi('https://tcpquality.org/r/xyz987.svg')).toBe(
        'https://tcpquality.org/r/xyz987.svg',
      );
    });
  });
});
