import AsyncStorage from '@react-native-async-storage/async-storage';

import { runKeywordAlertCheck } from '@/services/keywordAlertCheck';
import { trySilentCloudflareVerify, withoutSilentVerify } from '@/services/cloudflareSilentVerify';
import { STORAGE_KEYS } from '@/store/storage';

const mockList = jest.fn();
const mockSchedule = jest.fn();

jest.mock('@/api/web', () => ({
  web: { topics: { list: (...args: unknown[]) => mockList(...args) } },
}));
jest.mock('expo-notifications', () => ({
  scheduleNotificationAsync: (...args: unknown[]) => mockSchedule(...args),
}));
jest.mock('@/store/moderationSnapshot', () => ({
  loadModerationSnapshot: async () => ({
    blockedUsers: new Set(['blocked']),
    hiddenTopicIds: new Set<number>(),
  }),
}));

function page(items: { id: number; title: string; user?: string }[], source = 'web') {
  return {
    source,
    items: items.map((item) => ({
      id: item.id,
      title: item.title,
      node: { name: 'daily' },
      member: { username: item.user ?? 'someone' },
    })),
  };
}

async function seedSettings() {
  await AsyncStorage.setItem(STORAGE_KEYS.KEYWORD_ALERT_ENABLED, '1');
  await AsyncStorage.setItem(STORAGE_KEYS.KEYWORD_ALERT_KEYWORDS, JSON.stringify(['nas']));
}

const options = { source: 'foreground' as const, accountKey: 'guest' };

beforeEach(async () => {
  await AsyncStorage.clear();
  mockList.mockReset();
  mockSchedule.mockReset();
});

