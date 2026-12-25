import { parseNodeSeekPostPageHtml } from '@/api/parsers';
import { hasRecordedClientBadgeUser, parseClientBadgeUsers } from '@/store/clientBadgeStore';
import {
  appendClientBadgeStamp,
  hasClientBadgeStamp,
  NODEDOCK_CLIENT_STAMP,
  stripClientBadgeStamp,
} from '@/utils/clientBadgeStamp';
import {
  buildLuckyDrawUrl,
  computeRecordStatusFromWinners,
  extractLuckyDraws,
  parseLuckyDrawUrl,
  parseLuckyWinnersFromHtml,
  stripLuckyDrawMarkers,
} from '@/utils/luckyDrawMarker';

jest.mock('@/store/storage', () => ({
  STORAGE_KEYS: {
    CLIENT_BADGE_USERS: 'ns2_client_badge_users_v1',
    LUCKY_DRAWS: 'ns2_lucky_draws_v1',
  },
  getPrefItem: jest.fn().mockResolvedValue(null),
  setPrefItem: jest.fn().mockResolvedValue(undefined),
}));

describe('NodeDock zero-width client badge stamp (Plan A)', () => {
  it('appends and strips stamp cleanly on normal prose without visual characters', () => {
    const raw = '用 NodeDock 发一条回复试试！';
    const stamped = appendClientBadgeStamp(raw, true);
    expect(stamped).toBe(`${raw}${NODEDOCK_CLIENT_STAMP}`);
    expect(hasClientBadgeStamp(stamped)).toBe(true);
    expect(stripClientBadgeStamp(stamped)).toBe(raw);
  });

  it('protects trailing bare URLs and fenced code blocks from syntax corruption', () => {
    const withUrl = '详情见 https://www.nodeseek.com/post-12345-1';
    const stampedUrl = appendClientBadgeStamp(withUrl, true);
    expect(stampedUrl).toBe(`${withUrl} ${NODEDOCK_CLIENT_STAMP}`);
    expect(stripClientBadgeStamp(stampedUrl)).toBe(withUrl);

    const withCode = '测试代码块：\n```bash\necho "pure code"\n```';
    const stampedCode = appendClientBadgeStamp(withCode, true);
    expect(stampedCode).toBe(`${withCode}\n\n${NODEDOCK_CLIENT_STAMP}`);
    expect(stripClientBadgeStamp(stampedCode)).toBe(withCode);
  });

  it('respects opt-out toggle and HTML entity encoding', () => {
    const stamped = appendClientBadgeStamp('已带标记', true);
    expect(appendClientBadgeStamp(stamped, false)).toBe('已带标记');

    const entityHtml = '<p>你好&#8288;&#8203;&#8204;&#8288;</p>';
    expect(hasClientBadgeStamp(entityHtml)).toBe(true);
    expect(stripClientBadgeStamp(entityHtml)).toBe('<p>你好</p>');
  });

  it('detects viaNodeDock in post page HTML, strips stamp from content, and records author', () => {
    const payload = {
      postData: {
        postId: 998877,
        title: '测试客户端徽章',
        postPage: 1,
        postPageCount: 1,
        category: 'daily',
        op: { uid: 101, name: 'dock_pioneer' },
        comments: [
          {
            commentId: 1,
            floorIndex: 0,
            markdown: `楼主正文${NODEDOCK_CLIENT_STAMP}`,
            poster: { uid: 101, name: 'dock_pioneer' },
          },
          {
            commentId: 2,
            floorIndex: 1,
            markdown: '普通网页用户回复',
            poster: { uid: 102, name: 'web_user' },
          },
        ],
      },
    };
    const bytes = new TextEncoder().encode(JSON.stringify(payload));
    let binary = '';
    for (const b of bytes) {
      binary += String.fromCharCode(b);
    }
    const b64 = btoa(binary);
    const html = `
      <script id="temp-script" type="application/json">${b64}</script>
      <div class="content-item" data-comment-id="1" id="0">
        <article class="post-content"><p>楼主正文${NODEDOCK_CLIENT_STAMP}</p></article>
      </div>
      <div class="content-item" data-comment-id="2" id="1">
        <article class="post-content"><p>普通网页用户回复</p></article>
      </div>
    `;

    const parsed = parseNodeSeekPostPageHtml(html, 998877, 1);
    expect(parsed.detail.viaNodeDock).toBe(true);
    expect(parsed.detail.content).toBe('楼主正文');
    expect(parsed.detail.rawMarkdown).toBe('楼主正文');
    expect(hasClientBadgeStamp(parsed.detail.contentRendered)).toBe(false);
    expect(hasRecordedClientBadgeUser('dock_pioneer')).toBe(true);

    expect(parsed.repliesPage.items[0].viaNodeDock).toBeUndefined();
  });

  it('prunes expired client badge cache entries', () => {
    const now = 1_800_000_000_000;
    const raw = JSON.stringify({
      fresh_user: now - 1000,
      expired_user: now - 90 * 24 * 3600 * 1000,
    });
    const map = parseClientBadgeUsers(raw, now);
    expect(map.fresh_user).toBeDefined();
    expect(map.expired_user).toBeUndefined();
  });
});

