import {
  cleanNodeSeekContentHtml,
  cleanNodeSeekMarkdown,
  decodeHtmlEntities,
  detectNotificationKind,
  parseBalanceFromHtml,
  parseIsoOrDateToUnixSeconds,
  parseMessageFromHtml,
  parseNodeSeekPostListHtml,
  parseNodeSeekPostPageHtml,
  parseNodeSeekRssXml,
  parseNodeSeekTempScript,
  parseNotification,
  parseWebUserFromHtml,
  replaceNodeSeekStickerTokens,
  resolveNodeSeekStickerTokenUrl,
  stripHtml,
} from '@/api/parsers';

import { loadFixture } from './helpers/loadFixture';

const HOST = 'https://www.nodeseek.com';

describe('基础文本工具', () => {
  it('decodeHtmlEntities 解码命名与数字实体', () => {
    expect(decodeHtmlEntities('&amp;&lt;&gt;&quot;&#39;&nbsp;&#20013;&#x6587;')).toBe(
      '&<>"\' 中文',
    );
  });

  it('stripHtml 去标签、保留换行并清理 ANSI 控制符', () => {
    expect(stripHtml('<p>第一行</p><p>第二<br>行</p>')).toBe('第一行\n第二\n行');
    expect(stripHtml('\u001b[36m彩色\u001b[0m')).toBe('彩色');
    expect(stripHtml(null)).toBe('');
  });

  it('parseIsoOrDateToUnixSeconds 把无时区的日期按北京时间处理', () => {
    expect(parseIsoOrDateToUnixSeconds('2026-12-14 16:00')).toBe(Date.UTC(2026, 11, 14, 8) / 1000);
  });

  it('parseIsoOrDateToUnixSeconds 支持 ISO、北京时间字符串与相对时间', () => {
    expect(parseIsoOrDateToUnixSeconds('2026-12-14T08:00:00.000Z')).toBe(
      Date.UTC(2026, 11, 14, 8) / 1000,
    );
    const now = Math.floor(Date.now() / 1000);
    expect(Math.abs(parseIsoOrDateToUnixSeconds('2h ago') - (now - 7200))).toBeLessThanOrEqual(2);
    expect(parseIsoOrDateToUnixSeconds('', 42)).toBe(42);
  });
});

describe('表情与正文清洗', () => {
  it('resolveNodeSeekStickerTokenUrl 识别各表情包前缀', () => {
    expect(resolveNodeSeekStickerTokenUrl('ac01')).toBe(`${HOST}/static/image/sticker/ac/01.png`);
    expect(resolveNodeSeekStickerTokenUrl('yct010')).toBe(
      `${HOST}/static/image/sticker/yct/010.gif`,
    );
    expect(resolveNodeSeekStickerTokenUrl('xhj001')).toBe(
      `${HOST}/static/image/sticker/xhj/001.png`,
    );
    expect(resolveNodeSeekStickerTokenUrl('xhj004')).toBe(
      `${HOST}/static/image/sticker/xhj/004.gif`,
    );
    expect(resolveNodeSeekStickerTokenUrl('unknown99')).toBeNull();
  });

  it('replaceNodeSeekStickerTokens 不替换代码块里的表情代码', () => {
    const md = '你好 :ac01: \`:ac02:\`';
    expect(replaceNodeSeekStickerTokens(md)).toBe(
      `你好 ![ac01](${HOST}/static/image/sticker/ac/01.png) \`:ac02:\``,
    );
  });

  it('cleanNodeSeekMarkdown 展开 jump 外链并补全相对图片地址', () => {
    const md = '[外链](/jump?to=https%3A%2F%2Fexample.com) ![](/static/a.png)';
    expect(cleanNodeSeekMarkdown(md)).toBe(`[外链](https://example.com) ![](${HOST}/static/a.png)`);
  });

  it('cleanNodeSeekContentHtml 处理魔法标签页标题、jump 链接与相对路径', () => {
    const html =
      '<div class="nsk-magic-tab-title">标签一</div><a href="/jump?to=https%3A%2F%2Fexample.org%2Fx">x</a><img src="/static/b.png">';
    expect(cleanNodeSeekContentHtml(html)).toBe(
      `<p><strong>标签一</strong></p><a href="https://example.org/x">x</a><img src="${HOST}/static/b.png">`,
    );
  });
});

