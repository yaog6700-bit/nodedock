import React, {
  createContext,
  startTransition,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';
import { Appearance, Platform, useColorScheme } from 'react-native';

import { useAuth } from '@/store/AuthProvider';
import { getScopedPrefItem, setScopedPrefItem, STORAGE_KEYS } from '@/store/storage';
import {
  darkColors,
  FONT_SIZE_SCALE,
  getScaledTypography,
  isPresetAccentKey,
  lightColors,
  normalizeHexColor,
  resolveAccentColors,
  typography as baseTypography,
  type AccentColorKey,
  type AccentColorValue,
  type AppColors,
  type AppTypography,
  type FontSizeMode,
} from '@/theme/tokens';

import { setRuntimeExternalLinkMode, type ExternalLinkMode } from '@/utils/externalLink';

export type ThemeMode = 'system' | 'light' | 'dark';
export type ViewMode = 'card' | 'classic';
export type ReplyDisplayMode = 'flat' | 'quote' | 'thread';
export type ReplySortOrder = 'default' | 'latest';
export type ContentImageMode = 'compact' | 'full' | 'none';
export type { AccentColorKey, AccentColorValue, ExternalLinkMode, FontSizeMode };

interface AppThemeContextValue {
  colors: AppColors;
  typography: AppTypography;
  fontScale: number;
  fontSizeMode: FontSizeMode;
  setFontSizeMode: (mode: FontSizeMode) => void;
  accentColor: AccentColorValue;
  setAccentColor: (value: AccentColorValue) => void;
  themeMode: ThemeMode;
  setThemeMode: (mode: ThemeMode) => void;
  viewMode: ViewMode;
  setViewMode: (mode: ViewMode) => void;
  showTopicPreview: boolean;
  setShowTopicPreview: (enabled: boolean) => void;
  replyDisplayMode: ReplyDisplayMode;
  setReplyDisplayMode: (mode: ReplyDisplayMode) => void;
  replySortOrder: ReplySortOrder;
  setReplySortOrder: (order: ReplySortOrder) => void;
  replyQuoteMode: boolean;
  setReplyQuoteMode: (enabled: boolean) => void;
  externalLinkMode: ExternalLinkMode;
  setExternalLinkMode: (mode: ExternalLinkMode) => void;
  showHotTopics: boolean;
  setShowHotTopics: (enabled: boolean) => void;
  contentImageMode: ContentImageMode;
  setContentImageMode: (mode: ContentImageMode) => void;
  isThemeReady: boolean;
  resetTheme: () => void;
}

const AppThemeContext = createContext<AppThemeContextValue>({
  colors: lightColors,
  typography: baseTypography,
  fontScale: 1,
  fontSizeMode: 'standard',
  setFontSizeMode: () => {},
  accentColor: 'default',
  setAccentColor: () => {},
  themeMode: 'system',
  setThemeMode: () => {},
  viewMode: 'card',
  setViewMode: () => {},
  showTopicPreview: true,
  setShowTopicPreview: () => {},
  replyDisplayMode: 'flat',
  setReplyDisplayMode: () => {},
  replySortOrder: 'default',
  setReplySortOrder: () => {},
  replyQuoteMode: false,
  setReplyQuoteMode: () => {},
  externalLinkMode: 'in_app',
  setExternalLinkMode: () => {},
  showHotTopics: true,
  setShowHotTopics: () => {},
  contentImageMode: 'compact',
  setContentImageMode: () => {},
  isThemeReady: false,
  resetTheme: () => {},
});

export function AppThemeProvider({ children }: { children: React.ReactNode }) {
  const systemScheme = useColorScheme();
  const { accountKey, isHydrated } = useAuth();
  const [themeMode, setThemeModeState] = useState<ThemeMode>('system');
  const [viewMode, setViewModeState] = useState<ViewMode>('card');
  const [showTopicPreview, setShowTopicPreviewState] = useState(true);
  const [replyDisplayMode, setReplyDisplayModeState] = useState<ReplyDisplayMode>('flat');
  const [replySortOrder, setReplySortOrderState] = useState<ReplySortOrder>('default');
  const [fontSizeMode, setFontSizeModeState] = useState<FontSizeMode>('standard');
  const [accentColor, setAccentColorState] = useState<AccentColorValue>('default');
  const [externalLinkMode, setExternalLinkModeState] = useState<ExternalLinkMode>('in_app');
  const [showHotTopics, setShowHotTopicsState] = useState(true);
  const [contentImageMode, setContentImageModeState] = useState<ContentImageMode>('compact');
  const [isThemeReady, setIsThemeReady] = useState(false);

  useEffect(() => {
    if (!isHydrated) return;
    let active = true;
    (async () => {
      const [
        savedTheme,
        savedView,
        savedShowTopicPreview,
        savedReplyQuoteMode,
        savedReplySortOrder,
        savedFontSize,
        savedAccent,
        savedExternalLink,
        savedShowHotTopics,
        savedContentImageMode,
      ] = await Promise.all([
        getScopedPrefItem(STORAGE_KEYS.THEME_MODE, accountKey),
        getScopedPrefItem(STORAGE_KEYS.VIEW_MODE, accountKey),
        getScopedPrefItem(STORAGE_KEYS.SHOW_TOPIC_PREVIEW, accountKey),
        getScopedPrefItem(STORAGE_KEYS.REPLY_QUOTE_MODE, accountKey),
        getScopedPrefItem(STORAGE_KEYS.REPLY_SORT_ORDER, accountKey),
        getScopedPrefItem(STORAGE_KEYS.FONT_SIZE, accountKey),
        getScopedPrefItem(STORAGE_KEYS.ACCENT_COLOR, accountKey),
        getScopedPrefItem(STORAGE_KEYS.EXTERNAL_LINK_MODE, accountKey),
        getScopedPrefItem(STORAGE_KEYS.SHOW_HOT_TOPICS, accountKey),
        getScopedPrefItem(STORAGE_KEYS.CONTENT_IMAGE_MODE, accountKey),
      ]);
      if (!active) return;

      setThemeModeState(
        savedTheme === 'system' || savedTheme === 'light' || savedTheme === 'dark'
          ? savedTheme
          : 'system',
      );
      setViewModeState(savedView === 'card' || savedView === 'classic' ? savedView : 'card');
      setShowTopicPreviewState(savedShowTopicPreview !== '0');
      setReplyDisplayModeState(
        savedReplyQuoteMode === 'thread'
          ? 'thread'
          : savedReplyQuoteMode === 'quote' || savedReplyQuoteMode === '1'
            ? 'quote'
            : 'flat',
      );
      setReplySortOrderState(savedReplySortOrder === 'latest' ? 'latest' : 'default');
      setFontSizeModeState(
        savedFontSize === 'small' ||
          savedFontSize === 'standard' ||
          savedFontSize === 'large' ||
          savedFontSize === 'xlarge'
          ? savedFontSize
          : 'standard',
      );

      if (savedAccent === 'v2ex' || savedAccent === 'default') {
        setAccentColorState('default');
      } else if (savedAccent && isPresetAccentKey(savedAccent)) {
        setAccentColorState(savedAccent);
      } else if (savedAccent) {
        setAccentColorState(normalizeHexColor(savedAccent) ?? 'default');
      } else {
        setAccentColorState('default');
      }

      const resolvedLinkMode: ExternalLinkMode =
        savedExternalLink === 'external' ? 'external' : 'in_app';
      setExternalLinkModeState(resolvedLinkMode);
      setRuntimeExternalLinkMode(resolvedLinkMode);
      setShowHotTopicsState(savedShowHotTopics !== '0');
      setContentImageModeState(
        savedContentImageMode === 'full' || savedContentImageMode === 'none'
          ? savedContentImageMode
          : 'compact',
      );
      setIsThemeReady(true);
    })();
    return () => {
      active = false;
    };
  }, [accountKey, isHydrated]);

  const setThemeMode = useCallback(
    (mode: ThemeMode) => {
      setThemeModeState(mode);
      void setScopedPrefItem(STORAGE_KEYS.THEME_MODE, accountKey, mode);
    },
    [accountKey],
  );

  const setViewMode = useCallback(
    (mode: ViewMode) => {
      startTransition(() => {
        setViewModeState(mode);
      });
      void setScopedPrefItem(STORAGE_KEYS.VIEW_MODE, accountKey, mode);
    },
    [accountKey],
  );

  const setShowTopicPreview = useCallback(
    (enabled: boolean) => {
      startTransition(() => {
        setShowTopicPreviewState(enabled);
      });
      void setScopedPrefItem(STORAGE_KEYS.SHOW_TOPIC_PREVIEW, accountKey, enabled ? '1' : '0');
    },
    [accountKey],
  );

  const setReplyDisplayMode = useCallback(
    (mode: ReplyDisplayMode) => {
      setReplyDisplayModeState(mode);
      void setScopedPrefItem(STORAGE_KEYS.REPLY_QUOTE_MODE, accountKey, mode);
    },
    [accountKey],
  );

  const setReplySortOrder = useCallback(
    (order: ReplySortOrder) => {
      setReplySortOrderState(order);
      void setScopedPrefItem(STORAGE_KEYS.REPLY_SORT_ORDER, accountKey, order);
    },
    [accountKey],
  );

  const setReplyQuoteMode = useCallback(
    (enabled: boolean) => {
      setReplyDisplayMode(enabled ? 'quote' : 'flat');
    },
    [setReplyDisplayMode],
  );

  const replyQuoteMode = replyDisplayMode === 'quote';

  const setFontSizeMode = useCallback(
    (mode: FontSizeMode) => {
      startTransition(() => {
        setFontSizeModeState(mode);
      });
      void setScopedPrefItem(STORAGE_KEYS.FONT_SIZE, accountKey, mode);
    },
    [accountKey],
  );

  const setAccentColor = useCallback(
    (next: AccentColorValue) => {
      if (isPresetAccentKey(next)) {
        setAccentColorState(next);
        void setScopedPrefItem(STORAGE_KEYS.ACCENT_COLOR, accountKey, next);
        return;
      }
      const normalized = normalizeHexColor(next);
      if (normalized) {
        setAccentColorState(normalized);
        void setScopedPrefItem(STORAGE_KEYS.ACCENT_COLOR, accountKey, normalized);
      }
    },
    [accountKey],
  );

  const setExternalLinkMode = useCallback(
    (mode: ExternalLinkMode) => {
      setExternalLinkModeState(mode);
      setRuntimeExternalLinkMode(mode);
      void setScopedPrefItem(STORAGE_KEYS.EXTERNAL_LINK_MODE, accountKey, mode);
    },
    [accountKey],
  );

  const setShowHotTopics = useCallback(
    (enabled: boolean) => {
      setShowHotTopicsState(enabled);
      void setScopedPrefItem(STORAGE_KEYS.SHOW_HOT_TOPICS, accountKey, enabled ? '1' : '0');
    },
    [accountKey],
  );

  const setContentImageMode = useCallback(
    (mode: ContentImageMode) => {
      startTransition(() => {
        setContentImageModeState(mode);
      });
      void setScopedPrefItem(STORAGE_KEYS.CONTENT_IMAGE_MODE, accountKey, mode);
    },
    [accountKey],
  );

  const resetTheme = useCallback(() => {
    setThemeModeState('system');
    setViewModeState('card');
    setShowTopicPreviewState(true);
    setReplyDisplayModeState('flat');
    setReplySortOrderState('default');
    setFontSizeModeState('standard');
    setAccentColorState('default');
    setExternalLinkModeState('in_app');
    setRuntimeExternalLinkMode('in_app');
    setShowHotTopicsState(true);
    setContentImageModeState('compact');
  }, []);

  const resolvedDark = themeMode === 'dark' || (themeMode === 'system' && systemScheme === 'dark');
  const fontScale = FONT_SIZE_SCALE[fontSizeMode];

  useEffect(() => {
    if (!isThemeReady || Platform.OS === 'web') return;
    Appearance.setColorScheme(themeMode === 'system' ? 'unspecified' : themeMode);
  }, [isThemeReady, themeMode]);

  const colors = useMemo<AppColors>(() => {
    const baseColors = resolvedDark ? darkColors : lightColors;
    const resolvedAccent = resolveAccentColors(accentColor, resolvedDark);
    return {
      ...baseColors,
      brand: resolvedAccent.brand,
      brandPressed: resolvedAccent.brandPressed,
      link: resolvedAccent.brand,
    };
  }, [resolvedDark, accentColor]);

  const scaledTypography = useMemo(() => getScaledTypography(fontScale), [fontScale]);

  const value = useMemo<AppThemeContextValue>(
    () => ({
      colors,
      typography: scaledTypography,
      fontScale,
      fontSizeMode,
      setFontSizeMode,
      accentColor,
      setAccentColor,
      themeMode,
      setThemeMode,
      viewMode,
      setViewMode,
      showTopicPreview,
      setShowTopicPreview,
      replyDisplayMode,
      setReplyDisplayMode,
      replySortOrder,
      setReplySortOrder,
      replyQuoteMode,
      setReplyQuoteMode,
      externalLinkMode,
      setExternalLinkMode,
      showHotTopics,
      setShowHotTopics,
      contentImageMode,
      setContentImageMode,
      isThemeReady,
      resetTheme,
    }),
    [
      colors,
      scaledTypography,
      fontScale,
      fontSizeMode,
      setFontSizeMode,
      accentColor,
      setAccentColor,
      themeMode,
      setThemeMode,
      viewMode,
      setViewMode,
      showTopicPreview,
      setShowTopicPreview,
      replyDisplayMode,
      setReplyDisplayMode,
      replySortOrder,
      setReplySortOrder,
      replyQuoteMode,
      setReplyQuoteMode,
      externalLinkMode,
      setExternalLinkMode,
      showHotTopics,
      setShowHotTopics,
      contentImageMode,
      setContentImageMode,
      isThemeReady,
      resetTheme,
    ],
  );

  return <AppThemeContext.Provider value={value}>{children}</AppThemeContext.Provider>;
}

export function useAppTheme() {
  return useContext(AppThemeContext);
}
