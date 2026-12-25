export interface LevelBadgeVisual {
  tier: number;
  backgroundColor: string;
  backgroundImage: string;
  borderColor: string;
  textColor: string;
  subTextColor: string;
}

interface TierSpec {
  lightText: string;
  darkText: string;
  lightSubText: string;
  darkSubText: string;
  lightBg: string;
  darkBg: string;
  lightBorder: string;
  darkBorder: string;
  lightGradient: string;
  darkGradient: string;
}

const LEVEL_TIER_SPECS: Record<number, TierSpec> = {
  0: {
    lightText: '#5C616B',
    darkText: '#B4BAC4',
    lightSubText: '#767C87',
    darkSubText: '#9299A5',
    lightBg: 'rgba(120, 126, 138, 0.11)',
    darkBg: 'rgba(160, 168, 182, 0.14)',
    lightBorder: 'rgba(120, 126, 138, 0.22)',
    darkBorder: 'rgba(176, 184, 198, 0.22)',
    lightGradient:
      'linear-gradient(125deg, rgba(142, 148, 160, 0.12) 0%, rgba(108, 114, 126, 0.18) 100%)',
    darkGradient:
      'linear-gradient(125deg, rgba(176, 184, 198, 0.16) 0%, rgba(128, 136, 150, 0.12) 100%)',
  },
  1: {
    lightText: '#0F8A77',
    darkText: '#3EE0B5',
    lightSubText: '#237A6D',
    darkSubText: '#73D6BE',
    lightBg: 'rgba(16, 185, 129, 0.12)',
    darkBg: 'rgba(20, 184, 166, 0.16)',
    lightBorder: 'rgba(16, 185, 129, 0.26)',
    darkBorder: 'rgba(52, 211, 153, 0.28)',
    lightGradient:
      'linear-gradient(125deg, rgba(16, 185, 129, 0.13) 0%, rgba(20, 184, 166, 0.21) 100%)',
    darkGradient:
      'linear-gradient(125deg, rgba(52, 211, 153, 0.20) 0%, rgba(20, 184, 166, 0.14) 100%)',
  },
  2: {
    lightText: '#0B72C9',
    darkText: '#63B3FF',
    lightSubText: '#2C6EA8',
    darkSubText: '#8CC5FA',
    lightBg: 'rgba(14, 165, 233, 0.12)',
    darkBg: 'rgba(59, 130, 246, 0.17)',
    lightBorder: 'rgba(14, 165, 233, 0.26)',
    darkBorder: 'rgba(96, 165, 250, 0.28)',
    lightGradient:
      'linear-gradient(125deg, rgba(14, 165, 233, 0.13) 0%, rgba(59, 130, 246, 0.21) 100%)',
    darkGradient:
      'linear-gradient(125deg, rgba(56, 189, 248, 0.20) 0%, rgba(59, 130, 246, 0.15) 100%)',
  },
  3: {
    lightText: '#5A4AE3',
    darkText: '#B29CFF',
    lightSubText: '#6A5EC2',
    darkSubText: '#C5B6FA',
    lightBg: 'rgba(99, 102, 241, 0.12)',
    darkBg: 'rgba(139, 92, 246, 0.18)',
    lightBorder: 'rgba(99, 102, 241, 0.27)',
    darkBorder: 'rgba(167, 139, 250, 0.30)',
    lightGradient:
      'linear-gradient(125deg, rgba(99, 102, 241, 0.13) 0%, rgba(139, 92, 246, 0.22) 100%)',
    darkGradient:
      'linear-gradient(125deg, rgba(129, 140, 248, 0.21) 0%, rgba(168, 85, 247, 0.16) 100%)',
  },
  4: {
    lightText: '#C05A08',
    darkText: '#FFC14D',
    lightSubText: '#A85F20',
    darkSubText: '#F5CB7A',
    lightBg: 'rgba(245, 158, 11, 0.14)',
    darkBg: 'rgba(245, 158, 11, 0.18)',
    lightBorder: 'rgba(245, 158, 11, 0.30)',
    darkBorder: 'rgba(251, 191, 36, 0.30)',
    lightGradient:
      'linear-gradient(125deg, rgba(245, 158, 11, 0.15) 0%, rgba(249, 115, 22, 0.23) 100%)',
    darkGradient:
      'linear-gradient(125deg, rgba(251, 191, 36, 0.22) 0%, rgba(249, 115, 22, 0.16) 100%)',
  },
  5: {
    lightText: '#D61F4B',
    darkText: '#FF7A95',
    lightSubText: '#B53856',
    darkSubText: '#FAA0B2',
    lightBg: 'rgba(244, 63, 94, 0.13)',
    darkBg: 'rgba(244, 63, 94, 0.18)',
    lightBorder: 'rgba(244, 63, 94, 0.28)',
    darkBorder: 'rgba(251, 113, 133, 0.30)',
    lightGradient:
      'linear-gradient(125deg, rgba(244, 63, 94, 0.14) 0%, rgba(236, 72, 153, 0.22) 100%)',
    darkGradient:
      'linear-gradient(125deg, rgba(251, 113, 133, 0.22) 0%, rgba(236, 72, 153, 0.16) 100%)',
  },
  6: {
    lightText: '#8E2DE2',
    darkText: '#F093FB',
    lightSubText: '#9B4DCA',
    darkSubText: '#F6B8E6',
    lightBg: 'rgba(168, 85, 247, 0.14)',
    darkBg: 'rgba(192, 132, 252, 0.19)',
    lightBorder: 'rgba(192, 38, 211, 0.28)',
    darkBorder: 'rgba(232, 121, 249, 0.34)',
    lightGradient:
      'linear-gradient(120deg, rgba(168, 85, 247, 0.16) 0%, rgba(236, 72, 153, 0.19) 55%, rgba(245, 158, 11, 0.20) 100%)',
    darkGradient:
      'linear-gradient(120deg, rgba(192, 132, 252, 0.24) 0%, rgba(244, 114, 182, 0.20) 55%, rgba(251, 191, 36, 0.18) 100%)',
  },
};

export function normalizeLevelTier(rank?: number | null): number {
  if (typeof rank !== 'number' || !Number.isFinite(rank) || rank <= 0) {
    return 0;
  }
  return Math.min(6, Math.max(0, Math.floor(rank)));
}

/**
 * 原创分段等级视觉配色（Lv.0 中性灰 → Lv.1 薄荷青 → Lv.2 蔚蓝 → Lv.3 靛紫 → Lv.4 琥珀橙 → Lv.5 珊瑚红 → Lv.6+ 流光金紫）。
 * 同时兼容浅色与纯黑夜间模式，配合 React Native 原生 `experimental_backgroundImage` 微渐变渲染。
 */
export function getLevelBadgeVisual(
  rank: number | null | undefined,
  isDark: boolean,
): LevelBadgeVisual {
  const tier = normalizeLevelTier(rank);
  const spec = LEVEL_TIER_SPECS[tier] ?? LEVEL_TIER_SPECS[0];
  return {
    tier,
    backgroundColor: isDark ? spec.darkBg : spec.lightBg,
    backgroundImage: isDark ? spec.darkGradient : spec.lightGradient,
    borderColor: isDark ? spec.darkBorder : spec.lightBorder,
    textColor: isDark ? spec.darkText : spec.lightText,
    subTextColor: isDark ? spec.darkSubText : spec.lightSubText,
  };
}
