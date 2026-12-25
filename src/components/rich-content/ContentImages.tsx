import Ionicons from '@react-native-vector-icons/ionicons';
import * as Haptics from 'expo-haptics';
import { Image, type ImageLoadEventData } from 'expo-image';
import React, { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
  type ViewStyle,
} from 'react-native';

import {
  NativeMediaContextMenu,
  runNativeMediaAction,
} from '@/components/rich-content/NativeMediaContextMenu';
import { upgradeInsecureImageUrl } from '@/components/rich-content/imageUrl';
import {
  isSmallEmojiSize,
  MAX_IMAGE_HEIGHT,
  type ImageSize,
} from '@/components/rich-content/types';
import { useImageAutoLoadAllowed } from '@/hooks/useImageAutoLoad';
import { useAppTheme } from '@/theme/ThemeProvider';
import { radius, spacing } from '@/theme/tokens';
import {
  extractReportUrlFromAnsi,
  getAnsiTerminalSource,
  isAnsiTerminalImageUrl,
  stripAnsiControlSequences,
} from '@/utils/ansiTerminal';
import { canNativeRasterizeSvg, canNativeRenderAnsiTerminal } from '@/utils/cookieBridge';
import { openExternalUrl } from '@/utils/externalLink';
import { showActionMenu } from '@/utils/moderationActions';
import {
  buildNodeSeekImageSource,
  ensureRasterizedSvgUri,
  ensureRenderedAnsiTerminalUri,
  getCachedRasterizedSvg,
  getCachedRenderedAnsiTerminal,
  isNodeSeekStickerUrl,
  isSvgImageUrl,
  recoverSvgOrProtectedImageUri,
  useNodeSeekCookieVersion,
} from '@/utils/nodeseekImage';

const STICKER_DEFAULT_SIZE = 42;
const STICKER_MAX_SIZE = 52;
const REPORT_URL_HINT_REGEX =
  /(?:^|\.)(?:check\.place|nodequality\.(?:com|org)|tcpquality\.[a-z0-9.-]+)$/i;

function isReportHostImageUrl(rawUri: string): boolean {
  try {
    const host = new URL(rawUri).hostname.toLowerCase();
    return REPORT_URL_HINT_REGEX.test(host);
  } catch {
    return /check\.place|nodequality\.(?:com|org)|tcpquality\./i.test(rawUri);
  }
}

function isReportStyleImageUrl(rawUri: string, isSvg: boolean, isAnsiTerminal: boolean): boolean {
  if (isSvg || isAnsiTerminal) return true;
  return isReportHostImageUrl(rawUri);
}

interface BlockImageProps {
  uri: string;
  allUris?: readonly string[];
  alt?: string;
  maxWidth: number;
  /** 标签页/折叠块/测评报告内优先按容器 100% 宽度等比撑满，避免竖长图被 MAX_IMAGE_HEIGHT 挤成窄条 */
  preferFullWidth?: boolean;
  cachedSize?: ImageSize;
  onMeasure: (uri: string, size: ImageSize) => void;
  onPress: (uri: string) => void;
}