describe('temp-script 与用户信息', () => {
  it('解析 base64 编码的 temp-script', () => {
    const root = parseNodeSeekTempScript(loadFixture('post-list.html'));
    expect(root?.user?.member_name).toBe('dockuser');
    expect(root?.csrfToken).toBe('csrf-list-token');
  });

  it('parseWebUserFromHtml 优先使用 temp-script，并汇总未读数', () => {
    const user = parseWebUserFromHtml(loadFixture('post-list.html'));
    expect(user).toMatchObject({
      uid: 12345,
      username: 'dockuser',
      rank: 4,
      coin: 321,
      stardust: 12,
      once: 'csrf-meta-token',
      unreadNotifications: 6,
    });
  });

  it('parseWebUserFromHtml 在没有 temp-script 时回退到右侧 user-card', () => {
    const user = parseWebUserFromHtml(loadFixture('user-card.html'));
    expect(user).toMatchObject({
      uid: 12345,
      username: 'carduser',
      rank: 3,
      coin: 88,
      stardust: 6,
      once: 'csrf-card-token',
    });
  });

  it('parseBalanceFromHtml 映射鸡腿与星辰', () => {
    expect(parseBalanceFromHtml(loadFixture('user-card.html'))).toMatchObject({
      coin: 88,
      stardust: 6,
      rank: 3,
    });
    expect(parseBalanceFromHtml('<html></html>')).toBeNull();
  });
});

describe('帖子列表', () => {
  const result = parseNodeSeekPostListHtml(loadFixture('post-list.html'), 1);

  it('按 id 去重并提取标题', () => {
    expect(result.items.map((t) => t.id)).toEqual([500001, 500002]);
    expect(result.items[0].title).toBe('VPS 推荐 & 测评');
    expect(result.hasMore).toBe(true);
    expect(result.source).toBe('web');
  });

  it('提取作者、浏览、回复、最后回复人、节点与时间', () => {
    const first = result.items[0];
    expect(first.member).toMatchObject({ id: 1001, username: 'alice' });
    expect(first.views).toBe(1024);
    expect(first.replies).toBe(42);
    expect(first.lastReplyBy).toBe('bob');
    expect(first.node).toMatchObject({ name: 'tech' });
    expect(first.created).toBe(Date.UTC(2026, 11, 14, 8) / 1000);
    expect(first.isPinned).toBe(true);
    expect(first.isLocked).toBe(false);
  });

  it('识别加锁帖子与阅读等级', () => {
    const locked = result.items[1];
    expect(locked.isLocked).toBe(true);
    expect(locked.requiredReadingLevel).toBe(5);
    expect(locked.isPinned).toBe(false);
  });

  it('没有标准列表结构时回退扫描 /post- 链接', () => {
    const fallback = parseNodeSeekPostListHtml(
      '<div><a href="/post-1-1">搜索结果标题</a><a href="/post-2-1">#3</a></div>',
      1,
      { name: 'daily', title: '日常' },
    );
    expect(fallback.items).toHaveLength(1);
    expect(fallback.items[0]).toMatchObject({ id: 1, title: '搜索结果标题' });
    expect(fallback.items[0].node?.name).toBe('daily');
  });
});

describe('帖子详情（temp-script 路径）', () => {
  const parsed = parseNodeSeekPostPageHtml(loadFixture('post-page-1.html'), 500001, 1);

  it('解析主楼元数据', () => {
    expect(parsed.detail).toMatchObject({
      id: 500001,
      title: 'VPS 推荐 & 测评',
      views: 1024,
      totalPages: 3,
      commentsPerPage: 10,
      favoriteCount: 7,
      isCollected: true,
      isLocked: false,
      mainCommentId: 9000001,
    });
    expect(parsed.detail.member).toMatchObject({ id: 1001, username: 'alice' });
    expect(parsed.detail.node).toMatchObject({ name: 'tech' });
  });

  it('主楼 Markdown 替换表情、展开外链并补全图片地址', () => {
    const content = parsed.detail.content ?? '';
    expect(content).toContain(`![xhj001](${HOST}/static/image/sticker/xhj/001.png)`);
    expect(content).toContain(`![图](${HOST}/static/upload/demo.png)`);
    expect(content).toContain('[外链](https://example.com/a?b=1)');
    expect(parsed.detail.contentRendered).toContain('href="https://example.com/a?b=1"');
  });

  it('解析回复楼层、点赞与编辑状态', () => {
    const { items, hasMore, page } = parsed.repliesPage;
    expect(page).toBe(1);
    expect(hasMore).toBe(true);
    expect(items.map((r) => r.floor)).toEqual([1, 2]);
    expect(items[0]).toMatchObject({
      id: 9000002,
      isMe: true,
      isHot: true,
      thanks: 2,
      thanked: false,
      editedText: '已编辑',
    });
    expect(items[1]).toMatchObject({
      id: 9000003,
      isPoster: true,
      thanks: 4,
      thanked: true,
      signature: '签名',
    });
    // 行内代码里的表情代码保持原样
    expect(items[1].content).toBe('楼主补充 \`code :ac01:\`');
    expect(items[1].contentRendered).toContain('<code>code :ac01:</code>');
  });

  it('汇总操作状态', () => {
    expect(parsed.actionState).toEqual({
      mainCommentId: 9000001,
      isCollected: true,
      isThanked: true,
      isUpvoted: false,
      isChickenLegged: true,
      thankedReplyIds: [9000003],
      upvotedReplyIds: [9000003],
      chickenLeggedReplyIds: [],
      replyThanksMap: { 9000002: 2, 9000003: 4 },
    });
  });
});

