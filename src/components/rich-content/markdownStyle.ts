import { StyleSheet } from 'react-native';
import type { MarkdownStyle } from 'react-native-enriched-markdown';

import { MAX_IMAGE_HEIGHT } from '@/components/rich-content/types';
import type { AppColors, AppTypography } from '@/theme/tokens';
import { radius, spacing } from '@/theme/tokens';

const markdownStyleCache = new WeakMap<object, WeakMap<object, MarkdownStyle>>();

export function getCachedMarkdownStyle(
  colors: AppColors,
  typography: AppTypography,
): MarkdownStyle {
  let byTypography = markdownStyleCache.get(colors);
  if (byTypography) {
    const cached = byTypography.get(typography);
    if (cached) return cached;
  } else {
    byTypography = new WeakMap<object, MarkdownStyle>();
    markdownStyleCache.set(colors, byTypography);
  }

  const bodySize = typography.body.fontSize ?? 16;
  const bodyLineHeight = typography.body.lineHeight ?? 25;
  const codeSize = typography.code.fontSize ?? 14;
  const codeLineHeight = typography.code.lineHeight ?? 21;

  const built: MarkdownStyle = {
    paragraph: {
      fontSize: bodySize,
      lineHeight: bodyLineHeight,
      color: colors.textPrimary,
      marginBottom: spacing.sm,
    },
    h1: {
      fontSize: Math.round(bodySize * 1.35),
      lineHeight: Math.round(bodySize * 1.35 * 1.38),
      fontWeight: '700',
      color: colors.textPrimary,
      marginTop: spacing.sm,
      marginBottom: spacing.xs,
    },
    h2: {
      fontSize: Math.round(bodySize * 1.22),
      lineHeight: Math.round(bodySize * 1.22 * 1.38),
      fontWeight: '700',
      color: colors.textPrimary,
      marginTop: spacing.sm,
      marginBottom: spacing.xs,
    },
    h3: {
      fontSize: Math.round(bodySize * 1.12),
      lineHeight: Math.round(bodySize * 1.12 * 1.38),
      fontWeight: '700',
      color: colors.textPrimary,
      marginTop: spacing.xs,
      marginBottom: spacing.xs,
    },
    h4: {
      fontSize: Math.round(bodySize * 1.04),
      lineHeight: Math.round(bodySize * 1.04 * 1.38),
      fontWeight: '700',
      color: colors.textPrimary,
      marginTop: spacing.xs,
      marginBottom: spacing.xs,
    },
    h5: {
      fontSize: bodySize,
      lineHeight: Math.round(bodySize * 1.38),
      fontWeight: '600',
      color: colors.textPrimary,
      marginTop: spacing.xs,
      marginBottom: spacing.xs,
    },
    h6: {
      fontSize: Math.max(13, Math.round(bodySize * 0.94)),
      lineHeight: Math.round(Math.max(13, Math.round(bodySize * 0.94)) * 1.38),
      fontWeight: '600',
      color: colors.textSecondary,
      marginTop: spacing.xs,
      marginBottom: spacing.xs,
    },
    blockquote: {
      fontSize: bodySize,
      lineHeight: bodyLineHeight,
      color: colors.textSecondary,
      borderColor: colors.brand,
      borderWidth: 3,
      backgroundColor: colors.surface2,
      borderRadius: radius.soft,
      padding: spacing.sm,
      gapWidth: spacing.sm,
      marginTop: spacing.xs,
      marginBottom: spacing.sm,
    },
    list: {
      fontSize: bodySize,
      lineHeight: bodyLineHeight,
      color: colors.textPrimary,
      bulletColor: colors.textSecondary,
      markerColor: colors.textSecondary,
      marginBottom: spacing.sm,
      itemSpacing: 4,
    },
    code: {
      fontSize: codeSize,
      color: colors.textPrimary,
      backgroundColor: colors.surface2,
      borderColor: colors.isDark ? '#454649' : colors.divider,
    },
    codeBlock: {
      fontSize: codeSize,
      lineHeight: codeLineHeight,
      color: colors.textPrimary,
      backgroundColor: colors.surface2,
      borderColor: colors.divider,
      borderWidth: StyleSheet.hairlineWidth,
      borderRadius: radius.md,
      padding: spacing.md,
      marginTop: spacing.xs,
      marginBottom: spacing.sm,
      syntaxColors: colors.isDark
        ? undefined
        : {
            keyword: '#CF222E',
            string: '#0A3069',
            number: '#0550AE',
            constant: '#0550AE',
            comment: '#6E7781',
            function: '#8250DF',
            type: '#953800',
            property: '#0550AE',
            tag: '#116329',
            attribute: '#0550AE',
          },
    },
    link: {
      color: colors.link,
      underline: true,
    },
    strikethrough: {
      color: colors.textSecondary,
    },
    underline: {
      color: colors.textPrimary,
    },
    highlight: {
      color: colors.isDark ? '#FFE58F' : '#1A1A1B',
      backgroundColor: colors.isDark ? '#5C4813' : '#FEF08A',
    },
    spoiler: {
      color: colors.isDark ? '#454649' : '#374151',
    },
    thematicBreak: {
      color: colors.divider,
      height: StyleSheet.hairlineWidth,
      marginTop: spacing.sm,
      marginBottom: spacing.sm,
    },
    inlineImage: {
      size: 26,
    },
    image: {
      maxHeight: MAX_IMAGE_HEIGHT,
      resizeMode: 'contain',
      borderRadius: radius.md,
    },
    table: {
      fontSize: Math.max(13, bodySize - 1),
      color: colors.textPrimary,
      borderColor: colors.isDark ? '#454649' : '#E2E5E9',
      headerBackgroundColor: colors.isDark ? '#38393C' : colors.surface2,
      headerTextColor: colors.textPrimary,
      rowEvenBackgroundColor: colors.card,
      rowOddBackgroundColor: colors.isDark ? '#2E2F32' : '#F8F9FA',
      marginTop: spacing.xs,
      marginBottom: spacing.sm,
    },
    math: {
      fontSize: Math.round(bodySize * 1.08),
      color: colors.textPrimary,
      backgroundColor: colors.surface2,
      padding: spacing.md,
      marginTop: spacing.xs,
      marginBottom: spacing.sm,
    },
    inlineMath: {
      color: colors.textPrimary,
    },
    taskList: {
      checkedColor: colors.brand,
      borderColor: colors.textSecondary,
      checkmarkColor: '#FFFFFF',
      checkedTextColor: colors.textSecondary,
    },
  };

  byTypography.set(typography, built);
  return built;
}
