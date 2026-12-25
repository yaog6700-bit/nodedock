import Ionicons from '@react-native-vector-icons/ionicons';
import * as Haptics from 'expo-haptics';
import { Image as ExpoImage } from 'expo-image';
import React, { useCallback, useMemo, useRef, useState } from 'react';
import {
  type LayoutChangeEvent,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import {
  EnrichedMarkdownText,
  type MarkdownImageBlock,
  type MarkdownRenderers,
  type MarkdownStyle,
  type TextContextMenuItem,
  type TextSelectionMenuConfig,
} from 'react-native-enriched-markdown';

import { DEFAULT_API_HOST, stripHtml } from '@/api';
import { openBase64Decode } from '@/components/Base64DecodeModal';
import { Base64DecodeBar } from '@/components/rich-content/Base64DecodeBar';
import { BlockImage } from '@/components/rich-content/ContentImages';
import {
  parseNodeSeekContainerBlocks,
  type RichCalloutVariant,
  type RichContainerBlock,
} from '@/components/rich-content/containerBlocks';
import { ImageGalleryModal } from '@/components/rich-content/ImageGalleryModal';
import { openRichContentLink } from '@/components/rich-content/linkHandler';
import { NativeMediaContextMenu } from '@/components/rich-content/NativeMediaContextMenu';
import { LuckyDrawCard } from '@/components/rich-content/LuckyDrawCard';
import { StardustCard } from '@/components/rich-content/StardustCard';
import { VoteCard } from '@/components/rich-content/VoteCard';
import {
  extractMarkdownImageUris,
  prepareMarkdownSource,
  reconcileRichContentSource,
} from '@/components/rich-content/parser';
import {
  buildStickerInlineLines,
  type StickerInlineLine,
} from '@/components/rich-content/stickerInline';
import {
  imageSizeCache,
  type ImageSize,
  type RichContentProps,
} from '@/components/rich-content/types';
import { getCachedMarkdownStyle } from './markdownStyle';
import { useAppTheme } from '@/theme/ThemeProvider';
import { radius, spacing } from '@/theme/tokens';
import { detectBase64Candidates, type DetectedBase64Item } from '@/utils/base64';
import {
  buildNodeSeekImageHeaders,
  buildNodeSeekImageSource,
  isNodeSeekStickerUrl,
  useNodeSeekCookieVersion,
} from '@/utils/nodeseekImage';
import { extractLuckyDraws, stripLuckyDrawMarkers } from '@/utils/luckyDrawMarker';
import { extractStardustReceipts, stripStardustMarkers } from '@/utils/stardustMarker';
import { openNativeOrFallbackVideo } from '@/utils/videoPlayer';
import { extractVoteIds, stripVoteMarkers } from '@/utils/voteMarker';

export type { RichContentProps };

const INLINE_STICKER_SIZE = 26;
const STANDALONE_STICKER_SIZE = 44;
const MAX_RICH_PARSE_CACHE = 400;

const stickerParseCache = new Map<string, StickerInlineLine[] | null>();

function getCachedStickerInlineLines(
  content?: string | null,
  contentRendered?: string | null,
): StickerInlineLine[] | null {
  const key = `${content ?? ''}\u0001${contentRendered ?? ''}`;
  if (key.length <= 24_000 && stickerParseCache.has(key)) {
    const hit = stickerParseCache.get(key) ?? null;
    stickerParseCache.delete(key);
    stickerParseCache.set(key, hit);
    return hit;
  }
  const built = buildStickerInlineLines(content, contentRendered);
  if (key.length <= 24_000) {
    if (stickerParseCache.size >= MAX_RICH_PARSE_CACHE) {
      const oldest = stickerParseCache.keys().next().value;
      if (oldest !== undefined) stickerParseCache.delete(oldest);
    }
    stickerParseCache.set(key, built);
  }
  return built;
}

/** 纯文字 + 表情：RN Text 内联 expo-image，GIF 动态表情可正常播放 */
function StickerInlineContent({
  lines,
  style,
}: {
  lines: StickerInlineLine[];
  style?: RichContentProps['style'];
}) {
  const { colors, typography } = useAppTheme();
  useNodeSeekCookieVersion();
  const bodySize = typography.body.fontSize ?? 16;
  const bodyLineHeight = typography.body.lineHeight ?? 25;

  return (
    <View style={[styles.container, style]}>
      {lines.map((line, lineIdx) => {
        const size = line.stickerOnly ? STANDALONE_STICKER_SIZE : INLINE_STICKER_SIZE;
        return (
          <Text
            key={lineIdx}
            selectable
            style={[
              styles.inlineLine,
              {
                color: colors.textPrimary,
                fontSize: bodySize,
                lineHeight: line.stickerOnly ? size + 4 : Math.max(bodyLineHeight, size + 2),
              },
            ]}
          >
            {line.tokens.length === 0
              ? ' '
              : line.tokens.map((token, idx) => {
                  if (token.type === 'text') {
                    return <Text key={idx}>{token.value}</Text>;
                  }
                  if (token.type === 'link') {
                    return (
                      <Text
                        key={idx}
                        style={{ color: colors.link, textDecorationLine: 'underline' }}
                        onPress={() => openRichContentLink(token.url)}
                      >
                        {token.text}
                      </Text>
                    );
                  }
                  return (
                    <ExpoImage
                      key={idx}
                      source={buildNodeSeekImageSource(token.url)}
                      style={{ width: size, height: size }}
                      contentFit="contain"
                      autoplay
                      // 不用内存缓存：同一张动图如果同时挂在两个视图上（例如 Duo 展开时，单栏帖子页正在关闭、
                      // 右栏又打开了同一个帖子），会共用内存里同一份动图，关闭的那个会把动画帧带走，
                      // 新视图回调显示成功但画面是空的。只用磁盘缓存，每个视图各自解码（不会重新下载）。
                      cachePolicy="disk"
                      accessibilityLabel={token.alt || '表情'}
                    />
                  );
                })}
          </Text>
        );
      })}
    </View>
  );
}

export function RichContent(props: RichContentProps) {
  const voteIds = useMemo(
    () => extractVoteIds(props.content, props.contentRendered),
    [props.content, props.contentRendered],
  );
  const stardustReceipts = useMemo(
    () => extractStardustReceipts(props.contentRendered, props.content),
    [props.content, props.contentRendered],
  );
  const luckyDraws = useMemo(
    () => extractLuckyDraws([props.contentRendered, props.content], props.topicId),
    [props.content, props.contentRendered, props.topicId],
  );

  const hasCards = voteIds.length > 0 || stardustReceipts.length > 0 || luckyDraws.length > 0;

  const strippedContent = useMemo(() => {
    if (!hasCards) return props.content;
    let next = props.content;
    if (voteIds.length > 0) next = stripVoteMarkers(next);
    if (stardustReceipts.length > 0) next = stripStardustMarkers(next);
    if (luckyDraws.length > 0) next = stripLuckyDrawMarkers(next, props.topicId);
    return next;
  }, [
    hasCards,
    luckyDraws.length,
    props.content,
    props.topicId,
    stardustReceipts.length,
    voteIds.length,
  ]);

  const strippedContentRendered = useMemo(() => {
    if (!hasCards) return props.contentRendered;
    let next = props.contentRendered;
    if (voteIds.length > 0) next = stripVoteMarkers(next);
    if (stardustReceipts.length > 0) next = stripStardustMarkers(next);
    if (luckyDraws.length > 0) next = stripLuckyDrawMarkers(next, props.topicId);
    return next;
  }, [
    hasCards,
    luckyDraws.length,
    props.contentRendered,
    props.topicId,
    stardustReceipts.length,
    voteIds.length,
  ]);

  const hasRemainingBody = useMemo(() => {
    if (!hasCards) return true;
    if (strippedContent?.trim()) return true;
    if (stripHtml(strippedContentRendered)?.trim()) return true;
    if (
      strippedContentRendered &&
      /<(?:img|video|iframe|table|hr|pre|blockquote)\b/i.test(strippedContentRendered)
    ) {
      return true;
    }
    return false;
  }, [hasCards, strippedContent, strippedContentRendered]);

  if (!hasCards) {
    return <RichContentBody {...props} />;
  }

  // 投票标记与星辰收款标记从正文里剥离，单独渲染原生交互卡片
  return (
    <View style={[styles.container, props.style]}>
      {hasRemainingBody ? (
        <RichContentBody
          {...props}
          content={strippedContent}
          contentRendered={strippedContentRendered}
        />
      ) : null}
      {stardustReceipts.map((receipt, index) => (
        <StardustCard
          key={receipt.key}
          receipt={receipt}
          topicId={props.topicId}
          floor={props.floor}
          commentsPerPage={props.commentsPerPage}
          compactTop={!hasRemainingBody && index === 0}
        />
      ))}
      {luckyDraws.map((draw, index) => (
        <LuckyDrawCard
          key={draw.key}
          draw={draw}
          topicId={props.topicId}
          compactTop={!hasRemainingBody && stardustReceipts.length === 0 && index === 0}
        />
      ))}
      {voteIds.map((id) => (
        <VoteCard key={id} voteId={id} topicId={props.topicId} />
      ))}
    </View>
  );
}

function RichContentBody(props: RichContentProps) {
  const { content, contentRendered, style } = props;
  const stickerLines = useMemo(
    () => getCachedStickerInlineLines(content, contentRendered),
    [content, contentRendered],
  );
  if (stickerLines) {
    return <StickerInlineContent lines={stickerLines} style={style} />;
  }
  return <MarkdownRichContent {...props} />;
}

const RICH_CONTENT_CONTEXT_MENU_ITEMS: TextContextMenuItem[] = [
  {
    text: 'Base64 解码',
    icon: 'lock.open',
    onPress: ({ text }) => {
      void Haptics.selectionAsync();
      openBase64Decode(text);
    },
  },
];

const RICH_SELECTION_MENU_CONFIG: TextSelectionMenuConfig = {
  copy: { label: '复制' },
  copyAsMarkdown: { enabled: true, label: '复制为 Markdown' },
  copyImageUrl: {
    enabled: true,
    label: '复制图片链接',
    pluralLabels: {
      one: '复制图片链接',
      other: '复制 {count} 个图片链接',
    },
  },
};

const MD4C_FLAGS = {
  hardSoftBreaks: true,
  latexMath: false,
  highlight: true,
  admonitions: true,
} as const;

export { getCachedMarkdownStyle };

const HTML_VIDEO_BLOCK_REGEX = /<video\b([^>]*)>([\s\S]*?)<\/video>/gi;
const HTML_VIDEO_SOURCE_SRC_REGEX = /<source\b[^>]*\bsrc=["']([^"']+)["'][^>]*>/gi;
const DIRECT_VIDEO_URL_REGEX =
  /(```[\s\S]*?```|~~~[\s\S]*?~~~|`[^`\n]+`)|(?:<video\b[^>]*\bsrc=["']([^"']+)["'][^>]*>|https?:\/\/[^\s<>"{}|\\^`[\]，。；：、！？（）【】]+\.(?:mp4|mov|m4v)(?:\?[^\s<>"{}|\\^`[\]]*)?)/gi;

function resolveVideoCandidate(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (trimmed.startsWith('//')) return `https:${trimmed}`;
  if (trimmed.startsWith('/')) return `${DEFAULT_API_HOST}${trimmed}`;
  return trimmed;
}

function extractDirectVideoUris(
  content?: string | null,
  contentRendered?: string | null,
): string[] {
  const combined = `${content ?? ''}\n${contentRendered ?? ''}`;
  if (!combined.trim()) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  const pushUri = (raw: string) => {
    const resolved = resolveVideoCandidate(raw);
    if (!/^https?:\/\//i.test(resolved) || isNodeSeekStickerUrl(resolved) || seen.has(resolved)) {
      return;
    }
    seen.add(resolved);
    out.push(resolved);
  };

  HTML_VIDEO_BLOCK_REGEX.lastIndex = 0;
  let vm: RegExpExecArray | null;
  while ((vm = HTML_VIDEO_BLOCK_REGEX.exec(combined)) !== null) {
    const attrs = vm[1] ?? '';
    if (/\bclass=["'][^"']*\bsticker\b/i.test(attrs)) continue;
    const directSrc = attrs.match(/\bsrc=["']([^"']+)["']/i)?.[1];
    if (directSrc) {
      pushUri(directSrc);
      continue;
    }
    const inner = vm[2] ?? '';
    HTML_VIDEO_SOURCE_SRC_REGEX.lastIndex = 0;
    const sources: string[] = [];
    let sm: RegExpExecArray | null;
    while ((sm = HTML_VIDEO_SOURCE_SRC_REGEX.exec(inner)) !== null) {
      if (sm[1]) sources.push(sm[1]);
    }
    const preferred = sources.find((u) => /\.(?:mp4|mov|m4v)(?:[?#]|$)/i.test(u)) ?? sources[0];
    if (preferred) {
      pushUri(preferred);
    }
  }

  DIRECT_VIDEO_URL_REGEX.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = DIRECT_VIDEO_URL_REGEX.exec(combined)) !== null) {
    if (m[1]) continue;
    pushUri(m[2] || m[0] || '');
  }
  return out;
}

function InlineVideoAttachmentCard({ uri }: { uri: string }) {
  const { colors, typography } = useAppTheme();
  const cooldownRef = useRef(0);
  const fileName = useMemo(() => {
    try {
      const path = new URL(uri).pathname;
      const base = path.split('/').filter(Boolean).pop();
      return base ? decodeURIComponent(base) : '视频附件';
    } catch {
      return '视频附件';
    }
  }, [uri]);

  return (
    <NativeMediaContextMenu
      uri={uri}
      previewCornerRadius={radius.md}
      onMenuActiveChange={(active) => {
        cooldownRef.current = active ? Number.MAX_SAFE_INTEGER : Date.now() + 260;
      }}
      style={styles.videoCardWrap}
    >
      <Pressable
        onPress={() => {
          if (Date.now() < cooldownRef.current) return;
          void Haptics.selectionAsync();
          void openNativeOrFallbackVideo(uri);
        }}
        accessibilityRole="button"
        accessibilityLabel={`播放视频 ${fileName}，长按可保存到相册`}
        style={({ pressed }) => [
          styles.videoCard,
          {
            backgroundColor: colors.surface2,
            borderColor: colors.divider,
            opacity: pressed ? 0.82 : 1,
          },
        ]}
      >
        <View style={[styles.videoPlayBadge, { backgroundColor: colors.brand }]}>
          <Ionicons name="play" size={16} color="#FFFFFF" />
        </View>
        <View style={styles.videoMeta}>
          <Text
            style={[typography.body, styles.videoTitle, { color: colors.textPrimary }]}
            numberOfLines={1}
          >
            {fileName}
          </Text>
          <Text style={[typography.metadata, { color: colors.textSecondary }]} numberOfLines={1}>
            点击直接播放 · 按住可保存视频到相册
          </Text>
        </View>
        <Ionicons name="film-outline" size={18} color={colors.textTertiary} />
      </Pressable>
    </NativeMediaContextMenu>
  );
}

type PreparedRichBlock =
  | { type: 'markdown'; id: string; markdown: string; hasImages: boolean }
  | {
      type: 'tabs';
      id: string;
      items: { title: string; markdown: string; hasImages: boolean }[];
    }
  | { type: 'details'; id: string; title: string; markdown: string; hasImages: boolean }
  | {
      type: 'callout';
      id: string;
      variant: RichCalloutVariant;
      title: string;
      markdown: string;
      hasImages: boolean;
    }
  | { type: 'spoiler'; id: string; title: string; markdown: string; hasImages: boolean };

function prepareContainerBlocks(blocks: readonly RichContainerBlock[]): PreparedRichBlock[] {
  const out: PreparedRichBlock[] = [];
  for (const block of blocks) {
    if (block.type === 'markdown') {
      const md = prepareMarkdownSource(block.content);
      if (md) {
        out.push({
          type: 'markdown',
          id: block.id,
          markdown: md,
          hasImages: /!\[[^\]]*\]\(/.test(md),
        });
      }
    } else if (block.type === 'tabs') {
      const items = block.items.map((item) => {
        const md = prepareMarkdownSource(item.content);
        return {
          title: item.title,
          markdown: md,
          hasImages: /!\[[^\]]*\]\(/.test(md),
        };
      });
      if (items.length > 0) {
        out.push({ type: 'tabs', id: block.id, items });
      }
    } else if (block.type === 'details') {
      const md = prepareMarkdownSource(block.content);
      out.push({
        type: 'details',
        id: block.id,
        title: block.title,
        markdown: md,
        hasImages: /!\[[^\]]*\]\(/.test(md),
      });
    } else if (block.type === 'callout') {
      const md = prepareMarkdownSource(block.content);
      out.push({
        type: 'callout',
        id: block.id,
        variant: block.variant,
        title: block.title,
        markdown: md,
        hasImages: /!\[[^\]]*\]\(/.test(md),
      });
    } else if (block.type === 'spoiler') {
      const md = prepareMarkdownSource(block.content);
      out.push({
        type: 'spoiler',
        id: block.id,
        title: block.title,
        markdown: md,
        hasImages: /!\[[^\]]*\]\(/.test(md),
      });
    }
  }
  return out;
}

interface CachedPreparedRichPayload {
  preparedBlocks: PreparedRichBlock[];
  allImageUris: string[];
  videoUris: string[];
  detectedBase64: readonly DetectedBase64Item[];
  hasAnyBlockImages: boolean;
}

const markdownRichPayloadCache = new Map<string, CachedPreparedRichPayload>();

function getCachedPreparedRichPayload(
  content?: string | null,
  contentRendered?: string | null,
): CachedPreparedRichPayload {
  const key = `${content ?? ''}\u0001${contentRendered ?? ''}`;
  if (key.length <= 48_000) {
    const cached = markdownRichPayloadCache.get(key);
    if (cached) {
      markdownRichPayloadCache.delete(key);
      markdownRichPayloadCache.set(key, cached);
      return cached;
    }
  }
  const reconciled = reconcileRichContentSource(content, contentRendered);
  const preparedBlocks = reconciled
    ? prepareContainerBlocks(parseNodeSeekContainerBlocks(reconciled))
    : [];
  const allImageUris = collectBlockImageUris(preparedBlocks);
  const videoUris = extractDirectVideoUris(content, contentRendered);
  const detectedBase64 = reconciled ? detectBase64Candidates(reconciled) : [];
  const hasAnyBlockImages = preparedBlocks.some((b) =>
    b.type === 'tabs' ? b.items.some((it) => it.hasImages) : b.hasImages,
  );
  const built: CachedPreparedRichPayload = {
    preparedBlocks,
    allImageUris,
    videoUris,
    detectedBase64,
    hasAnyBlockImages,
  };
  if (key.length <= 48_000) {
    if (markdownRichPayloadCache.size >= MAX_RICH_PARSE_CACHE) {
      const oldest = markdownRichPayloadCache.keys().next().value;
      if (oldest !== undefined) markdownRichPayloadCache.delete(oldest);
    }
    markdownRichPayloadCache.set(key, built);
  }
  return built;
}

function collectBlockImageUris(blocks: readonly PreparedRichBlock[]): string[] {
  const uris: string[] = [];
  const seen = new Set<string>();
  const pushFromMarkdown = (md: string) => {
    if (!md) return;
    for (const u of extractMarkdownImageUris(md)) {
      if (!seen.has(u)) {
        seen.add(u);
        uris.push(u);
      }
    }
  };
  for (const b of blocks) {
    if (b.type === 'tabs') {
      for (const item of b.items) {
        pushFromMarkdown(item.markdown);
      }
    } else {
      pushFromMarkdown(b.markdown);
    }
  }
  return uris;
}

interface MarkdownSegmentProps {
  markdown: string;
  hasImages: boolean;
  markdownStyle: MarkdownStyle;
  inlineImageHeaders: Record<string, string>;
  renderers: MarkdownRenderers;
  onImagePress: (uri: string) => void;
}

function MarkdownSegment({
  markdown,
  hasImages,
  markdownStyle,
  inlineImageHeaders,
  renderers,
  onImagePress,
}: MarkdownSegmentProps) {
  if (!markdown) return null;
  return (
    <EnrichedMarkdownText
      flavor="github"
      markdown={markdown}
      markdownStyle={markdownStyle}
      imageRequestHeaders={inlineImageHeaders}
      selectable
      contextMenuItems={RICH_CONTENT_CONTEXT_MENU_ITEMS}
      selectionMenuConfig={RICH_SELECTION_MENU_CONFIG}
      allowTrailingMargin={false}
      md4cFlags={MD4C_FLAGS}
      onLinkPress={({ url }) => openRichContentLink(url)}
      onImagePress={({ url }) => onImagePress(url)}
      renderers={hasImages ? renderers : undefined}
    />
  );
}

function RichTabsGroup({
  items,
  markdownStyle,
  inlineImageHeaders,
  fullWidthRenderers,
  onImagePress,
}: {
  items: { title: string; markdown: string; hasImages: boolean }[];
  markdownStyle: MarkdownStyle;
  inlineImageHeaders: Record<string, string>;
  fullWidthRenderers: MarkdownRenderers;
  onImagePress: (uri: string) => void;
}) {
  const { colors, typography } = useAppTheme();
  const [activeIndex, setActiveIndex] = useState(0);
  const safeIndex = activeIndex < items.length ? activeIndex : 0;
  const current = items[safeIndex];
  const tabFontSize = Math.max(15, (typography.body.fontSize ?? 16) - 0.5);

  return (
    <View style={styles.tabsGroup}>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.tabsBarContent}
        style={styles.tabsBar}
      >
        {items.map((item, idx) => {
          const isActive = idx === safeIndex;
          return (
            <Pressable
              key={`${idx}-${item.title}`}
              hitSlop={6}
              onPress={() => {
                if (idx === safeIndex) return;
                void Haptics.selectionAsync();
                setActiveIndex(idx);
              }}
              accessibilityRole="tab"
              accessibilityState={{ selected: isActive }}
              style={({ pressed }) => [styles.tabButton, { opacity: pressed ? 0.72 : 1 }]}
            >
              <Text
                style={[
                  styles.tabTitleText,
                  {
                    fontSize: tabFontSize,
                    color: isActive ? colors.textPrimary : colors.textSecondary,
                    fontWeight: isActive ? '700' : '500',
                  },
                ]}
              >
                {item.title}
              </Text>
              <View
                style={[
                  styles.tabUnderline,
                  { backgroundColor: isActive ? colors.textPrimary : 'transparent' },
                ]}
              />
            </Pressable>
          );
        })}
      </ScrollView>

      {current ? (
        <View key={`tab-panel-${safeIndex}`} style={styles.tabPanel}>
          {current.markdown ? (
            <MarkdownSegment
              markdown={current.markdown}
              hasImages={current.hasImages}
              markdownStyle={markdownStyle}
              inlineImageHeaders={inlineImageHeaders}
              renderers={fullWidthRenderers}
              onImagePress={onImagePress}
            />
          ) : (
            <Text style={[typography.metadata, { color: colors.textTertiary }]}>暂无内容</Text>
          )}
        </View>
      ) : null}
    </View>
  );
}

function RichDetailsCard({
  title,
  markdown,
  hasImages,
  markdownStyle,
  inlineImageHeaders,
  fullWidthRenderers,
  onImagePress,
}: {
  title: string;
  markdown: string;
  hasImages: boolean;
  markdownStyle: MarkdownStyle;
  inlineImageHeaders: Record<string, string>;
  fullWidthRenderers: MarkdownRenderers;
  onImagePress: (uri: string) => void;
}) {
  const { colors, typography } = useAppTheme();
  const [expanded, setExpanded] = useState(false);

  return (
    <View
      style={[
        styles.detailsCard,
        {
          backgroundColor: colors.surface2,
          borderColor: colors.divider,
        },
      ]}
    >
      <Pressable
        onPress={() => {
          void Haptics.selectionAsync();
          setExpanded((prev) => !prev);
        }}
        accessibilityRole="button"
        accessibilityState={{ expanded }}
        style={({ pressed }) => [styles.detailsHeader, { opacity: pressed ? 0.72 : 1 }]}
      >
        <Ionicons
          name={expanded ? 'chevron-down' : 'chevron-forward'}
          size={16}
          color={colors.textSecondary}
        />
        <Text
          style={[typography.body, styles.detailsTitle, { color: colors.textPrimary }]}
          numberOfLines={2}
        >
          {title}
        </Text>
      </Pressable>

      {expanded && markdown ? (
        <View style={[styles.detailsBody, { borderTopColor: colors.divider }]}>
          <MarkdownSegment
            markdown={markdown}
            hasImages={hasImages}
            markdownStyle={markdownStyle}
            inlineImageHeaders={inlineImageHeaders}
            renderers={fullWidthRenderers}
            onImagePress={onImagePress}
          />
        </View>
      ) : null}
    </View>
  );
}

const CALLOUT_VISUALS: Record<
  RichCalloutVariant,
  {
    icon: React.ComponentProps<typeof Ionicons>['name'];
    accent: string;
    bgAlpha: string;
  }
> = {
  info: { icon: 'information-circle', accent: '#0A84FF', bgAlpha: 'rgba(10,132,255,0.10)' },
  tip: { icon: 'bulb', accent: '#30D158', bgAlpha: 'rgba(48,209,88,0.11)' },
  warning: { icon: 'warning', accent: '#FF9F0A', bgAlpha: 'rgba(255,159,10,0.12)' },
  danger: { icon: 'alert-circle', accent: '#FF453A', bgAlpha: 'rgba(255,69,58,0.11)' },
};

function RichCalloutCard({
  variant,
  title,
  markdown,
  hasImages,
  markdownStyle,
  inlineImageHeaders,
  fullWidthRenderers,
  onImagePress,
}: {
  variant: RichCalloutVariant;
  title: string;
  markdown: string;
  hasImages: boolean;
  markdownStyle: MarkdownStyle;
  inlineImageHeaders: Record<string, string>;
  fullWidthRenderers: MarkdownRenderers;
  onImagePress: (uri: string) => void;
}) {
  const { typography } = useAppTheme();
  const visual = CALLOUT_VISUALS[variant];

  return (
    <View
      style={[
        styles.calloutCard,
        {
          backgroundColor: visual.bgAlpha,
          borderLeftColor: visual.accent,
        },
      ]}
    >
      <View style={styles.calloutHeader}>
        <Ionicons name={visual.icon} size={17} color={visual.accent} />
        <Text style={[typography.body, styles.calloutTitle, { color: visual.accent }]}>
          {title}
        </Text>
      </View>
      {markdown ? (
        <View style={styles.calloutBody}>
          <MarkdownSegment
            markdown={markdown}
            hasImages={hasImages}
            markdownStyle={markdownStyle}
            inlineImageHeaders={inlineImageHeaders}
            renderers={fullWidthRenderers}
            onImagePress={onImagePress}
          />
        </View>
      ) : null}
    </View>
  );
}

function RichSpoilerCard({
  title,
  markdown,
  hasImages,
  markdownStyle,
  inlineImageHeaders,
  fullWidthRenderers,
  onImagePress,
}: {
  title: string;
  markdown: string;
  hasImages: boolean;
  markdownStyle: MarkdownStyle;
  inlineImageHeaders: Record<string, string>;
  fullWidthRenderers: MarkdownRenderers;
  onImagePress: (uri: string) => void;
}) {
  const { colors, typography } = useAppTheme();
  const [revealed, setRevealed] = useState(false);

  return (
    <View
      style={[
        styles.detailsCard,
        {
          backgroundColor: colors.surface2,
          borderColor: colors.divider,
        },
      ]}
    >
      <Pressable
        onPress={() => {
          void Haptics.selectionAsync();
          setRevealed((prev) => !prev);
        }}
        accessibilityRole="button"
        accessibilityState={{ expanded: revealed }}
        style={({ pressed }) => [styles.detailsHeader, { opacity: pressed ? 0.72 : 1 }]}
      >
        <Ionicons
          name={revealed ? 'eye-off-outline' : 'eye-outline'}
          size={16}
          color={colors.textSecondary}
        />
        <Text
          style={[typography.body, styles.detailsTitle, { color: colors.textSecondary }]}
          numberOfLines={2}
        >
          {title}
        </Text>
      </Pressable>
      {revealed && markdown ? (
        <View style={[styles.detailsBody, { borderTopColor: colors.divider }]}>
          <MarkdownSegment
            markdown={markdown}
            hasImages={hasImages}
            markdownStyle={markdownStyle}
            inlineImageHeaders={inlineImageHeaders}
            renderers={fullWidthRenderers}
            onImagePress={onImagePress}
          />
        </View>
      ) : null}
    </View>
  );
}

function MarkdownRichContent({ content, contentRendered, style }: RichContentProps) {
  const { colors, typography } = useAppTheme();
  const cookieVersion = useNodeSeekCookieVersion();
  const { width: windowWidth } = useWindowDimensions();
  const [containerWidth, setContainerWidth] = useState<number>(Math.max(200, windowWidth - 48));
  const [initialPreviewIndex, setInitialPreviewIndex] = useState<number | null>(null);
  const [previewIndex, setPreviewIndex] = useState<number>(0);
  const [knownSizes, setKnownSizes] = useState<Record<string, ImageSize>>({});

  const handleMeasureImage = useCallback((uri: string, size: ImageSize) => {
    imageSizeCache.set(uri, size);
    setKnownSizes((curr) => {
      const prev = curr[uri];
      if (prev?.width === size.width && prev.height === size.height) return curr;
      return { ...curr, [uri]: size };
    });
  }, []);

  const { preparedBlocks, allImageUris, videoUris, detectedBase64, hasAnyBlockImages } = useMemo(
    () => getCachedPreparedRichPayload(content, contentRendered),
    [content, contentRendered],
  );
  const hasGalleryImages = allImageUris.length > 0;

  const handleLayout = useCallback((e: LayoutChangeEvent) => {
    const w = Math.floor(e.nativeEvent.layout.width);
    setContainerWidth((prev) => (w > 0 && Math.abs(w - prev) > 2 ? w : prev));
  }, []);

  const handleOpenPreview = useCallback(
    (uri: string) => {
      if (isNodeSeekStickerUrl(uri)) return;
      const idx = allImageUris.indexOf(uri);
      if (idx < 0 && allImageUris.length === 0) return;
      const resolved = idx >= 0 ? idx : 0;
      setPreviewIndex(resolved);
      setInitialPreviewIndex(resolved);
    },
    [allImageUris],
  );

  const inlineImageHeaders = useMemo(
    () => buildNodeSeekImageHeaders(DEFAULT_API_HOST),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [cookieVersion],
  );

  const handleClosePreview = useCallback(() => {
    setInitialPreviewIndex(null);
  }, []);

  const markdownStyle = useMemo<MarkdownStyle>(
    () => getCachedMarkdownStyle(colors, typography),
    [colors, typography],
  );

  const defaultRenderers = useMemo<MarkdownRenderers>(
    () => ({
      image: (block: MarkdownImageBlock) => {
        const cached = knownSizes[block.url] ?? imageSizeCache.get(block.url);
        return (
          <View key={block.id} style={styles.imageSlot}>
            <BlockImage
              uri={block.url}
              allUris={allImageUris}
              alt={block.altText || undefined}
              maxWidth={containerWidth}
              cachedSize={cached}
              onMeasure={handleMeasureImage}
              onPress={handleOpenPreview}
            />
          </View>
        );
      },
    }),
    [knownSizes, allImageUris, containerWidth, handleMeasureImage, handleOpenPreview],
  );

  const fullWidthRenderers = useMemo<MarkdownRenderers>(
    () => ({
      image: (block: MarkdownImageBlock) => {
        const cached = knownSizes[block.url] ?? imageSizeCache.get(block.url);
        return (
          <View key={block.id} style={styles.imageSlot}>
            <BlockImage
              uri={block.url}
              allUris={allImageUris}
              alt={block.altText || undefined}
              maxWidth={containerWidth}
              preferFullWidth
              cachedSize={cached}
              onMeasure={handleMeasureImage}
              onPress={handleOpenPreview}
            />
          </View>
        );
      },
    }),
    [knownSizes, allImageUris, containerWidth, handleMeasureImage, handleOpenPreview],
  );

  if (preparedBlocks.length === 0 && videoUris.length === 0) {
    return null;
  }

  return (
    <View style={[styles.container, style]} onLayout={hasAnyBlockImages ? handleLayout : undefined}>
      {preparedBlocks.map((block) => {
        if (block.type === 'tabs') {
          return (
            <RichTabsGroup
              key={block.id}
              items={block.items}
              markdownStyle={markdownStyle}
              inlineImageHeaders={inlineImageHeaders}
              fullWidthRenderers={fullWidthRenderers}
              onImagePress={handleOpenPreview}
            />
          );
        }
        if (block.type === 'details') {
          return (
            <RichDetailsCard
              key={block.id}
              title={block.title}
              markdown={block.markdown}
              hasImages={block.hasImages}
              markdownStyle={markdownStyle}
              inlineImageHeaders={inlineImageHeaders}
              fullWidthRenderers={fullWidthRenderers}
              onImagePress={handleOpenPreview}
            />
          );
        }
        if (block.type === 'callout') {
          return (
            <RichCalloutCard
              key={block.id}
              variant={block.variant}
              title={block.title}
              markdown={block.markdown}
              hasImages={block.hasImages}
              markdownStyle={markdownStyle}
              inlineImageHeaders={inlineImageHeaders}
              fullWidthRenderers={fullWidthRenderers}
              onImagePress={handleOpenPreview}
            />
          );
        }
        if (block.type === 'spoiler') {
          return (
            <RichSpoilerCard
              key={block.id}
              title={block.title}
              markdown={block.markdown}
              hasImages={block.hasImages}
              markdownStyle={markdownStyle}
              inlineImageHeaders={inlineImageHeaders}
              fullWidthRenderers={fullWidthRenderers}
              onImagePress={handleOpenPreview}
            />
          );
        }
        return (
          <View
            key={block.id}
            style={preparedBlocks.length > 1 ? styles.markdownBlockWrap : undefined}
          >
            <MarkdownSegment
              markdown={block.markdown}
              hasImages={block.hasImages}
              markdownStyle={markdownStyle}
              inlineImageHeaders={inlineImageHeaders}
              renderers={defaultRenderers}
              onImagePress={handleOpenPreview}
            />
          </View>
        );
      })}

      {videoUris.map((vUri) => (
        <InlineVideoAttachmentCard key={vUri} uri={vUri} />
      ))}

      <Base64DecodeBar items={detectedBase64} />

      {hasGalleryImages ? (
        <ImageGalleryModal
          uris={allImageUris}
          initialIndex={initialPreviewIndex}
          activeIndex={previewIndex}
          knownSizes={knownSizes}
          onIndexChange={setPreviewIndex}
          onMeasureImage={handleMeasureImage}
          onClose={handleClosePreview}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    width: '100%',
  },
  inlineLine: {
    marginBottom: 2,
  },
  imageSlot: {
    marginVertical: spacing.xs,
  },
  markdownBlockWrap: {
    marginVertical: 2,
  },
  tabsGroup: {
    marginTop: spacing.xs,
    marginBottom: spacing.sm,
  },
  tabsBar: {
    marginBottom: spacing.sm,
  },
  tabsBarContent: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 20,
    paddingRight: spacing.md,
  },
  tabButton: {
    paddingTop: 4,
    paddingBottom: 2,
  },
  tabTitleText: {
    lineHeight: 22,
  },
  tabUnderline: {
    height: 2.5,
    borderRadius: 2,
    marginTop: 3,
  },
  tabPanel: {
    width: '100%',
  },
  detailsCard: {
    marginVertical: spacing.xs,
    borderRadius: radius.md,
    borderCurve: 'continuous',
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
  },
  detailsHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    paddingHorizontal: spacing.md,
    paddingVertical: 10,
  },
  detailsTitle: {
    flex: 1,
    fontSize: 15,
    fontWeight: '600',
  },
  detailsBody: {
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  calloutCard: {
    marginVertical: spacing.xs,
    paddingHorizontal: spacing.md,
    paddingVertical: 10,
    borderRadius: radius.md,
    borderCurve: 'continuous',
    borderLeftWidth: 3.5,
  },
  calloutHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  calloutTitle: {
    flex: 1,
    fontSize: 14.5,
    fontWeight: '700',
  },
  calloutBody: {
    marginTop: 6,
  },
  videoCardWrap: {
    marginTop: spacing.xs,
    marginBottom: spacing.xs,
  },
  videoCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderRadius: radius.md,
    borderCurve: 'continuous',
    borderWidth: StyleSheet.hairlineWidth,
  },
  videoPlayBadge: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
  },
  videoMeta: {
    flex: 1,
    gap: 2,
  },
  videoTitle: {
    fontSize: 14,
    fontWeight: '600',
  },
});