describe('runKeywordAlertCheck', () => {
  it('开关关闭时不请求', async () => {
    await expect(runKeywordAlertCheck(options)).resolves.toBe(false);
    expect(mockList).not.toHaveBeenCalled();
  });

  it('第一次只记录基线，之后只通知更新的命中帖子，且不重复', async () => {
    await seedSettings();
    mockList.mockResolvedValueOnce(page([{ id: 10, title: '出 NAS' }]));
    await expect(runKeywordAlertCheck(options, true)).resolves.toBe(false);
    expect(mockSchedule).not.toHaveBeenCalled();
    expect(await AsyncStorage.getItem(STORAGE_KEYS.KEYWORD_ALERT_LAST_TOPIC_ID)).toBe('10');

    mockList.mockResolvedValueOnce(
      page([
        { id: 12, title: '收 nas' },
        { id: 11, title: '无关' },
        { id: 10, title: '出 NAS' },
      ]),
    );
    await expect(runKeywordAlertCheck(options, true)).resolves.toBe(true);
    expect(mockSchedule).toHaveBeenCalledTimes(1);
    const content = mockSchedule.mock.calls[0][0].content;
    expect(content.title).toBe('关键词提醒：nas');
    expect(content.body).toBe('收 nas');
    expect(content.data.route).toBe('/topic/12');

    // 同样的列表再来一次：没有比 12 更新的帖子，不会重复通知
    mockList.mockResolvedValueOnce(page([{ id: 12, title: '收 nas' }]));
    await expect(runKeywordAlertCheck(options, true)).resolves.toBe(false);
    expect(mockSchedule).toHaveBeenCalledTimes(1);
  });

  it('屏蔽用户的帖子不通知', async () => {
    await seedSettings();
    await AsyncStorage.setItem(STORAGE_KEYS.KEYWORD_ALERT_LAST_TOPIC_ID, '10');
    mockList.mockResolvedValueOnce(
      page([
        { id: 11, title: '出 NAS', user: 'Blocked' },
        { id: 10, title: '旧帖' },
      ]),
    );
    await expect(runKeywordAlertCheck(options, true)).resolves.toBe(false);
    expect(mockSchedule).not.toHaveBeenCalled();
  });

  it('两次检查间隔不足 5 分钟时跳过（前台和后台共用记录）', async () => {
    await seedSettings();
    await AsyncStorage.setItem(STORAGE_KEYS.KEYWORD_ALERT_LAST_CHECK_AT, String(Date.now()));
    await expect(runKeywordAlertCheck(options)).resolves.toBe(false);
    expect(mockList).not.toHaveBeenCalled();
  });

  it('请求失败时静默跳过，不推进记录', async () => {
    await seedSettings();
    await AsyncStorage.setItem(STORAGE_KEYS.KEYWORD_ALERT_LAST_TOPIC_ID, '10');
    mockList.mockRejectedValueOnce(new Error('RATE_LIMITED'));
    await expect(runKeywordAlertCheck(options, true)).resolves.toBe(false);
    expect(mockSchedule).not.toHaveBeenCalled();
    expect(await AsyncStorage.getItem(STORAGE_KEYS.KEYWORD_ALERT_LAST_TOPIC_ID)).toBe('10');
  });

  it('RSS 兜底：版块范围为全部时照常检查，且不翻页补拉', async () => {
    await seedSettings();
    await AsyncStorage.setItem(STORAGE_KEYS.KEYWORD_ALERT_LAST_TOPIC_ID, '10');
    mockList.mockResolvedValueOnce(page([{ id: 99, title: 'NAS' }], 'rss'));
    await expect(runKeywordAlertCheck(options, true)).resolves.toBe(true);
    expect(mockList).toHaveBeenCalledTimes(1);
    expect(mockSchedule.mock.calls[0][0].content.data.route).toBe('/topic/99');
  });

  it('RSS 兜底：指定了版块范围时跳过（RSS 没有版块信息），不推进记录', async () => {
    await seedSettings();
    await AsyncStorage.setItem(STORAGE_KEYS.KEYWORD_ALERT_NODES, JSON.stringify(['daily']));
    await AsyncStorage.setItem(STORAGE_KEYS.KEYWORD_ALERT_LAST_TOPIC_ID, '10');
    mockList.mockResolvedValueOnce(page([{ id: 99, title: 'NAS' }], 'rss'));
    await expect(runKeywordAlertCheck(options, true)).resolves.toBe(false);
    expect(mockSchedule).not.toHaveBeenCalled();
    expect(await AsyncStorage.getItem(STORAGE_KEYS.KEYWORD_ALERT_LAST_TOPIC_ID)).toBe('10');
  });

  it('第一页没接上上次的位置时补拉后面的页（最多两页）', async () => {
    await seedSettings();
    await AsyncStorage.setItem(STORAGE_KEYS.KEYWORD_ALERT_LAST_TOPIC_ID, '10');
    mockList
      .mockResolvedValueOnce(
        page([
          { id: 14, title: '无关' },
          { id: 13, title: '无关' },
        ]),
      )
      .mockResolvedValueOnce(
        page([
          { id: 12, title: '无关' },
          { id: 11, title: '出 NAS' },
        ]),
      )
      .mockResolvedValueOnce(page([{ id: 10, title: '旧帖' }]));
    await expect(runKeywordAlertCheck(options, true)).resolves.toBe(true);
    expect(mockList).toHaveBeenCalledTimes(3);
    expect(mockList.mock.calls.map((c) => c[1])).toEqual([1, 2, 3]);
    expect(mockSchedule.mock.calls[0][0].content.data.route).toBe('/topic/11');
    expect(await AsyncStorage.getItem(STORAGE_KEYS.KEYWORD_ALERT_LAST_TOPIC_ID)).toBe('14');
  });

  it('免打扰时段内不通知，也不推进记录，时段结束后再通知', async () => {
    await seedSettings();
    await AsyncStorage.setItem(STORAGE_KEYS.KEYWORD_ALERT_LAST_TOPIC_ID, '10');
    mockList.mockResolvedValue(
      page([
        { id: 11, title: '出 NAS' },
        { id: 10, title: '旧帖' },
      ]),
    );
    await expect(
      runKeywordAlertCheck({ ...options, isQuietHours: async () => true }, true),
    ).resolves.toBe(false);
    expect(await AsyncStorage.getItem(STORAGE_KEYS.KEYWORD_ALERT_LAST_TOPIC_ID)).toBe('10');
    await expect(
      runKeywordAlertCheck({ ...options, isQuietHours: async () => false }, true),
    ).resolves.toBe(true);
  });

  it('检查期间不会触发静默 Cloudflare 验证', async () => {
    await expect(withoutSilentVerify(() => trySilentCloudflareVerify('test'))).resolves.toBe(false);
  });
});
