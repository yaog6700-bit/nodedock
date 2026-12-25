import Ionicons from '@react-native-vector-icons/ionicons';
import * as Haptics from 'expo-haptics';
import { Image } from 'expo-image';
import { router, useFocusEffect } from 'expo-router';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AppState,
  type AppStateStatus,
  type LayoutChangeEvent,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import Animated, {
  Extrapolation,
  interpolate,
  runOnJS,
  useAnimatedRef,
  useAnimatedScrollHandler,
  useAnimatedStyle,
  useSharedValue,
  type SharedValue,
} from 'react-native-reanimated';
import { ScrollViewMarker } from 'react-native-screens/experimental';

import { useTrendingTopics, type TopicSummary } from '@/api';
import { useOpenTopic } from '@/hooks/useOpenTopic';
import { useIsTopicRead } from '@/store/BrowsingHistoryProvider';
import { useImageService } from '@/store/ImageServiceProvider';
import { useModeration } from '@/store/ModerationProvider';
import { useAppTheme } from '@/theme/ThemeProvider';
import { radius, spacing, typography } from '@/theme/tokens';
import { isDrawerGestureBlockingTap } from '@/utils/drawerGestureGuard';
import { formatCount } from '@/utils/format';
import { getHotTopicPosterTheme, useHotTopicCovers } from '@/utils/hotTopicCover';
import { buildNodeSeekImageSource, useNodeSeekCookieVersion } from '@/utils/nodeseekImage';

export const HOT_HEADER_HEIGHT = 190;

const HORIZONTAL_PADDING = spacing.lg;
const CARD_GAP = 10;
const CARD_WIDTH_RATIO = 0.74;
const MIN_CARD_WIDTH = 224;
const MAX_CARD_WIDTH = 304;
const CARD_HEIGHT = 136;
const AUTO_SCROLL_INTERVAL_MS = 4500;
const SKELETON_ITEMS = [0, 1];

interface RankedHotTopic {
  topic: TopicSummary;
  rank: number;
}

interface HotTopicsHeaderProps {
  /** 可选：为每条热门主题提供背景图 URI，留空则使用生图服务配置或默认纯色卡片 */
  getBackgroundUri?: (topic: TopicSummary, index: number) => string | undefined;
  onSelectTopic?: (topic: TopicSummary) => void;
}

interface HotTopicCardProps {
  topic: TopicSummary;
  rank: number;
  posterEnabled: boolean;
  bgUri?: string;
  cardWidth: number;
  targetOffset: number;
  snapInterval: number;
  scrollX: SharedValue<number>;
  onPress: (topic: TopicSummary) => void;
}

const ORB_PRIMARY_POSITIONS = [
  { top: -44, right: -28 },
  { bottom: -52, right: -24 },
  { top: -48, left: -28 },
  { top: -36, right: 18 },
] as const;

const ORB_SECONDARY_POSITIONS = [
  { bottom: -46, left: -24 },
  { top: -42, left: -20 },
  { bottom: -46, right: -20 },
  { bottom: -44, left: 16 },
] as const;