export function BlockImage({
  uri: rawUri,
  allUris,
  alt,
  maxWidth,
  preferFullWidth = false,
  cachedSize,
  onMeasure,
  onPress,
}: BlockImageProps) {
  const uri = upgradeInsecureImageUrl(rawUri);
  const { colors, typography, contentImageMode } = useAppTheme();
  const cookieVersion = useNodeSeekCookieVersion();
  const isSticker = isNodeSeekStickerUrl(uri);
  const isAnsiTerminal = !isSticker && isAnsiTerminalImageUrl(uri);
  const isSvg = !isSticker && !isAnsiTerminal && isSvgImageUrl(uri);
  const isReportHost = !isSticker && !isAnsiTerminal && isReportHostImageUrl(uri);
  const useNativeAnsiRender = isAnsiTerminal && canNativeRenderAnsiTerminal();
  const useNativeSvgRaster = (isSvg || isReportHost) && canNativeRasterizeSvg();
  const initialAnsiHit = useNativeAnsiRender ? getCachedRenderedAnsiTerminal(uri) : undefined;
  const initialSvgHit = useNativeSvgRaster ? getCachedRasterizedSvg(uri) : undefined;
  const initialNativeHit = initialAnsiHit ?? initialSvgHit;

  const [overrideUri, setOverrideUri] = useState<string | null>(initialNativeHit?.uri ?? null);
  const [svgRasterFallback, setSvgRasterFallback] = useState(false);
  const [recovering, setRecovering] = useState(false);
  const [failed, setFailed] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const mountedRef = useRef(true);
  const latestUriRef = useRef(uri);
  latestUriRef.current = uri;
  const menuCooldownUntilRef = useRef(0);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  const autoLoadAllowed = useImageAutoLoadAllowed();
  const [forceLoad, setForceLoad] = useState(false);
  // 每次「点击重试」加一，作为 Image 的 key 强制重新请求（失败结果本身不会进缓存）
  const [retryCount, setRetryCount] = useState(0);

  useEffect(() => {
    const hit = useNativeAnsiRender
      ? getCachedRenderedAnsiTerminal(uri)
      : useNativeSvgRaster
        ? getCachedRasterizedSvg(uri)
        : undefined;
    setOverrideUri(hit?.uri ?? null);
    setSvgRasterFallback(false);
    setRecovering(false);
    setFailed(false);
    setLoaded(false);
    if (
      hit &&
      hit.width > 0 &&
      hit.height > 0 &&
      (cachedSize?.width !== hit.width || cachedSize.height !== hit.height)
    ) {
      onMeasure(uri, { width: hit.width, height: hit.height });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [uri, cookieVersion, useNativeAnsiRender, useNativeSvgRaster]);

  const shouldLoadImage =
    isSticker || isAnsiTerminal || (contentImageMode !== 'none' && (autoLoadAllowed || forceLoad));

  useEffect(() => {
    if (!useNativeAnsiRender || overrideUri || failed) {
      return;
    }
    let cancelled = false;
    void ensureRenderedAnsiTerminalUri(uri).then((res) => {
      if (cancelled) return;
      if (res && res.uri) {
        setOverrideUri(res.uri);
        if (res.width > 0 && res.height > 0) {
          onMeasure(uri, { width: res.width, height: res.height });
        }
      } else {
        setFailed(true);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [useNativeAnsiRender, overrideUri, failed, uri, retryCount, onMeasure]);

  useEffect(() => {
    if (!useNativeSvgRaster || !shouldLoadImage || overrideUri || svgRasterFallback) {
      return;
    }
    let cancelled = false;
    void ensureRasterizedSvgUri(uri).then((res) => {
      if (cancelled) return;
      if (res && res.uri) {
        setOverrideUri(res.uri);
        if (res.width > 0 && res.height > 0) {
          onMeasure(uri, { width: res.width, height: res.height });
        }
      } else {
        setSvgRasterFallback(true);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [
    useNativeSvgRaster,
    shouldLoadImage,
    overrideUri,
    svgRasterFallback,
    uri,
    retryCount,
    onMeasure,
  ]);

  const handleLoad = (event: ImageLoadEventData) => {
    setLoaded(true);
    const { width, height } = event.source;
    if (width > 0 && height > 0 && (cachedSize?.width !== width || cachedSize.height !== height)) {
      onMeasure(uri, { width, height });
    }
  };

  const handleError = () => {
    if (isAnsiTerminal) {
      setFailed(true);
      return;
    }
    if (recovering || overrideUri) {
      setFailed(true);
      return;
    }
    const targetUri = uri;
    setRecovering(true);
    void recoverSvgOrProtectedImageUri(targetUri).then((recovered) => {
      if (!mountedRef.current || latestUriRef.current !== targetUri) {
        return;
      }
      if (recovered) {
        setOverrideUri(recovered);
      } else {
        setFailed(true);
      }
    });
  };

  if (failed) {
    if (isSticker) {
      return (
        <Text style={[typography.body, { color: colors.textSecondary }]}>
          {alt ? `[${alt}]` : '[表情]'}
        </Text>
      );
    }

    return (
      <View
        style={[
          styles.imageFallback,
          { backgroundColor: colors.surface2, borderColor: colors.divider },
        ]}
      >
        <Pressable
          onPress={() => {
            void Haptics.selectionAsync();
            setOverrideUri(null);
            setSvgRasterFallback(false);
            setRecovering(false);
            setFailed(false);
            setRetryCount((n) => n + 1);
          }}
          accessibilityRole="button"
          accessibilityLabel="图片加载失败，点击重试"
          style={({ pressed }) => [styles.retryRow, { opacity: pressed ? 0.6 : 1 }]}
        >
          <Ionicons name="refresh" size={16} color={colors.brand} />
          <Text
            style={[typography.metadata, styles.imageFallbackText, { color: colors.textSecondary }]}
            numberOfLines={1}
          >
            {alt ? `${alt} · 加载失败，点击重试` : '图片加载失败，点击重试'}
          </Text>
        </Pressable>
        <Pressable
          hitSlop={8}
          onPress={() => {
            void Haptics.selectionAsync();
            const ansiSrc = isAnsiTerminal ? getAnsiTerminalSource(uri) : undefined;
            const externalTarget = ansiSrc ? extractReportUrlFromAnsi(ansiSrc) : uri;
            if (externalTarget) {
              void openExternalUrl(externalTarget);
            }
          }}
          accessibilityRole="button"
          accessibilityLabel="在浏览器中打开图片"
        >
          <Ionicons name="open-outline" size={16} color={colors.textTertiary} />
        </Pressable>
      </View>
    );
  }

  // 仅 Wi-Fi 加载：蜂窝网络下先显示占位，用户点「仍然加载」后再请求（本地离线渲染的 ANSI 终端报告无需网络，始终直接渲染）
  if (
    !isSticker &&
    !isAnsiTerminal &&
    contentImageMode !== 'none' &&
    !autoLoadAllowed &&
    !forceLoad
  ) {
    return (
      <View
        style={[
          styles.wifiPlaceholder,
          { backgroundColor: colors.surface2, borderColor: colors.divider },
        ]}
      >
        <Ionicons name="cellular-outline" size={16} color={colors.textSecondary} />
        <Text
          style={[typography.metadata, styles.imageFallbackText, { color: colors.textSecondary }]}
          numberOfLines={1}
        >
          {alt ? `图片：${alt}` : '非 Wi-Fi 网络，图片未加载'}
        </Text>
        <Pressable
          hitSlop={8}
          onPress={() => {
            void Haptics.selectionAsync();
            setForceLoad(true);
          }}
          accessibilityRole="button"
          accessibilityLabel="仍然加载图片"
          style={({ pressed }) => [
            styles.wifiLoadBtn,
            { backgroundColor: `${colors.brand}16`, opacity: pressed ? 0.7 : 1 },
          ]}
        >
          <Text style={[typography.metadata, { color: colors.brand, fontWeight: '600' }]}>
            仍然加载
          </Text>
        </Pressable>
      </View>
    );
  }

  if (!isSticker && !isAnsiTerminal && contentImageMode === 'none') {
    return (
      <Pressable
        onPress={() => {
          void Haptics.selectionAsync();
          onPress(uri);
        }}
        accessibilityRole="imagebutton"
        accessibilityLabel={alt || '点击查看图片'}
        style={({ pressed }) => [
          styles.imageFallback,
          {
            backgroundColor: colors.surface2,
            borderColor: colors.divider,
            opacity: pressed ? 0.7 : 1,
          },
        ]}
      >
        <Ionicons name="image-outline" size={16} color={colors.brand} />
        <Text
          style={[typography.metadata, styles.imageFallbackText, { color: colors.link }]}
          numberOfLines={1}
        >
          {alt ? `查看图片：${alt}` : '点击查看图片'}
        </Text>
      </Pressable>
    );
  }

  if (isAnsiTerminal && !canNativeRenderAnsiTerminal()) {
    const plainAnsi = stripAnsiControlSequences(getAnsiTerminalSource(uri) ?? '');
    return (
      <View style={styles.ansiFallbackBox}>
        <Text style={[typography.code, styles.ansiFallbackText]} selectable>
          {plainAnsi}
        </Text>
      </View>
    );
  }

  if (useNativeAnsiRender && !overrideUri) {
    return (
      <View style={styles.ansiLoadingBox}>
        <ActivityIndicator size="small" color="#D3D7CF" />
        <Text style={[typography.metadata, styles.ansiLoadingLabel]}>正在生成报告图片…</Text>
      </View>
    );
  }

  if (useNativeSvgRaster && !overrideUri && !svgRasterFallback) {
    return (
      <View
        style={[
          styles.svgLoadingBox,
          {
            backgroundColor: colors.surface2,
            borderColor: colors.divider,
          },
        ]}
      >
        <ActivityIndicator size="small" color={colors.textSecondary} />
      </View>
    );
  }

  const effectiveSize = cachedSize ?? initialNativeHit;
  const fullWidthReport = preferFullWidth || isReportStyleImageUrl(uri, isSvg, isAnsiTerminal);

  let frameSize: ViewStyle = isSticker
    ? { width: STICKER_DEFAULT_SIZE, height: STICKER_DEFAULT_SIZE }
    : { width: '100%', height: fullWidthReport ? 240 : 160 };
  let innerWidth: number | '100%' = '100%';
  let innerHeight: number | '100%' = '100%';
  let isSmall = isSticker;

  if (effectiveSize && effectiveSize.width > 0 && effectiveSize.height > 0) {
    const { width, height } = effectiveSize;
    if (isSticker) {
      const scale = Math.min(1, STICKER_MAX_SIZE / Math.max(width, height, 1));
      const scaledW = Math.max(24, Math.round(width * scale));
      const scaledH = Math.max(24, Math.round(height * scale));
      frameSize = { width: scaledW, height: scaledH };
      innerWidth = scaledW;
      innerHeight = scaledH;
      isSmall = true;
    } else {
      isSmall = !fullWidthReport && isSmallEmojiSize({ width, height });
      if (isSmall) {
        frameSize = { width: Math.max(16, width), height: Math.max(16, height) };
      } else if (contentImageMode === 'full' || fullWidthReport) {
        frameSize = { width: '100%', aspectRatio: width / height };
      } else {
        const scale = Math.min(1, maxWidth / width, MAX_IMAGE_HEIGHT / height);
        const scaledW = Math.max(16, Math.round(width * scale));
        const scaledH = Math.max(16, Math.round(height * scale));
        frameSize = { width: '100%', height: scaledH };
        innerWidth = scaledW;
        innerHeight = scaledH;
      }
    }
  }

  const source = overrideUri?.startsWith('data:')
    ? { uri: overrideUri, cacheKey: `${uri}#svg-v4` }
    : overrideUri?.startsWith('file:')
      ? { uri: overrideUri, cacheKey: `${uri}#png-v4` }
      : buildNodeSeekImageSource(overrideUri ?? uri);

  if (isSticker) {
    return (
      <View style={[styles.blockImageWrap, styles.smallImageWrap, frameSize]}>
        <Image
          key={retryCount}
          source={source}
          style={{ width: innerWidth, maxWidth: '100%', height: innerHeight }}
          contentFit="contain"
          transition={120}
          onLoad={handleLoad}
          onError={handleError}
        />
      </View>
    );
  }

  const actionUri = overrideUri && /^https?:\/\//i.test(overrideUri) ? overrideUri : uri;

  const handleFallbackLongPress = () => {
    if (Platform.OS === 'ios' || isSmall) return;
    void Haptics.selectionAsync();
    showActionMenu(undefined, undefined, [
      {
        label: '保存图片到相册',
        onPress: () => runNativeMediaAction({ action: 'save', uri: actionUri, allUris }),
      },
      ...(allUris && allUris.length > 1
        ? [
            {
              label: `保存全部 ${allUris.length} 张`,
              onPress: () => runNativeMediaAction({ action: 'saveAll', uri: actionUri, allUris }),
            },
          ]
        : []),
      {
        label: '分享图片',
        onPress: () => runNativeMediaAction({ action: 'share', uri: actionUri }),
      },
      {
        label: '在浏览器中打开',
        onPress: () => runNativeMediaAction({ action: 'openBrowser', uri: actionUri }),
      },
    ]);
  };

  return (
    <NativeMediaContextMenu
      uri={actionUri}
      allUris={allUris}
      previewCornerRadius={isSmall ? radius.soft : radius.md}
      enabled={!isSmall}
      detectQrReady={loaded}
      onMenuActiveChange={(active) => {
        menuCooldownUntilRef.current = active ? Number.MAX_SAFE_INTEGER : Date.now() + 260;
      }}
      style={frameSize}
    >
      <Pressable
        onPress={() => {
          if (Date.now() < menuCooldownUntilRef.current) return;
          void Haptics.selectionAsync();
          onPress(uri);
        }}
        onLongPress={Platform.OS === 'ios' ? undefined : handleFallbackLongPress}
        accessibilityRole="imagebutton"
        accessibilityLabel={alt || '查看图片'}
        style={({ pressed }) => [
          styles.blockImageWrap,
          isSmall
            ? styles.smallImageWrap
            : {
                backgroundColor: isAnsiTerminal ? '#282c34' : colors.surface2,
                borderColor: colors.divider,
              },
          styles.fillFrame,
          { opacity: pressed ? 0.92 : 1 },
        ]}
      >
        <Image
          key={retryCount}
          source={source}
          style={{ width: innerWidth, maxWidth: '100%', height: innerHeight }}
          contentFit="contain"
          transition={180}
          onLoad={handleLoad}
          onError={handleError}
        />
      </Pressable>
    </NativeMediaContextMenu>
  );
}

const styles = StyleSheet.create({
  fillFrame: {
    width: '100%',
    height: '100%',
  },
  blockImageWrap: {
    alignSelf: 'flex-start',
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.md,
    borderCurve: 'continuous',
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
  },
  smallImageWrap: {
    borderRadius: radius.soft,
    borderWidth: 0,
    backgroundColor: 'transparent',
    overflow: 'hidden',
  },
  imageFallback: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
  },
  imageFallbackText: {
    flex: 1,
  },
  retryRow: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  wifiPlaceholder: {
    alignSelf: 'stretch',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderRadius: radius.md,
    borderCurve: 'continuous',
    borderWidth: StyleSheet.hairlineWidth,
  },
  wifiLoadBtn: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: radius.pill,
  },
  svgLoadingBox: {
    width: '100%',
    height: 220,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.md,
    borderCurve: 'continuous',
    borderWidth: StyleSheet.hairlineWidth,
  },
  ansiLoadingBox: {
    width: '100%',
    height: 300,
    backgroundColor: '#282c34',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    borderRadius: radius.md,
    borderCurve: 'continuous',
  },
  ansiLoadingLabel: {
    color: '#D3D7CF',
  },
  ansiFallbackBox: {
    width: '100%',
    backgroundColor: '#282c34',
    padding: spacing.md,
    borderRadius: radius.md,
    borderCurve: 'continuous',
  },
  ansiFallbackText: {
    color: '#EEEEEC',
    fontSize: 12,
    lineHeight: 17,
  },
});
