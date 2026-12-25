import { extractAuthorBadgesFromHtml, parseNodeSeekPostPageHtml } from '@/api/parsers';
import { getDevicePrefs, setListSwipeActions } from '@/store/devicePrefs';
import { parseCategoryChipLabel } from '@/utils/categoryChipLabel';
import { resolveAuthorBadgeVisual } from '@/utils/roleBadges';
import { isDirectPlayableVideoUrl } from '@/utils/videoPlayer';

describe('Role badges & direct video playback helpers', () => {
  it('extracts and normalizes NodeSeek role-tag / nsk-badge HTML and #temp-script roles', () => {
    const html = `
      <div class="author-info">
        <a class="author-name" href="/space/1">admin_user</a>
        <span class="nsk-badge is-poster">楼主</span>
        <span class="role-tag">管理</span>
        <span class="nsk-badge">DEV</span>
        <span class="hot-badge"><span class="nsk-badge">热</span></span>
      </div>
      <article class="post-content"><span class="role-tag">正文里不应误识别</span></article>
    `;

    const badges = extractAuthorBadgesFromHtml(html, ['admin', 'developer', 'sponsor']);
    expect(badges).toEqual(['管理', 'DEV', '赞助']);
  });

  it('deduplicates internal English role slugs (active, arrange, unknown_slug) against rendered Chinese HTML badges', () => {
    const html = `
      <div class="author-info">
        <a class="author-name" href="/space/2">dajie000</a>
        <span class="nsk-badge role-tag">管理</span>
        <span class="nsk-badge role-tag">活跃</span>
        <span class="nsk-badge role-tag">公关策划</span>
      </div>
      <article class="post-content"><p>hello</p></article>
    `;

    const badges = extractAuthorBadgesFromHtml(
      html,
      ['admin', 'active', 'arrange', 'future_unmapped_slug'],
      true,
    );
    expect(badges).toEqual(['管理', '活跃', '公关策划']);
    expect(resolveAuthorBadgeVisual('active')).toEqual({ label: '活跃', tone: 'dev' });
    expect(resolveAuthorBadgeVisual('arrange')).toEqual({ label: '公关策划', tone: 'mod' });
  });

  it('maps role badge tones for staff, developer, vendor, moderation warning, and muted states', () => {
    expect(resolveAuthorBadgeVisual('管理')).toEqual({ label: '管理', tone: 'admin' });
    expect(resolveAuthorBadgeVisual('dev')).toEqual({ label: 'DEV', tone: 'dev' });
    expect(resolveAuthorBadgeVisual('版主')).toEqual({ label: '版主', tone: 'mod' });
    expect(resolveAuthorBadgeVisual('认证商家')).toEqual({ label: '认证商家', tone: 'vendor' });
    expect(resolveAuthorBadgeVisual('禁言')).toEqual({ label: '禁言', tone: 'warning' });
    expect(resolveAuthorBadgeVisual('交易风险')).toEqual({ label: '交易风险', tone: 'warning' });
    expect(resolveAuthorBadgeVisual('已停用')).toEqual({ label: '已停用', tone: 'muted' });
    expect(resolveAuthorBadgeVisual('楼主')).toBeNull();
  });

  it('populates OP and reply author badges when parsing post detail HTML', () => {
    const tempJson = JSON.stringify({
      postData: {
        postId: 9001,
        postPage: 1,
        postPageCount: 1,
        title: '角色徽章测试帖',
        category: 'daily',
        comments: [
          {
            commentId: 100,
            floorIndex: 0,
            poster: { uid: 1, name: 'ns_admin', roles: ['admin'] },
            markdown: '楼主内容',
          },
          {
            commentId: 101,
            floorIndex: 1,
            poster: { uid: 2, name: 'ns_dev', roles: ['dev'] },
            markdown: '1楼回复',
          },
        ],
      },
    });
    const html = `<html><body><script id="temp-script">${tempJson}</script></body></html>`;
    const parsed = parseNodeSeekPostPageHtml(html, 9001, 1);

    expect(parsed.detail.member?.badges).toEqual(['管理']);
    expect(parsed.repliesPage.items[0]?.member.badges).toEqual(['DEV']);
    expect(parsed.repliesPage.items[0]?.badges).toEqual(['DEV']);
  });

  it('detects direct playable video URLs while excluding normal web pages', () => {
    expect(isDirectPlayableVideoUrl('https://cdn.example.com/demo/clip.mp4')).toBe(true);
    expect(isDirectPlayableVideoUrl('https://cdn.example.com/demo/clip.MOV?token=123')).toBe(true);
    expect(isDirectPlayableVideoUrl('https://cdn.example.com/live/index.m3u8')).toBe(true);
    expect(isDirectPlayableVideoUrl('https://www.youtube.com/watch?v=dQw4w9WgXcQ')).toBe(false);
    expect(isDirectPlayableVideoUrl('https://www.nodeseek.com/post-1142882-1')).toBe(false);
  });

  it('parses unread count badges out of category chip labels cleanly', () => {
    expect(parseCategoryChipLabel('回复 (3)')).toEqual({ title: '回复', badgeCount: 3 });
    expect(parseCategoryChipLabel('@我 (12)')).toEqual({ title: '@我', badgeCount: 12 });
    expect(parseCategoryChipLabel('收藏')).toEqual({ title: '收藏', badgeCount: null });
    expect(parseCategoryChipLabel('我的主题')).toEqual({ title: '我的主题', badgeCount: null });
  });

  it('defaults listSwipeActions to false so Home pager swipes tabs horizontally by default', () => {
    expect(getDevicePrefs().listSwipeActions).toBe(false);
    setListSwipeActions(true);
    expect(getDevicePrefs().listSwipeActions).toBe(true);
    setListSwipeActions(false);
    expect(getDevicePrefs().listSwipeActions).toBe(false);
  });
});