describe('Lucky Draw URL parser, marker stripper, and winner parser', () => {
  const sampleUrl =
    'https://www.nodeseek.com/lucky?post=1145353&time=1798280298000&count=3&start=2&duplicate=false&mode=view';

  it('parses and builds canonical NodeSeek /lucky URLs accurately', () => {
    const parsed = parseLuckyDrawUrl(sampleUrl);
    expect(parsed).not.toBeNull();
    expect(parsed?.postId).toBe(1145353);
    expect(parsed?.drawTimeMs).toBe(1798280298000);
    expect(parsed?.prizeCount).toBe(3);
    expect(parsed?.startFloor).toBe(2);
    expect(parsed?.allowDuplicate).toBe(false);

    const rebuilt = buildLuckyDrawUrl({
      postId: 1145353,
      drawTimeMs: 1798280298000,
      prizeCount: 3,
      startFloor: 2,
      allowDuplicate: false,
    });
    expect(rebuilt).toBe(sampleUrl);
  });

  it('extracts lucky links outside code blocks and strips raw URL markers cleanly', () => {
    const md = `给大家抽3台小鸡！\n\n[开奖链接](${sampleUrl})\n\n示例代码：\`${sampleUrl}\``;
    const draws = extractLuckyDraws([md]);
    expect(draws).toHaveLength(1);
    expect(draws[0].postId).toBe(1145353);

    const stripped = stripLuckyDrawMarkers(md);
    expect(stripped).toContain('给大家抽3台小鸡！');
    expect(stripped).toContain(`\`${sampleUrl}\``);
    expect(stripped).not.toContain('[开奖链接]');
  });

  it('parses winners from rendered lucky HTML and computes won/lost status', () => {
    const html = `
      <header><a href="/space/999">current_nav_user</a></header>
      <div class="lucky-results">
        <div class="winner-row">
          <a href="/post-1145353-2#18">#18</a>
          <a href="/space/201">@lucky_alice</a>
        </div>
        <div class="winner-row">
          <span>第 42 楼</span>
          <a href="/space/202">bob_vps</a>
        </div>
      </div>
    `;
    const res = parseLuckyWinnersFromHtml(html, 1145353);
    expect(res.status).toBe('drawn');
    expect(res.winners).toEqual([
      { floor: 18, username: 'lucky_alice', uid: 201 },
      { floor: 42, username: 'bob_vps', uid: 202 },
    ]);

    expect(computeRecordStatusFromWinners(res.winners, 'lucky_alice')).toBe('won');
    // 当开奖结果已有明确用户名（#42 楼为 bob_vps）时，绝不能把预测同楼层的 other_user 误判为中奖
    expect(computeRecordStatusFromWinners(res.winners, 'other_user', 42)).toBe('lost');
    expect(computeRecordStatusFromWinners(res.winners, 'other_user', 19)).toBe('lost');
    // 未参与（无有效楼层）的浏览记录保持 drawn 而非 lost
    expect(computeRecordStatusFromWinners(res.winners, 'other_user')).toBe('drawn');
    // 仅当开奖页只输出楼层占位（无用户名）时，才按参与楼层兜底判定中奖
    expect(
      computeRecordStatusFromWinners([{ floor: 42, username: '#42 楼' }], 'other_user', [19, 42]),
    ).toBe('won');
  });
});
