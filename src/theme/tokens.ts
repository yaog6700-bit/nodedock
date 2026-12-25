import { Platform, type TextStyle } from 'react-native';

export const palette = {
  // Brand & Semantic (from DESIGN.md)
  brandRed: '#FF4500',
  brandRedPressed: '#CC3700',
  alertRed: '#FF585B',
  upvote: '#FF8717',
  upvoteDark: '#FFAA66',
  downvote: '#7193FF',
  downvoteDark: '#9494FF',
  successGreen: '#46D160',
  warningYellow: '#FFB000',
  textLink: '#0079D3',
  nodeDefault: '#0079D3',

  // Light
  canvasLight: '#F6F7F8',
  cardLight: '#FFFFFF',
  surface2Light: '#F2F3F5',
  dividerLight: '#EDEFF1',
  textPrimaryLight: '#1A1A1B',
  textSecondaryLight: '#7C7C7C',
  textVisitedLight: '#8E8E93',
  textTertiaryLight: '#AFAFAF',
  iconInactiveLight: '#878A8C',

  // Dark
  canvasDark: '#1A1A1B',
  cardDark: '#272729',
  surface2Dark: '#343536',
  dividerDark: '#343536',
  textPrimaryDark: '#D7DADC',
  textSecondaryDark: '#818384',
  textVisitedDark: '#75777A',
  textTertiaryDark: '#57595B',
  iconInactiveDark: '#818384',
} as const;

export interface AppColors {
  brand: string;
  brandPressed: string;
  alert: string;
  accentWarm: string;
  accentCool: string;
  success: string;
  warning: string;
  link: string;
  canvas: string;
  card: string;
  surface2: string;
  divider: string;
  textPrimary: string;
  textSecondary: string;
  textVisited: string;
  textTertiary: string;
  iconInactive: string;
  tabBarBg: string;
  isDark: boolean;
}

export const lightColors: AppColors = {
  brand: palette.brandRed,
  brandPressed: palette.brandRedPressed,
  alert: palette.alertRed,
  accentWarm: palette.upvote,
  accentCool: palette.downvote,
  success: palette.successGreen,
  warning: palette.warningYellow,
  link: palette.textLink,
  canvas: palette.canvasLight,
  card: palette.cardLight,
  surface2: palette.surface2Light,
  divider: palette.dividerLight,
  textPrimary: palette.textPrimaryLight,
  textSecondary: palette.textSecondaryLight,
  textVisited: palette.textVisitedLight,
  textTertiary: palette.textTertiaryLight,
  iconInactive: palette.iconInactiveLight,
  tabBarBg: palette.cardLight,
  isDark: false,
};

export const darkColors: AppColors = {
  brand: palette.brandRed,
  brandPressed: palette.brandRedPressed,
  alert: palette.alertRed,
  accentWarm: palette.upvoteDark,
  accentCool: palette.downvoteDark,
  success: palette.successGreen,
  warning: palette.warningYellow,
  link: '#4CA3F6',
  canvas: palette.canvasDark,
  card: palette.cardDark,
  surface2: palette.surface2Dark,
  divider: palette.dividerDark,
  textPrimary: palette.textPrimaryDark,
  textSecondary: palette.textSecondaryDark,
  textVisited: palette.textVisitedDark,
  textTertiary: palette.textTertiaryDark,
  iconInactive: palette.iconInactiveDark,
  tabBarBg: palette.canvasDark,
  isDark: true,
};

export const spacing = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 20,
  xxl: 24,
} as const;

export const radius = {
  none: 0,
  soft: 4,
  md: 8,
  card: 16,
  pill: 999,
} as const;

const monoFont = Platform.select({
  ios: 'Menlo',
  android: 'monospace',
  default: 'monospace',
});

export const typography = {
  largeTitle: { fontSize: 22, fontWeight: '700', lineHeight: 30, letterSpacing: -0.3 },
  navTitle: { fontSize: 17, fontWeight: '600', lineHeight: 22, letterSpacing: -0.2 },
  postTitle: { fontSize: 17, fontWeight: '600', lineHeight: 24, letterSpacing: -0.2 },
  body: { fontSize: 16, fontWeight: '400', lineHeight: 25, letterSpacing: -0.1 },
  metadata: { fontSize: 13, fontWeight: '400', lineHeight: 18 },
  username: { fontSize: 14, fontWeight: '600', lineHeight: 18 },
  nodePill: { fontSize: 12, fontWeight: '600', lineHeight: 16, letterSpacing: 0.1 },
  button: { fontSize: 15, fontWeight: '600', lineHeight: 20 },
  sectionHeader: {
    fontSize: 13,
    fontWeight: '700',
    lineHeight: 18,
    letterSpacing: 0.4,
    textTransform: 'uppercase',
  },
  code: { fontFamily: monoFont, fontSize: 14, lineHeight: 21 },
} satisfies Record<string, TextStyle>;

export type AppTypography = typeof typography;

export type FontSizeMode = 'small' | 'standard' | 'large' | 'xlarge';

export type AccentColorKey = 'default' | 'blue' | 'green' | 'red' | 'orange';
export type AccentColorValue = AccentColorKey | `#${string}`;

