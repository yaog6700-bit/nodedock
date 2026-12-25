import {
  buildStardustTopicPostUrl,
  extractStardustReceipts,
  parseStardustReceiptUrl,
  stripStardustMarkers,
} from '@/utils/stardustMarker';
import { getQuotedPreviewText } from '@/utils/replyQuotes';

describe('stardustMarker', () => {
  it('parses NodeSeek HTML data-href stardust-receive anchors and decodes + spaces & %2B pluses', () => {
    const html =
      '<p><a href="javascript://void(0)" data-href="nsapp://stardust-receive?member_id=31037&amp;ref_id=987654&amp;description=Pay+with+Stardust+%2B1&amp;diff=5&amp;onetime=true">nsapp://stardust-receive?member_id=31037&amp;ref_id=987654&amp;description=Pay+with+Stardust+%2B1&amp;diff=5&amp;onetime=true</a></p>';
    const markdown =
      'nsapp://stardust-receive?member_id=31037&ref_id=987654&description=Pay+with+Stardust+%2B1&diff=5&onetime=true';

    const receipts = extractStardustReceipts(html, markdown);
    expect(receipts).toHaveLength(1);
    expect(receipts[0]).toMatchObject({
      memberId: 31037,
      refId: 987654,
      amount: 5,
      description: 'Pay with Stardust +1',
      oneTime: true,
      ledgerUrl: 'https://www.nodeseek.com/stardust/list?member_id=31037&ref_id=987654',
      paymentUrl:
        'https://www.nodeseek.com/stardust/payment?member_id=31037&ref_id=987654&diff=5&onetime=true&description=Pay%20with%20Stardust%20%2B1',
    });

    expect(stripStardustMarkers(html)).toBe('');
    expect(stripStardustMarkers(markdown)).toBe('');
  });

  it('preserves surrounding text while stripping markdown links and HTML anchors', () => {
    const html =
      '<p>来领星辰啦：</p><p><a href="javascript://void(0)" data-href="nsapp://stardust-receive?member_id=1024&amp;ref_id=2048&amp;description=%E6%95%A3%E8%B4%A2&amp;diff=10&amp;onetime=false">nsapp://stardust-receive?...</a></p><p>祝大家好运！</p>';
    const receipts = extractStardustReceipts(html);
    expect(receipts).toHaveLength(1);
    expect(receipts[0]?.description).toBe('散财');
    expect(receipts[0]?.oneTime).toBe(false);

    const stripped = stripStardustMarkers(html);
    expect(stripped).toContain('来领星辰啦：');
    expect(stripped).toContain('祝大家好运！');
    expect(stripped).not.toContain('nsapp://stardust-receive');
  });

  it('ignores stardust URLs inside fenced code blocks, inline code, and HTML code tags', () => {
    const md =
      '协议示例：`nsapp://stardust-receive?member_id=1&ref_id=2&description=test&diff=3&onetime=true`\n```\nnsapp://stardust-receive?member_id=4&ref_id=5&description=block&diff=6&onetime=false\n```';
    const html =
      '<p>协议示例：<code>nsapp://stardust-receive?member_id=1&amp;ref_id=2&amp;description=test&amp;diff=3&amp;onetime=true</code></p>';

    expect(extractStardustReceipts(md, html)).toEqual([]);
    expect(stripStardustMarkers(md)).toBe(md);
    expect(stripStardustMarkers(html)).toBe(html);
  });

  it('rejects malformed or non-positive stardust-receive URLs and leaves text intact', () => {
    expect(
      parseStardustReceiptUrl(
        'nsapp://stardust-receive?member_id=0&ref_id=2&description=hi&diff=5&onetime=true',
      ),
    ).toBeNull();
    expect(
      parseStardustReceiptUrl(
        'nsapp://stardust-receive?member_id=1&ref_id=2&description=hi&diff=-5&onetime=true',
      ),
    ).toBeNull();
    expect(
      parseStardustReceiptUrl('nsapp://stardust-receive?member_id=1&ref_id=2&diff=5'),
    ).toBeNull();

    const invalidText = 'nsapp://stardust-receive?member_id=0&ref_id=2&diff=5';
    expect(stripStardustMarkers(invalidText)).toBe(invalidText);
  });

  it('computes post pagination URL accurately for OP and reply floors', () => {
    expect(buildStardustTopicPostUrl(1142882, 0)).toBe('https://www.nodeseek.com/post-1142882-1');
    expect(buildStardustTopicPostUrl(1142882, 1)).toBe('https://www.nodeseek.com/post-1142882-1#1');
    expect(buildStardustTopicPostUrl(1142882, 10)).toBe(
      'https://www.nodeseek.com/post-1142882-1#10',
    );
    expect(buildStardustTopicPostUrl(1142882, 11)).toBe(
      'https://www.nodeseek.com/post-1142882-2#11',
    );
  });

  it('formats quoted reply preview cleanly when a reply contains a stardust card', () => {
    const preview = getQuotedPreviewText({
      content:
        'nsapp://stardust-receive?member_id=12&ref_id=34&description=Pay+with+Stardust&diff=5&onetime=true',
      contentRendered: undefined,
    });
    expect(preview).toBe('[星辰收款]');
  });
});