describe('帖子详情（DOM 兜底路径）', () => {
  const parsed = parseNodeSeekPostPageHtml(loadFixture('post-page-dom-fallback.html'), 600001, 1);

  it('从 DOM 解析标题、作者与节点', () => {
    expect(parsed.detail).toMatchObject({
      id: 600001,
      title: 'DOM 兜底解析',
      mainCommentId: 7000001,
      isRestricted: false,
    });
    expect(parsed.detail.member).toMatchObject({ id: 2001, username: 'dave' });
    expect(parsed.detail.node).toMatchObject({ name: 'info' });
    expect(parsed.detail.content).toBe('主楼内容');
  });

  // 已知问题（测试时发现，未修改业务代码）：楼层用 /\bid="(\d+)"/ 匹配，
  // 当 data-comment-id 写在 id 前面时会把评论 ID 误当成楼层。
  it.failing('data-comment-id 在 id 之前时仍能取到正确楼层', () => {
    const html = loadFixture('post-page-dom-fallback.html').replace(
      '<li class="content-item" id="1" data-comment-id="7000002">',
      '<li class="content-item" data-comment-id="7000002" id="1">',
    );
    const reparsed = parseNodeSeekPostPageHtml(html, 600001, 1);
    expect(reparsed.repliesPage.items[0].floor).toBe(1);
  });

  it('从 ul.comments 解析回复', () => {
    const { items, hasMore } = parsed.repliesPage;
    expect(hasMore).toBe(true);
    expect(items).toHaveLength(2);
    expect(items[0]).toMatchObject({
      id: 7000002,
      floor: 1,
      isPoster: true,
      content: '第一条回复',
    });
    expect(items[0].member).toMatchObject({ id: 2002, username: 'erin' });
    expect(items[1]).toMatchObject({ id: 7000003, floor: 2, isHot: true });
  });
});

describe('受限帖子', () => {
  it('parseMessageFromHtml 返回登录提示', () => {
    expect(parseMessageFromHtml(loadFixture('post-restricted.html'))).toBe(
      '本帖需要登录 NodeSeek 账号后才能查看',
    );
  });

  it('详情标记为受限并给出占位标题', () => {
    const parsed = parseNodeSeekPostPageHtml(loadFixture('post-restricted.html'), 700001, 1);
    expect(parsed.detail.title).toBe('受限帖子');
    expect(parsed.detail.isRestricted).toBe(true);
    expect(parsed.detail.content).toContain('本帖需要登录');
    expect(parsed.repliesPage.items).toEqual([]);
  });
});

describe('RSS', () => {
  const items = parseNodeSeekRssXml(loadFixture('rss.xml'));

  it('解析条目并按 id 去重', () => {
    expect(items.map((t) => t.id)).toEqual([500003, 500004]);
  });

  it('解析 CDATA 标题、作者、分类与正文', () => {
    expect(items[0]).toMatchObject({
      title: '出一台 VPS & 送域名',
      member: { username: 'gina' },
      node: { name: 'trade' },
      created: Date.UTC(2026, 11, 14, 8) / 1000,
    });
    expect(items[0].contentRendered).toContain('href="https://example.org"');
    expect(items[0].content).toBe('年付 10 刀，详情');
  });

  it('缺少分类时归入「日常」，并读取 <author>', () => {
    expect(items[1].member?.username).toBe('hank');
    expect(items[1].node).toEqual({ name: 'daily', title: '日常' });
  });

  it('空输入返回空数组', () => {
    expect(parseNodeSeekRssXml('')).toEqual([]);
  });
});

describe('通知', () => {
  it('detectNotificationKind 按关键字归类', () => {
    expect(detectNotificationKind('给你加了鸡腿')).toBe('thank');
    expect(detectNotificationKind('收藏了你的主题')).toBe('collect');
    expect(detectNotificationKind('在主题中提到了你')).toBe('mention');
    expect(detectNotificationKind('回复了你')).toBe('reply');
    expect(detectNotificationKind('系统消息')).toBe('other');
  });

  it('parseNotification 提取主题与发起人', () => {
    const item = parseNotification({
      id: 1,
      created: 1700000000,
      text: '<a href="/space/alice">alice</a> 回复了 <a href="/post-500001-1#3">VPS 推荐</a>',
    } as Parameters<typeof parseNotification>[0]);
    expect(item).toMatchObject({
      id: 1,
      kind: 'reply',
      actorUsername: 'alice',
      topicId: 500001,
      topicTitle: 'VPS 推荐',
    });
  });
});