const HotTopicCard = React.memo(function HotTopicCard({
  topic,
  rank,
  posterEnabled,
  bgUri,
  cardWidth,
  targetOffset,
  snapInterval,
  scrollX,
  onPress,
}: HotTopicCardProps) {
  const { colors } = useAppTheme();
  const isRead = useIsTopicRead(topic.id);
  const [imageState, setImageState] = useState<{
    uri?: string;
    status: 'idle' | 'loaded' | 'error';
  }>({ uri: bgUri, status: 'idle' });
  const imageStatus = imageState.uri === bgUri ? imageState.status : 'idle';
  const posterTheme = useMemo(() => getHotTopicPosterTheme(topic), [topic]);

  const animatedCardStyle = useAnimatedStyle(() => {
    const distance = Math.abs(scrollX.value - targetOffset);
    const scale = interpolate(distance, [0, snapInterval], [1, 0.96], Extrapolation.CLAMP);
    const opacity = interpolate(distance, [0, snapInterval], [1, 0.88], Extrapolation.CLAMP);
    return {
      transform: [{ scale }],
      opacity,
    };
  });

  const isTopThree = rank <= 3;
  const shouldRenderImage = posterEnabled && Boolean(bgUri) && imageStatus !== 'error';
  const showImageBg = posterEnabled && Boolean(bgUri) && imageStatus === 'loaded';
  const nodeLabel = topic.node?.title || topic.node?.name || 'NodeSeek';
  const authorLabel = topic.member?.username ? `@${topic.member.username}` : nodeLabel;
  const viewsSuffix =
    typeof topic.views === 'number' && topic.views > 0 ? ` · ${formatCount(topic.views)} 阅读` : '';

  return (
    <Animated.View style={[{ width: cardWidth }, animatedCardStyle]}>
      <Pressable
        onPress={() => onPress(topic)}
        style={({ pressed }) => [
          styles.card,
          {
            width: cardWidth,
            backgroundColor: posterEnabled
              ? posterTheme.baseColor
              : pressed
                ? colors.surface2
                : colors.canvas,
            borderColor: posterEnabled
              ? colors.isDark
                ? 'rgba(255, 255, 255, 0.14)'
                : 'rgba(0, 0, 0, 0.08)'
              : colors.divider,
          },
          pressed && styles.cardPressed,
        ]}
      >
        {posterEnabled ? (
          <View
            pointerEvents="none"
            style={[
              StyleSheet.absoluteFill,
              {
                backgroundColor: posterTheme.baseColor,
                backgroundImage: posterTheme.gradientCss,
              },
            ]}
          />
        ) : null}

        {posterEnabled && !showImageBg ? (
          <View pointerEvents="none" style={StyleSheet.absoluteFill}>
            <View
              style={[
                styles.orbPrimary,
                ORB_PRIMARY_POSITIONS[posterTheme.orbVariant],
                {
                  backgroundImage: `radial-gradient(circle, ${posterTheme.orbPrimaryColor} 0%, rgba(255,255,255,0) 72%)`,
                },
              ]}
            />
            <View
              style={[
                styles.orbSecondary,
                ORB_SECONDARY_POSITIONS[posterTheme.orbVariant],
                {
                  backgroundImage: `radial-gradient(circle, ${posterTheme.orbSecondaryColor} 0%, rgba(255,255,255,0) 72%)`,
                },
              ]}
            />
            <View style={styles.decorRing} />
            <Ionicons
              name={posterTheme.watermarkIcon}
              size={72}
              color="rgba(255, 255, 255, 0.08)"
              style={styles.watermarkIcon}
            />
            <View style={[StyleSheet.absoluteFill, styles.posterSoftVignette]} />
          </View>
        ) : null}

        {shouldRenderImage && bgUri ? (
          <Image
            source={buildNodeSeekImageSource(bgUri)}
            style={[StyleSheet.absoluteFill, !showImageBg && styles.hiddenImage]}
            contentFit="cover"
            transition={220}
            onLoad={(event) => {
              const w = event.source?.width ?? 0;
              const h = event.source?.height ?? 0;
              if (w > 0 && h > 0 && (w < 120 || h < 80)) {
                setImageState({ uri: bgUri, status: 'error' });
              } else {
                setImageState({ uri: bgUri, status: 'loaded' });
              }
            }}
            onError={() => setImageState({ uri: bgUri, status: 'error' })}
          />
        ) : null}
        {showImageBg ? (
          <View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.bgScrimGradient]} />
        ) : null}

        {posterEnabled ? (
          <>
            <View style={styles.overlayTopRow}>
              <View style={styles.overlayPill}>
                <Text
                  style={[styles.overlayRankText, isTopThree && styles.overlayTopRankText]}
                  allowFontScaling={false}
                >
                  #{rank}
                </Text>
                <Text style={styles.overlayDotText} allowFontScaling={false}>
                  ·
                </Text>
                <Text style={styles.overlayPillText} numberOfLines={1} allowFontScaling={false}>
                  {nodeLabel}
                </Text>
              </View>

              <View style={styles.overlayRepliesPill}>
                <Ionicons name="chatbubble-outline" size={11} color="#FFFFFF" />
                <Text style={styles.overlayRepliesText} allowFontScaling={false}>
                  {formatCount(topic.replies)}
                </Text>
              </View>
            </View>

            <View style={styles.spacer} />

            <View style={styles.posterBottomGroup}>
              <Text style={styles.cardTitleOnImage} numberOfLines={2}>
                {topic.title}
              </Text>
              <Text style={styles.posterMetaText} numberOfLines={1} allowFontScaling={false}>
                {authorLabel}
                {viewsSuffix}
              </Text>
            </View>
          </>
        ) : (
          <>
            <View style={styles.cardTop}>
              <View
                style={[
                  styles.rankBadge,
                  {
                    backgroundColor: isTopThree ? `${colors.brand}1A` : colors.surface2,
                  },
                ]}
              >
                <Text
                  style={[
                    styles.rankText,
                    {
                      color: isTopThree ? colors.brand : colors.textSecondary,
                    },
                  ]}
                  allowFontScaling={false}
                >
                  #{rank}
                </Text>
              </View>

              <View style={[styles.nodeBadge, { backgroundColor: colors.surface2 }]}>
                <Text
                  style={[styles.nodeBadgeText, { color: colors.textSecondary }]}
                  numberOfLines={1}
                  allowFontScaling={false}
                >
                  {nodeLabel}
                </Text>
              </View>

              <View style={styles.spacer} />

              <View style={styles.repliesWrap}>
                <Ionicons name="chatbubble-outline" size={12} color={colors.iconInactive} />
                <Text
                  style={[styles.metaText, { color: colors.textSecondary }]}
                  allowFontScaling={false}
                >
                  {formatCount(topic.replies)}
                </Text>
              </View>
            </View>

            <Text
              style={[
                styles.cardTitle,
                { color: isRead ? colors.textVisited : colors.textPrimary },
              ]}
              numberOfLines={2}
            >
              {topic.title}
            </Text>

            <View style={styles.cardFooter}>
              <Text
                style={[styles.metaText, { color: colors.textTertiary }]}
                numberOfLines={1}
                allowFontScaling={false}
              >
                {topic.member?.username ? `@${topic.member.username}` : nodeLabel}
              </Text>
            </View>
          </>
        )}
      </Pressable>
    </Animated.View>
  );
});

