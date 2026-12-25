import React from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { useAppTheme } from '@/theme/ThemeProvider';
import { radius } from '@/theme/tokens';
import {
  resolveAuthorBadgeVisual,
  type ResolvedBadgeVisual,
  type RoleBadgeTone,
} from '@/utils/roleBadges';

function getToneColors(
  tone: RoleBadgeTone,
  isDark: boolean,
  onCover: boolean,
): { bg: string; border: string; fg: string } {
  if (onCover) {
    switch (tone) {
      case 'admin':
        return {
          bg: 'rgba(255, 214, 102, 0.24)',
          border: 'rgba(255, 232, 163, 0.55)',
          fg: '#FFF5CC',
        };
      case 'dev':
        return {
          bg: 'rgba(110, 242, 220, 0.22)',
          border: 'rgba(156, 252, 236, 0.5)',
          fg: '#E3FFF9',
        };
      case 'warning':
        return {
          bg: 'rgba(255, 69, 58, 0.34)',
          border: 'rgba(255, 138, 128, 0.6)',
          fg: '#FFEAE8',
        };
      default:
        return {
          bg: 'rgba(255, 255, 255, 0.22)',
          border: 'rgba(255, 255, 255, 0.42)',
          fg: '#FFFFFF',
        };
    }
  }

  switch (tone) {
    case 'admin':
      return isDark
        ? { bg: 'rgba(125, 122, 255, 0.20)', border: 'rgba(146, 144, 255, 0.45)', fg: '#A7A5FF' }
        : { bg: 'rgba(88, 86, 214, 0.12)', border: 'rgba(88, 86, 214, 0.32)', fg: '#4B48C6' };
    case 'mod':
      return isDark
        ? { bg: 'rgba(10, 132, 255, 0.20)', border: 'rgba(64, 156, 255, 0.44)', fg: '#66B2FF' }
        : { bg: 'rgba(0, 122, 255, 0.11)', border: 'rgba(0, 122, 255, 0.30)', fg: '#0066D6' };
    case 'dev':
      return isDark
        ? { bg: 'rgba(48, 213, 200, 0.18)', border: 'rgba(72, 229, 216, 0.42)', fg: '#5CE6D8' }
        : { bg: 'rgba(13, 148, 136, 0.12)', border: 'rgba(13, 148, 136, 0.32)', fg: '#0F766E' };
    case 'vendor':
      return isDark
        ? { bg: 'rgba(255, 179, 64, 0.18)', border: 'rgba(255, 195, 96, 0.42)', fg: '#FFC46B' }
        : { bg: 'rgba(217, 119, 6, 0.11)', border: 'rgba(217, 119, 6, 0.30)', fg: '#B45309' };
    case 'bot':
      return isDark
        ? { bg: 'rgba(191, 90, 242, 0.20)', border: 'rgba(210, 128, 252, 0.42)', fg: '#DB9EFF' }
        : { bg: 'rgba(168, 85, 247, 0.12)', border: 'rgba(168, 85, 247, 0.30)', fg: '#7E22CE' };
    case 'warning':
      return isDark
        ? { bg: 'rgba(255, 69, 58, 0.20)', border: 'rgba(255, 105, 97, 0.46)', fg: '#FF7B73' }
        : { bg: 'rgba(255, 59, 48, 0.11)', border: 'rgba(255, 59, 48, 0.34)', fg: '#D7261E' };
    case 'muted':
      return isDark
        ? { bg: 'rgba(142, 142, 147, 0.18)', border: 'rgba(142, 142, 147, 0.34)', fg: '#98989F' }
        : { bg: 'rgba(142, 142, 147, 0.12)', border: 'rgba(142, 142, 147, 0.28)', fg: '#6C6C70' };
    case 'neutral':
    default:
      return isDark
        ? { bg: 'rgba(255, 255, 255, 0.10)', border: 'rgba(255, 255, 255, 0.22)', fg: '#D1D1D6' }
        : { bg: 'rgba(60, 60, 67, 0.08)', border: 'rgba(60, 60, 67, 0.20)', fg: '#48484A' };
  }
}

export interface RoleBadgesProps {
  badges?: readonly string[] | null;
  /** 若外层已渲染了 ProBadge，跳过重复的 PRO 徽章 */
  skipPro?: boolean;
  /** 个人主页彩色封面模式（半透明浅色胶囊） */
  onCover?: boolean;
  /** 紧凑列表最多展示前 N 枚身份徽章 */
  maxBadges?: number;
}

export function RoleBadges({
  badges,
  skipPro = false,
  onCover = false,
  maxBadges,
}: RoleBadgesProps) {
  const { colors } = useAppTheme();

  if (!badges || badges.length === 0) return null;

  const visuals: ResolvedBadgeVisual[] = [];
  const seenLabels = new Set<string>();
  for (const raw of badges) {
    const resolved = resolveAuthorBadgeVisual(raw);
    if (!resolved) continue;
    if (skipPro && resolved.label.toUpperCase() === 'PRO') continue;
    const key = resolved.label.toUpperCase();
    if (seenLabels.has(key)) continue;
    seenLabels.add(key);
    visuals.push(resolved);
  }

  if (visuals.length === 0) return null;
  const visibleVisuals =
    typeof maxBadges === 'number' && maxBadges > 0 ? visuals.slice(0, maxBadges) : visuals;

  return (
    <>
      {visibleVisuals.map((item) => {
        const palette = getToneColors(item.tone, colors.isDark, onCover);
        return (
          <View
            key={item.label}
            accessibilityLabel={`身份徽章 ${item.label}`}
            style={[
              styles.badge,
              onCover ? styles.badgeCover : null,
              {
                backgroundColor: palette.bg,
                borderColor: palette.border,
              },
            ]}
          >
            <Text
              style={[styles.text, onCover ? styles.textCover : null, { color: palette.fg }]}
              numberOfLines={1}
              allowFontScaling={false}
            >
              {item.label}
            </Text>
          </View>
        );
      })}
    </>
  );
}

const styles = StyleSheet.create({
  badge: {
    paddingHorizontal: 5,
    paddingVertical: 1.5,
    borderRadius: radius.soft,
    borderCurve: 'continuous',
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  badgeCover: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 999,
  },
  text: {
    fontSize: 9.5,
    lineHeight: 12,
    fontWeight: '700',
    letterSpacing: 0.25,
    includeFontPadding: false,
  },
  textCover: {
    fontSize: 10.5,
    lineHeight: 13,
  },
});
