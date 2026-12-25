jest.mock('@/api', () => ({
  ...jest.requireActual('@/api/parsers'),
  ...jest.requireActual('@/api/config'),
}));

jest.mock('@/store/AuthProvider', () => ({
  useAuth: () => ({ accountKey: 'guest', isHydrated: true }),
}));

jest.mock('@/store/storage', () => ({
  STORAGE_KEYS: { BROWSING_HISTORY: 'ns2_browsing_history' },
  getScopedPrefItem: jest.fn(async () => null),
  setScopedPrefItem: jest.fn(async () => {}),
}));

import { parseNodeSeekPostPageHtml } from '@/api/parsers';
import { upgradeInsecureImageUrl } from '@/components/rich-content/imageUrl';
import { extractMarkdownImageUris, prepareMarkdownSource } from '@/components/rich-content/parser';
import { createViewedTopicIdsStore } from '@/store/BrowsingHistoryProvider';
import { detectBase64Candidates, encodeTextToBase64 } from '@/utils/base64';
import { insertHorizontalRule } from '@/utils/markdownEditorActions';

describe('Upstream v1.11.0 Selected Batch (1, 2, 4, 6, 7, 8)', () => {
  it('createViewedTopicIdsStore notifies only the changed topicId subscribers', () => {
    const store = createViewedTopicIdsStore([{ id: 100 }]);
    expect(store.isViewed(100)).toBe(true);
    expect(store.isViewed(200)).toBe(false);

    let count100 = 0;
    let count200 = 0;
    const unsub100 = store.subscribe(100, () => {
      count100 += 1;
    });
    const unsub200 = store.subscribe(200, () => {
      count200 += 1;
    });

    store.syncFromItems([{ id: 200 }, { id: 100 }]);
    expect(store.isViewed(200)).toBe(true);
    expect(count100).toBe(0);
    expect(count200).toBe(1);

    // Reordering without membership change does not notify anyone
    store.syncFromItems([{ id: 100 }, { id: 200 }]);
    expect(count100).toBe(0);
    expect(count200).toBe(1);

    unsub100();
    unsub200();
  });

  it('detectBase64Candidates extracts real Base64 & NodeSeek hints while skipping code, URLs, and hashes', () => {
    const tg = encodeTextToBase64('@nodedock_dev');
    const cjk = encodeTextToBase64('小鸡剩余价值出');
    const shortHint = encodeTextToBase64('testid'); // 8 chars unpadded

    const md = [
      `联系电报: ${tg}，说明：${cjk}`,
      `口令：${shortHint}`,
      '```bash',
      `echo "${encodeTextToBase64('inside_code_block')}"`,
      '```',
      `链接 https://www.nodeseek.com/?k=${encodeTextToBase64('in_url_param')}`,
      '哈希 e3b0c44298fc1c149afbf4c8996fb924',
    ].join('\n');

    const detected = detectBase64Candidates(md);
    expect(detected.map((d) => d.decoded)).toEqual(['@nodedock_dev', '小鸡剩余价值出', 'testid']);
  });

  it('insertHorizontalRule isolates --- with blank lines to prevent Setext H2 headings', () => {
    expect(insertHorizontalRule('', { start: 0, end: 0 })).toEqual({
      text: '---\n\n',
      selection: { start: 5, end: 5 },
    });
    expect(insertHorizontalRule('第一段文字', { start: 5, end: 5 })).toEqual({
      text: '第一段文字\n\n---\n\n',
      selection: { start: 12, end: 12 },
    });
    expect(insertHorizontalRule('第一段文字\n', { start: 6, end: 6 })).toEqual({
      text: '第一段文字\n\n---\n\n',
      selection: { start: 12, end: 12 },
    });
  });

  it('upgradeInsecureImageUrl upgrades public http:// images to https:// while preserving local/IP/custom-port URLs', () => {
    expect(upgradeInsecureImageUrl('http://img.example.com/vps-bench.png')).toBe(
      'https://img.example.com/vps-bench.png',
    );
    expect(upgradeInsecureImageUrl('http://127.0.0.1/a.png')).toBe('http://127.0.0.1/a.png');
    expect(upgradeInsecureImageUrl('http://localhost:8080/a.png')).toBe(
      'http://localhost:8080/a.png',
    );

    const prepared = prepareMarkdownSource(
      '![测评图](http://cdn.example.com/bench.png)\n\n普通链接 http://example.com/doc',
      undefined,
    );
    expect(prepared).toContain('![测评图](https://cdn.example.com/bench.png)');
    expect(prepared).toContain('<http://example.com/doc>');
    expect(extractMarkdownImageUris(prepared)).toEqual(['https://cdn.example.com/bench.png']);
  });

  it('computes accurate last page and multi-page reply count so latest sort never lands on totalPages - 1', () => {
    const tempJson = JSON.stringify({
      commmentPerPage: 10,
      postData: {
        postId: 1150803,
        postPage: 1,
        postPageCount: 38,
        title: '多页最新排序测试帖',
        category: 'daily',
        comments: [
          { commentId: 1, floorIndex: 0, poster: { uid: 1, name: 'op' }, markdown: 'op' },
          ...Array.from({ length: 10 }, (_, idx) => ({
            commentId: idx + 2,
            floorIndex: idx + 1,
            poster: { uid: idx + 2, name: `u${idx}` },
            markdown: `reply ${idx + 1}`,
          })),
        ],
      },
    });
    const parsed = parseNodeSeekPostPageHtml(
      `<html><body><script id="temp-script">${tempJson}</script></body></html>`,
      1150803,
      1,
    );
    expect(parsed.detail.totalPages).toBe(38);
    const perPage = parsed.detail.commentsPerPage || 10;
    const targetLastPage = Math.max(
      1,
      parsed.detail.totalPages ?? 1,
      Math.ceil((parsed.detail.replies || 0) / perPage),
    );
    expect(targetLastPage).toBe(38);
  });
});