interface PaginationDotProps {
  index: number;
  targetOffset: number;
  snapInterval: number;
  scrollX: SharedValue<number>;
  activeColor: string;
  inactiveColor: string;
  onPress: (index: number) => void;
}

const PaginationDot = React.memo(function PaginationDot({
  index,
  targetOffset,
  snapInterval,
  scrollX,
  activeColor,
  inactiveColor,
  onPress,
}: PaginationDotProps) {
  const animatedStyle = useAnimatedStyle(() => {
    const distance = Math.abs(scrollX.value - targetOffset);
    const width = interpolate(distance, [0, snapInterval], [16, 5], Extrapolation.CLAMP);
    const opacity = interpolate(distance, [0, snapInterval], [1, 0.35], Extrapolation.CLAMP);
    return {
      width,
      opacity,
      backgroundColor: distance < snapInterval * 0.5 ? activeColor : inactiveColor,
    };
  });

  return (
    <Pressable
      onPress={() => onPress(index)}
      hitSlop={6}
      accessibilityRole="button"
      accessibilityLabel={`切换到第 ${index + 1} 条今日热议`}
    >
      <Animated.View style={[styles.dot, animatedStyle]} />
    </Pressable>
  );
});

export function HotTopicsHeader({ getBackgroundUri, onSelectTopic }: HotTopicsHeaderProps) {
  const { colors } = useAppTheme();
  const { width: windowWidth } = useWindowDimensions();
  const [measuredWidth, setMeasuredWidth] = useState<number | null>(null);
  const [activeIndex, setActiveIndex] = useState(0);

  const { data, isLoading, isRefetching } = useTrendingTopics(12);
  const { enabled: imageServiceEnabled, useCustomServer, getTopicImageUrl } = useImageService();
  const { isUserBlocked, isTopicHidden, isTitleBlocked } = useModeration();
  useNodeSeekCookieVersion();

  const scrollRef = useAnimatedRef<Animated.ScrollView>();
  const scrollX = useSharedValue(0);
  const lastReportedIndex = useSharedValue(0);

  const activeIndexRef = useRef(0);
  const isFocusedRef = useRef(true);
  const isAppActiveRef = useRef(AppState.currentState === 'active');
  const isDraggingRef = useRef(false);
  const autoScrollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const snapOffsetsRef = useRef<number[]>([]);

  const handleWrapperLayout = useCallback((event: LayoutChangeEvent) => {
    const nextWidth = Math.round(event.nativeEvent.layout.width);
    if (nextWidth > 0) {
      setMeasuredWidth((prev) => (prev === nextWidth ? prev : nextWidth));
    }
  }, []);

  const hotTopics = useMemo<RankedHotTopic[]>(() => {
    return (data ?? [])
      .filter(
        (item) =>
          !isTopicHidden(item.id) &&
          !isUserBlocked(item.member?.username) &&
          !isTitleBlocked(item.title),
      )
      .slice(0, 10)
      .map((topic, index) => ({ topic, rank: index + 1 }));
  }, [data, isTopicHidden, isUserBlocked, isTitleBlocked]);

  const hotTopicList = useMemo(() => hotTopics.map((item) => item.topic), [hotTopics]);
  const smartCoverEnabled = imageServiceEnabled && !useCustomServer && !getBackgroundUri;
  const extractedCovers = useHotTopicCovers(hotTopicList, smartCoverEnabled);

  const effectiveWidth = measuredWidth ?? windowWidth;
  const cardWidth = Math.round(
    Math.min(
      Math.max(effectiveWidth * CARD_WIDTH_RATIO, MIN_CARD_WIDTH),
      Math.min(MAX_CARD_WIDTH, Math.max(MIN_CARD_WIDTH, effectiveWidth - HORIZONTAL_PADDING * 2)),
    ),
  );
  const snapInterval = cardWidth + CARD_GAP;

  const snapOffsets = useMemo(() => {
    const count = hotTopics.length;
    if (count === 0) return [];
    const totalContentWidth =
      HORIZONTAL_PADDING * 2 + count * cardWidth + Math.max(0, count - 1) * CARD_GAP;
    const maxScrollX = Math.max(0, totalContentWidth - effectiveWidth);
    return hotTopics.map((_, index) => Math.min(index * snapInterval, maxScrollX));
  }, [hotTopics, cardWidth, effectiveWidth, snapInterval]);

  const syncActiveIndex = useCallback((nextIndex: number) => {
    activeIndexRef.current = nextIndex;
    setActiveIndex(nextIndex);
  }, []);

  useEffect(() => {
    snapOffsetsRef.current = snapOffsets;
  }, [snapOffsets]);

  const clearAutoScrollTimer = useCallback(() => {
    if (autoScrollTimerRef.current !== null) {
      clearTimeout(autoScrollTimerRef.current);
      autoScrollTimerRef.current = null;
    }
  }, []);

  const scheduleAutoScroll = useCallback(() => {
    const armTimer = () => {
      clearAutoScrollTimer();
      const offsets = snapOffsetsRef.current;
      if (
        offsets.length <= 1 ||
        !isFocusedRef.current ||
        !isAppActiveRef.current ||
        isDraggingRef.current
      ) {
        return;
      }

      autoScrollTimerRef.current = setTimeout(() => {
        autoScrollTimerRef.current = null;
        const latestOffsets = snapOffsetsRef.current;
        if (
          latestOffsets.length <= 1 ||
          !isFocusedRef.current ||
          !isAppActiveRef.current ||
          isDraggingRef.current
        ) {
          return;
        }

        const currentIdx = Math.min(activeIndexRef.current, latestOffsets.length - 1);
        const currentOffset = latestOffsets[currentIdx] ?? 0;

        let nextIdx = 0;
        for (let i = currentIdx + 1; i < latestOffsets.length; i += 1) {
          if (latestOffsets[i] > currentOffset + 1) {
            nextIdx = i;
            break;
          }
        }

        const nextOffset = latestOffsets[nextIdx] ?? 0;
        activeIndexRef.current = nextIdx;
        setActiveIndex(nextIdx);
        scrollRef.current?.scrollTo({ x: nextOffset, animated: true });
        armTimer();
      }, AUTO_SCROLL_INTERVAL_MS);
    };

    armTimer();
  }, [clearAutoScrollTimer, scrollRef]);

  useFocusEffect(
    useCallback(() => {
      isFocusedRef.current = true;
      scheduleAutoScroll();
      return () => {
        isFocusedRef.current = false;
        clearAutoScrollTimer();
      };
    }, [clearAutoScrollTimer, scheduleAutoScroll]),
  );

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (nextState: AppStateStatus) => {
      const isActive = nextState === 'active';
      isAppActiveRef.current = isActive;
      if (isActive) {
        scheduleAutoScroll();
      } else {
        clearAutoScrollTimer();
      }
    });
    return () => {
      subscription.remove();
    };
  }, [clearAutoScrollTimer, scheduleAutoScroll]);

  useEffect(() => {
    if (snapOffsets.length <= 1) {
      clearAutoScrollTimer();
      return;
    }
    scheduleAutoScroll();
    return clearAutoScrollTimer;
  }, [clearAutoScrollTimer, scheduleAutoScroll, snapOffsets]);

  const scrollHandler = useAnimatedScrollHandler({
    onScroll: (event) => {
      const x = event.contentOffset.x;
      scrollX.value = x;

      const count = snapOffsets.length;
      if (count === 0) return;

      let nearest = 0;
      let minDiff = Math.abs(x - snapOffsets[0]);
      for (let i = 1; i < count; i += 1) {
        const diff = Math.abs(x - snapOffsets[i]);
        if (diff < minDiff) {
          minDiff = diff;
          nearest = i;
        }
      }

      if (nearest !== lastReportedIndex.value) {
        lastReportedIndex.value = nearest;
        runOnJS(syncActiveIndex)(nearest);
      }
    },
  });

  const handleScrollBeginDrag = useCallback(() => {
    isDraggingRef.current = true;
    clearAutoScrollTimer();
  }, [clearAutoScrollTimer]);

  const handleScrollEnd = useCallback(() => {
    isDraggingRef.current = false;
    scheduleAutoScroll();
  }, [scheduleAutoScroll]);

  const openTopic = useOpenTopic(onSelectTopic);
  const handlePressTopic = useCallback(
    (topic: TopicSummary) => {
      if (isDrawerGestureBlockingTap()) return;
      void Haptics.selectionAsync();
      openTopic(topic);
    },
    [openTopic],
  );

  const handlePressDot = useCallback(
    (index: number) => {
      const offset = snapOffsets[index];
      if (offset === undefined) return;
      void Haptics.selectionAsync();
      activeIndexRef.current = index;
      scrollRef.current?.scrollTo({ x: offset, animated: true });
      setActiveIndex(index);
      scheduleAutoScroll();
    },
    [snapOffsets, scrollRef, scheduleAutoScroll],
  );

  const showSkeleton = (isLoading || isRefetching) && hotTopics.length === 0;
  const safeActiveIndex = hotTopics.length > 0 ? Math.min(activeIndex, hotTopics.length - 1) : 0;
  const displayIndex = safeActiveIndex + 1;

  const scrollView = (
    <Animated.ScrollView
      ref={scrollRef}
      horizontal
      nestedScrollEnabled
      decelerationRate="fast"
      disableIntervalMomentum
      snapToOffsets={snapOffsets.length > 1 ? snapOffsets : undefined}
      scrollEventThrottle={16}
      onScroll={scrollHandler}
      onScrollBeginDrag={handleScrollBeginDrag}
      onScrollEndDrag={handleScrollEnd}
      onMomentumScrollEnd={handleScrollEnd}
      contentInsetAdjustmentBehavior="never"
      automaticallyAdjustContentInsets={false}
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={styles.scrollContent}
    >
      {showSkeleton
        ? SKELETON_ITEMS.map((idx) => (
            <View
              key={idx}
              style={[
                styles.card,
                {
                  width: cardWidth,
                  backgroundColor: colors.surface2,
                  borderColor: colors.divider,
                },
              ]}
            >
              <View style={styles.cardTop}>
                <View style={[styles.skeletonPill, { backgroundColor: colors.divider }]} />
                <View style={styles.spacer} />
                <View style={[styles.skeletonShortPill, { backgroundColor: colors.divider }]} />
              </View>
              <View style={styles.spacer} />
              <View style={styles.skeletonTitleGroup}>
                <View style={[styles.skeletonLineLong, { backgroundColor: colors.divider }]} />
                <View style={[styles.skeletonLineMed, { backgroundColor: colors.divider }]} />
              </View>
            </View>
          ))
        : hotTopics.map(({ topic, rank }, index) => {
            const customUri =
              getBackgroundUri?.(topic, index) ?? getTopicImageUrl(topic.id) ?? undefined;
            const bgUri = customUri ?? (smartCoverEnabled ? extractedCovers[topic.id] : undefined);
            const posterEnabled =
              Boolean(getBackgroundUri) ||
              (imageServiceEnabled && (!useCustomServer || Boolean(customUri)));
            const targetOffset = snapOffsets[index] ?? index * snapInterval;
            return (
              <HotTopicCard
                key={topic.id}
                topic={topic}
                rank={rank}
                posterEnabled={posterEnabled}
                bgUri={bgUri}
                cardWidth={cardWidth}
                targetOffset={targetOffset}
                snapInterval={snapInterval}
                scrollX={scrollX}
                onPress={handlePressTopic}
              />
            );
          })}
    </Animated.ScrollView>
  );

  return (
    <View onLayout={handleWrapperLayout} style={[styles.wrapper, { backgroundColor: colors.card }]}>
      <View style={styles.titleRow}>
        <View style={styles.titleLeft}>
          <Ionicons name="flame" size={14} color={colors.brand} />
          <Text
            style={[typography.sectionHeader, { color: colors.textPrimary }]}
            allowFontScaling={false}
          >
            今日热议
          </Text>
          {hotTopics.length > 1 ? (
            <Text
              style={[styles.counterText, { color: colors.textTertiary }]}
              allowFontScaling={false}
            >
              · {displayIndex}/{hotTopics.length}
            </Text>
          ) : null}
        </View>
        <Pressable
          hitSlop={8}
          onPress={() => {
            if (isDrawerGestureBlockingTap()) return;
            void Haptics.selectionAsync();
            router.push('/hot-list');
          }}
          style={styles.moreHotListBtn}
        >
          <Text
            style={[styles.counterText, { color: colors.textTertiary }]}
            allowFontScaling={false}
          >
            热榜
          </Text>
          <Ionicons name="chevron-forward" size={12} color={colors.textTertiary} />
        </Pressable>
      </View>

      {Platform.OS === 'ios' ? (
        <ScrollViewMarker
          scrollEdgeEffects={{
            top: 'hidden',
            bottom: 'hidden',
            left: 'hidden',
            right: 'hidden',
          }}
        >
          {scrollView}
        </ScrollViewMarker>
      ) : (
        scrollView
      )}

      <View style={styles.paginationRow}>
        {hotTopics.length > 1
          ? hotTopics.map(({ topic }, index) => (
              <PaginationDot
                key={topic.id}
                index={index}
                targetOffset={snapOffsets[index] ?? index * snapInterval}
                snapInterval={snapInterval}
                scrollX={scrollX}
                activeColor={colors.brand}
                inactiveColor={colors.textTertiary}
                onPress={handlePressDot}
              />
            ))
          : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: {
    height: HOT_HEADER_HEIGHT,
    paddingTop: spacing.sm,
    paddingBottom: 2,
    justifyContent: 'space-between',
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: HORIZONTAL_PADDING,
    marginBottom: 6,
  },
  titleLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  moreHotListBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
  },
  counterText: {
    fontSize: 12,
    fontWeight: '500',
    lineHeight: 16,
    fontVariant: ['tabular-nums'],
  },
  scrollContent: {
    paddingHorizontal: HORIZONTAL_PADDING,
    gap: CARD_GAP,
    alignItems: 'center',
  },
  card: {
    height: CARD_HEIGHT,
    borderRadius: radius.card,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 12,
    justifyContent: 'space-between',
    overflow: 'hidden',
  },
  cardPressed: {
    opacity: 0.92,
  },
  bgScrimGradient: {
    backgroundImage:
      'linear-gradient(to bottom, rgba(0, 0, 0, 0.22) 0%, rgba(0, 0, 0, 0.08) 32%, rgba(0, 0, 0, 0.62) 68%, rgba(0, 0, 0, 0.9) 100%)',
  },
  posterSoftVignette: {
    backgroundImage:
      'linear-gradient(to bottom, rgba(0, 0, 0, 0.04) 0%, rgba(0, 0, 0, 0.14) 55%, rgba(0, 0, 0, 0.38) 100%)',
  },
  orbPrimary: {
    position: 'absolute',
    width: 164,
    height: 164,
    borderRadius: 82,
  },
  orbSecondary: {
    position: 'absolute',
    width: 132,
    height: 132,
    borderRadius: 66,
  },
  decorRing: {
    position: 'absolute',
    right: -34,
    bottom: -44,
    width: 140,
    height: 140,
    borderRadius: 70,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255, 255, 255, 0.12)',
  },
  watermarkIcon: {
    position: 'absolute',
    right: 12,
    bottom: -6,
    transform: [{ rotate: '-10deg' }],
  },
  posterBottomGroup: {
    gap: 4,
  },
  posterMetaText: {
    color: 'rgba(255, 255, 255, 0.72)',
    fontSize: 11,
    lineHeight: 14,
    fontVariant: ['tabular-nums'],
  },
  hiddenImage: {
    opacity: 0,
  },
  overlayTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  overlayPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    maxWidth: '70%',
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: radius.pill,
    backgroundColor: 'rgba(18, 18, 22, 0.58)',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255, 255, 255, 0.14)',
  },
  overlayRankText: {
    color: 'rgba(255, 255, 255, 0.9)',
    fontSize: 11,
    fontWeight: '700',
    lineHeight: 14,
  },
  overlayTopRankText: {
    color: '#FFAA66',
  },
  overlayDotText: {
    color: 'rgba(255, 255, 255, 0.6)',
    fontSize: 11,
    lineHeight: 14,
  },
  overlayPillText: {
    flexShrink: 1,
    color: '#FFFFFF',
    fontSize: 11,
    fontWeight: '600',
    lineHeight: 14,
  },
  overlayRepliesPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: radius.pill,
    backgroundColor: 'rgba(18, 18, 22, 0.58)',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255, 255, 255, 0.14)',
  },
  overlayRepliesText: {
    color: '#FFFFFF',
    fontSize: 11,
    fontWeight: '600',
    lineHeight: 14,
    fontVariant: ['tabular-nums'],
  },
  cardTitleOnImage: {
    color: '#FFFFFF',
    fontSize: 14.5,
    fontWeight: '600',
    lineHeight: 19.5,
    letterSpacing: -0.2,
    textShadowColor: 'rgba(0, 0, 0, 0.5)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 4,
  },
  cardTop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  rankBadge: {
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: radius.soft,
  },
  rankText: {
    fontSize: 11,
    fontWeight: '700',
    lineHeight: 14,
  },
  nodeBadge: {
    maxWidth: '58%',
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: radius.soft,
  },
  nodeBadgeText: {
    fontSize: 11,
    fontWeight: '600',
    lineHeight: 14,
  },
  spacer: {
    flex: 1,
  },
  repliesWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
  },
  cardTitle: {
    fontSize: 14.5,
    fontWeight: '600',
    lineHeight: 20,
    letterSpacing: -0.2,
  },
  cardFooter: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  metaText: {
    fontSize: 11.5,
    lineHeight: 15,
    fontVariant: ['tabular-nums'],
  },
  paginationRow: {
    height: 14,
    marginTop: 4,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
  },
  dot: {
    height: 5,
    borderRadius: radius.pill,
  },
  skeletonPill: {
    width: 78,
    height: 18,
    borderRadius: radius.pill,
  },
  skeletonShortPill: {
    width: 42,
    height: 18,
    borderRadius: radius.pill,
  },
  skeletonTitleGroup: {
    gap: 6,
  },
  skeletonLineLong: {
    width: '92%',
    height: 14,
    borderRadius: 4,
  },
  skeletonLineMed: {
    width: '62%',
    height: 14,
    borderRadius: 4,
  },
});