export interface AccentColorPreset {
  key: AccentColorKey;
  label: string;
  light: string;
  lightPressed: string;
  dark: string;
  darkPressed: string;
}

export const ACCENT_COLOR_PRESETS: AccentColorPreset[] = [
  {
    key: 'default',
    label: '默认',
    light: '#333344',
    lightPressed: '#222230',
    dark: '#8E8EA8',
    darkPressed: '#777792',
  },
  {
    key: 'blue',
    label: '推特蓝',
    light: '#1D9BF0',
    lightPressed: '#1A8CD8',
    dark: '#1D9BF0',
    darkPressed: '#1A8CD8',
  },
  {
    key: 'green',
    label: '微信绿',
    light: '#07C160',
    lightPressed: '#06AD56',
    dark: '#07C160',
    darkPressed: '#06AD56',
  },
  {
    key: 'red',
    label: '小红书红',
    light: '#FF2442',
    lightPressed: '#E01E38',
    dark: '#FF2442',
    darkPressed: '#E01E38',
  },
  {
    key: 'orange',
    label: '经典橙',
    light: '#FF4500',
    lightPressed: '#CC3700',
    dark: '#FF5A1F',
    darkPressed: '#D94512',
  },
];

export function normalizeHexColor(input: string): `#${string}` | null {
  const cleaned = input.trim().replace(/^#/, '');
  if (/^[0-9a-fA-F]{3}$/.test(cleaned)) {
    const expanded = cleaned
      .split('')
      .map((ch) => ch + ch)
      .join('');
    return `#${expanded.toUpperCase()}`;
  }
  if (/^[0-9a-fA-F]{6}$/.test(cleaned)) {
    return `#${cleaned.toUpperCase()}`;
  }
  if (/^[0-9a-fA-F]{8}$/.test(cleaned)) {
    // Strip alpha channel from #RRGGBBAA (e.g. SwiftUI ColorPicker output)
    return `#${cleaned.slice(0, 6).toUpperCase()}`;
  }
  return null;
}

function darkenHexColor(hex: `#${string}`, factor = 0.82): string {
  const raw = hex.slice(1);
  const r = Math.max(0, Math.min(255, Math.round(parseInt(raw.slice(0, 2), 16) * factor)));
  const g = Math.max(0, Math.min(255, Math.round(parseInt(raw.slice(2, 4), 16) * factor)));
  const b = Math.max(0, Math.min(255, Math.round(parseInt(raw.slice(4, 6), 16) * factor)));
  const toHex = (n: number) => n.toString(16).padStart(2, '0').toUpperCase();
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

export function isPresetAccentKey(value: string): value is AccentColorKey {
  return ACCENT_COLOR_PRESETS.some((p) => p.key === value);
}

export function resolveAccentColors(
  value: AccentColorValue,
  isDark: boolean,
): { brand: string; brandPressed: string } {
  const preset = ACCENT_COLOR_PRESETS.find((p) => p.key === value);
  if (preset) {
    return {
      brand: isDark ? preset.dark : preset.light,
      brandPressed: isDark ? preset.darkPressed : preset.lightPressed,
    };
  }
  const normalized = normalizeHexColor(value);
  if (normalized) {
    return {
      brand: normalized,
      brandPressed: darkenHexColor(normalized, 0.82),
    };
  }
  const fallback = ACCENT_COLOR_PRESETS[0];
  return {
    brand: isDark ? fallback.dark : fallback.light,
    brandPressed: isDark ? fallback.darkPressed : fallback.lightPressed,
  };
}

export const FONT_SIZE_SCALE: Record<FontSizeMode, number> = {
  small: 0.9,
  standard: 1,
  large: 1.12,
  xlarge: 1.25,
};

function scaleTextStyle<T extends TextStyle>(style: T, scale: number): T {
  if (scale === 1) return style;
  return {
    ...style,
    fontSize: style.fontSize ? Math.round(style.fontSize * scale) : style.fontSize,
    lineHeight: style.lineHeight ? Math.round(style.lineHeight * scale) : style.lineHeight,
  };
}

const scaledTypographyCache = new Map<number, AppTypography>();

export function getScaledTypography(scale: number): AppTypography {
  if (scale === 1) return typography;
  const cached = scaledTypographyCache.get(scale);
  if (cached) return cached;
  const scaled: AppTypography = {
    largeTitle: scaleTextStyle(typography.largeTitle, scale),
    navTitle: scaleTextStyle(typography.navTitle, scale),
    postTitle: scaleTextStyle(typography.postTitle, scale),
    body: scaleTextStyle(typography.body, scale),
    metadata: scaleTextStyle(typography.metadata, scale),
    username: scaleTextStyle(typography.username, scale),
    nodePill: scaleTextStyle(typography.nodePill, scale),
    button: scaleTextStyle(typography.button, scale),
    sectionHeader: scaleTextStyle(typography.sectionHeader, scale),
    code: scaleTextStyle(typography.code, scale),
  };
  scaledTypographyCache.set(scale, scaled);
  return scaled;
}
