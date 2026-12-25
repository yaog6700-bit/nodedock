import { getCachedMarkdownStyle } from '@/components/rich-content/markdownStyle';
import { STORAGE_KEYS } from '@/store/storage';
import { darkColors, lightColors, typography } from '@/theme/tokens';
import { resolveInitialTopicAnchorPage } from '@/utils/topicAnchorPage';

describe('GitHub Issue #10: 夜间模式表格与富文本暗色配色', () => {
  it('深色模式下表格奇偶数据行使用深色背景而非默认纯白 #FFFFFF', () => {
    const darkStyle = getCachedMarkdownStyle(darkColors, typography);
    expect(darkStyle.table).toBeDefined();
    expect(darkStyle.table?.rowEvenBackgroundColor).toBe(darkColors.card);
    expect(darkStyle.table?.rowEvenBackgroundColor?.toUpperCase()).not.toBe('#FFFFFF');
    expect(darkStyle.table?.rowOddBackgroundColor).toBe('#2E2F32');
    expect(darkStyle.table?.rowOddBackgroundColor?.toUpperCase()).not.toBe('#F9FAFB');
    expect(darkStyle.table?.headerBackgroundColor).toBe('#38393C');
    expect(darkStyle.table?.headerTextColor).toBe(darkColors.textPrimary);
    expect(darkStyle.table?.color).toBe(darkColors.textPrimary);
    expect(darkStyle.table?.borderColor).toBe('#454649');
  });

  it('深色模式下 h5/h6、公式块、任务列表勾选文字与高亮文本均显式适配深色主题', () => {
    const darkStyle = getCachedMarkdownStyle(darkColors, typography);
    expect(darkStyle.h5?.color).toBe(darkColors.textPrimary);
    expect(darkStyle.h6?.color).toBe(darkColors.textSecondary);
    expect(darkStyle.code?.borderColor).toBe('#454649');
    expect(darkStyle.math?.backgroundColor).toBe(darkColors.surface2);
    expect(darkStyle.math?.color).toBe(darkColors.textPrimary);
    expect(darkStyle.taskList?.checkedTextColor).toBe(darkColors.textSecondary);
    expect(darkStyle.highlight?.backgroundColor).toBe('#5C4813');
    expect(darkStyle.highlight?.color).toBe('#FFE58F');
  });

  it('浅色模式下表格与代码块语法高亮保持清晰高对比度', () => {
    const lightStyle = getCachedMarkdownStyle(lightColors, typography);
    expect(lightStyle.table?.rowEvenBackgroundColor).toBe(lightColors.card);
    expect(lightStyle.table?.rowOddBackgroundColor).toBe('#F8F9FA');
    expect(lightStyle.table?.headerBackgroundColor).toBe(lightColors.surface2);
    expect(lightStyle.codeBlock?.syntaxColors?.keyword).toBe('#CF222E');
    expect(lightStyle.codeBlock?.syntaxColors?.string).toBe('#0A3069');
  });
});

describe('GitHub Issue #11: 评论区正序/倒序偏好持久化与起始页定位', () => {
  it('定义了持久化的评论排序存储键 REPLY_SORT_ORDER', () => {
    expect(STORAGE_KEYS.REPLY_SORT_ORDER).toBe('ns2_reply_sort_order_v1');
  });

  it('正序模式下无指定楼层时始终从第 1 页开始', () => {
    expect(
      resolveInitialTopicAnchorPage({
        sortOrder: 'default',
        replies: 148,
        totalPages: 15,
      }),
    ).toBe(1);
  });

  it('倒序（最新）模式下无指定楼层时一步直达最后一页，无需从第 1 页逐页串行拉取', () => {
    expect(
      resolveInitialTopicAnchorPage({
        sortOrder: 'latest',
        replies: 148,
      }),
    ).toBe(15);

    expect(
      resolveInitialTopicAnchorPage({
        sortOrder: 'latest',
        totalPages: 18,
        replies: 162,
      }),
    ).toBe(18);

    // 单页短帖保持在第 1 页（复用详情请求内存缓存）
    expect(
      resolveInitialTopicAnchorPage({
        sortOrder: 'latest',
        replies: 7,
      }),
    ).toBe(1);
  });

  it('带明确目标楼层（如从消息提醒跳入 #26 楼）时优先定位到目标楼层所在页', () => {
    expect(
      resolveInitialTopicAnchorPage({
        initialFloor: 26,
        sortOrder: 'latest',
        replies: 148,
        totalPages: 15,
      }),
    ).toBe(3);
  });
});
