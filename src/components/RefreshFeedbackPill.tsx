import Ionicons from '@react-native-vector-icons/ionicons';
import { GlassView, isLiquidGlassAvailable } from 'expo-glass-effect';
import { Image } from 'expo-image';
import { SymbolView } from 'expo-symbols';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Platform, StyleSheet, Text, View, type LayoutChangeEvent } from 'react-native';
import { useCollapsingTabsContext } from 'react-native-collapsible-tab';
import Animated, {
  cancelAnimation,
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withSpring,
  withTiming,
} from 'react-native-reanimated';

import { useAppTheme } from '@/theme/ThemeProvider';
import { spacing } from '@/theme/tokens';
import type { RefreshFeedbackState } from '@/utils/refreshResult';

const SPINNER_BUBBLE_SIZE = 38;
const CAPSULE_HEIGHT = 35;
const HOLD_DURATION_MS = 1150;
const EXIT_DURATION_MS = 220;
const DUAL_RING_PERIOD_MS = 920;

export interface RefreshFeedbackPillProps {
  feedback: RefreshFeedbackState | null;
  /** Pass `refreshing` from `usePullToRefresh` to show Qingbo's floating dual-ring spinner bubble before morphing into the result capsule. */
  refreshing?: boolean;
  onHidden?: (id: number) => void;
  topOffset?: number;
  followCollapsibleHeader?: boolean;
}

function buildArcSvgDataUri(params: {
  viewSize: number;
  radius: number;
  strokeWidth: number;
  trimStart: number;
  trimEnd: number;
  stroke: string;
}): string {
  const { viewSize, radius, strokeWidth, trimStart, trimEnd, stroke } = params;
  const center = viewSize / 2;
  const circumference = 2 * Math.PI * radius;
  const dash = ((trimEnd - trimStart) * circumference).toFixed(2);
  const gap = circumference.toFixed(2);
  const offset = (-trimStart * circumference).toFixed(2);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${viewSize}" height="${viewSize}" viewBox="0 0 ${viewSize} ${viewSize}"><circle cx="${center}" cy="${center}" r="${radius}" fill="none" stroke="${stroke}" stroke-width="${strokeWidth}" stroke-linecap="round" stroke-dasharray="${dash} ${gap}" stroke-dashoffset="${offset}"/></svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

/**
 * 1:1 port of Qingbo's `DwellDualRingSpinner`:
 * - Faint circular track (`0.14` opacity, `2.2pt` stroke)
 * - Outer clockwise round-cap arc (`trim 0.08..0.42`, `+360°` / `0.92s`)
 * - Inner counter-clockwise round-cap arc (`trim 0.58..0.86`, `size * 0.62`, `-360°` / `0.92s`)
 */
function QingboDualRingSpinner({ size = 18, isDark }: { size?: number; isDark: boolean }) {
  const outerRotation = useSharedValue(0);
  const innerRotation = useSharedValue(0);

  useEffect(() => {
    outerRotation.set(0);
    innerRotation.set(0);
    outerRotation.set(
      withRepeat(
        withTiming(360, { duration: DUAL_RING_PERIOD_MS, easing: Easing.linear }),
        -1,
        false,
      ),
    );
    innerRotation.set(
      withRepeat(
        withTiming(-360, { duration: DUAL_RING_PERIOD_MS, easing: Easing.linear }),
        -1,
        false,
      ),
    );
    return () => {
      cancelAnimation(outerRotation);
      cancelAnimation(innerRotation);
    };
  }, [innerRotation, outerRotation]);

  const outerAnimatedStyle = useAnimatedStyle(() => ({
    transform: [{ rotate: `${outerRotation.value}deg` }],
  }));

  const innerAnimatedStyle = useAnimatedStyle(() => ({
    transform: [{ rotate: `${innerRotation.value}deg` }],
  }));

  const trackColor = isDark ? 'rgba(255, 255, 255, 0.16)' : 'rgba(0, 0, 0, 0.14)';
  const outerStroke = isDark ? 'rgba(255, 255, 255, 0.88)' : 'rgba(26, 26, 27, 0.86)';
  const innerStroke = isDark ? 'rgba(255, 255, 255, 0.54)' : 'rgba(124, 124, 124, 0.62)';

  const outerArcUri = useMemo(
    () =>
      buildArcSvgDataUri({
        viewSize: 24,
        radius: 9.8,
        strokeWidth: 2.7,
        trimStart: 0.08,
        trimEnd: 0.42,
        stroke: outerStroke,
      }),
    [outerStroke],
  );

  const innerArcUri = useMemo(
    () =>
      buildArcSvgDataUri({
        viewSize: 24,
        radius: 9.8 * 0.62,
        strokeWidth: 2.2,
        trimStart: 0.58,
        trimEnd: 0.86,
        stroke: innerStroke,
      }),
    [innerStroke],
  );

  return (
    <View style={[styles.spinnerBox, { width: size, height: size }]}>
      <View
        style={[
          styles.spinnerTrack,
          {
            width: size,
            height: size,
            borderRadius: size / 2,
            borderColor: trackColor,
          },
        ]}
      />
      <Animated.View style={[StyleSheet.absoluteFill, outerAnimatedStyle]}>
        <Image source={{ uri: outerArcUri }} style={styles.spinnerArcImg} contentFit="contain" />
      </Animated.View>
      <Animated.View style={[StyleSheet.absoluteFill, innerAnimatedStyle]}>
        <Image source={{ uri: innerArcUri }} style={styles.spinnerArcImg} contentFit="contain" />
      </Animated.View>
    </View>
  );
}

function estimateCompletedCapsuleWidth(message: string): number {
  let units = 0;
  for (const ch of message) {
    units += ch.charCodeAt(0) > 255 ? 13.8 : 7.8;
  }
  // horizontal padding (15 * 2) + icon (14) + gap (7) + text width
  return Math.max(106, Math.ceil(30 + 14 + 7 + units));
}

function RefreshFloatingCapsuleBody({
  refreshing,
  feedback,
  onHidden,
}: {
  refreshing: boolean;
  feedback: RefreshFeedbackState | null;
  onHidden?: (id: number) => void;
}) {
  const { colors } = useAppTheme();
  const useLiquidGlass = Platform.OS === 'ios' && isLiquidGlassAvailable();

  const [measuredResultWidth, setMeasuredResultWidth] = useState(0);
  const onHiddenRef = useRef(onHidden);
  useEffect(() => {
    onHiddenRef.current = onHidden;
  }, [onHidden]);

  const presence = useSharedValue(0);
  const morph = useSharedValue(0);
  const pillWidth = useSharedValue(SPINNER_BUBBLE_SIZE);
  const pillHeight = useSharedValue(SPINNER_BUBBLE_SIZE);

  const showCompleted = !refreshing && feedback !== null;
  const targetCompletedWidth = useMemo(() => {
    if (!feedback) return SPINNER_BUBBLE_SIZE;
    return measuredResultWidth > 0
      ? measuredResultWidth
      : estimateCompletedCapsuleWidth(feedback.message);
  }, [feedback, measuredResultWidth]);

  const handleResultRowLayout = useCallback((event: LayoutChangeEvent) => {
    const w = Math.ceil(event.nativeEvent.layout.width);
    if (w > SPINNER_BUBBLE_SIZE) {
      setMeasuredResultWidth((prev) => (Math.abs(prev - w) > 1 ? w : prev));
    }
  }, []);

  // Enter & morph between Qingbo's 38x38 dual-ring spinner circle and result capsule
  useEffect(() => {
    if (refreshing) {
      presence.set(
        withSpring(1, {
          damping: 19,
          stiffness: 320,
          mass: 0.8,
        }),
      );
      morph.set(withTiming(0, { duration: 150, easing: Easing.out(Easing.quad) }));
      pillWidth.set(
        withSpring(SPINNER_BUBBLE_SIZE, {
          damping: 19,
          stiffness: 320,
          mass: 0.8,
        }),
      );
      pillHeight.set(
        withSpring(SPINNER_BUBBLE_SIZE, {
          damping: 19,
          stiffness: 320,
          mass: 0.8,
        }),
      );
      return;
    }

    if (!feedback) {
      presence.set(withTiming(0, { duration: 180, easing: Easing.in(Easing.quad) }));
      return;
    }

    // Replicate Qingbo's `finishRefreshAnimation`: `.spring(response: 0.3, dampingFraction: 0.72)`
    presence.set(
      withSpring(1, {
        damping: 17,
        stiffness: 330,
        mass: 0.82,
      }),
    );
    morph.set(
      withSpring(1, {
        damping: 17,
        stiffness: 330,
        mass: 0.82,
      }),
    );
    pillWidth.set(
      withSpring(targetCompletedWidth, {
        damping: 17,
        stiffness: 330,
        mass: 0.82,
      }),
    );
    pillHeight.set(
      withSpring(CAPSULE_HEIGHT, {
        damping: 18,
        stiffness: 340,
        mass: 0.82,
      }),
    );
  }, [feedback, morph, pillHeight, pillWidth, presence, refreshing, targetCompletedWidth]);

  // Auto-dismiss timer for completed feedback state (`1.15s` hold + `0.22s` exit, matching Qingbo)
  const feedbackId = feedback?.id ?? null;
  useEffect(() => {
    if (refreshing || feedbackId === null) return;

    const exitTimer = setTimeout(() => {
      presence.set(
        withTiming(0, {
          duration: EXIT_DURATION_MS,
          easing: Easing.inOut(Easing.quad),
        }),
      );
    }, HOLD_DURATION_MS);

    const hideTimer = setTimeout(() => {
      onHiddenRef.current?.(feedbackId);
    }, HOLD_DURATION_MS + EXIT_DURATION_MS);

    return () => {
      clearTimeout(exitTimer);
      clearTimeout(hideTimer);
    };
  }, [feedbackId, presence, refreshing]);

  const outerPresenceStyle = useAnimatedStyle(() => ({
    opacity: presence.value,
    transform: [
      { translateY: (1 - presence.value) * -10 },
      { scale: 0.88 + 0.12 * presence.value },
    ],
  }));

  const morphShellStyle = useAnimatedStyle(() => ({
    width: pillWidth.value,
    height: pillHeight.value,
    borderRadius: pillHeight.value / 2,
  }));

  const spinnerLayerStyle = useAnimatedStyle(() => ({
    opacity: 1 - Math.min(1, morph.value * 1.35),
    transform: [{ scale: 1 - 0.32 * morph.value }],
  }));

  const resultLayerStyle = useAnimatedStyle(() => ({
    opacity: Math.max(0, (morph.value - 0.18) / 0.82),
    transform: [{ scale: 0.86 + 0.14 * morph.value }],
  }));

  const isUpdated = feedback?.tone === 'updated';
  const iconColor = isUpdated ? colors.brand : colors.textPrimary;
  const textColor = colors.textPrimary;

  const innerLayers = (
    <View style={styles.morphInner}>
      <Animated.View pointerEvents="none" style={[styles.centeredLayer, spinnerLayerStyle]}>
        <QingboDualRingSpinner size={18} isDark={colors.isDark} />
      </Animated.View>

      {feedback ? (
        <Animated.View pointerEvents="none" style={[styles.resultLayerWrap, resultLayerStyle]}>
          <View onLayout={handleResultRowLayout} style={styles.resultRow}>
            {Platform.OS === 'ios' ? (
              <SymbolView name="checkmark.circle.fill" size={14} tintColor={iconColor} />
            ) : (
              <Ionicons name="checkmark-circle" size={15} color={iconColor} />
            )}
            <Text
              style={[
                styles.pillText,
                { color: textColor, fontWeight: showCompleted ? '600' : '500' },
              ]}
              allowFontScaling={false}
              numberOfLines={1}
            >
              {feedback.message}
            </Text>
          </View>
        </Animated.View>
      ) : null}
    </View>
  );

  return (
    <Animated.View pointerEvents="none" style={outerPresenceStyle}>
      {useLiquidGlass ? (
        <Animated.View style={[styles.glassShell, morphShellStyle]}>
          <GlassView
            glassEffectStyle="regular"
            colorScheme={colors.isDark ? 'dark' : 'light'}
            style={StyleSheet.absoluteFill}
          />
          {innerLayers}
        </Animated.View>
      ) : (
        <Animated.View
          style={[
            styles.solidShell,
            {
              backgroundColor: colors.isDark ? colors.surface2 : colors.card,
              borderColor: colors.divider,
            },
            morphShellStyle,
          ]}
        >
          {innerLayers}
        </Animated.View>
      )}
    </Animated.View>
  );
}

function CollapsibleHeaderOverlay({
  topOffset,
  children,
}: {
  topOffset: number;
  children: React.ReactNode;
}) {
  const { collapse, collapseRangeSV, paddingTop } = useCollapsingTabsContext();
  const positionStyle = useAnimatedStyle(() => ({
    top: paddingTop - Math.min(collapse.value, collapseRangeSV.value) + topOffset,
  }));

  return (
    <Animated.View pointerEvents="none" style={[styles.overlay, positionStyle]}>
      {children}
    </Animated.View>
  );
}

/**
 * Top floating refresh capsule ported from Qingbo (`DwellFloatingRefreshCapsule` + `DwellDualRingSpinner`):
 * spins a 38x38 dual-ring Liquid Glass bubble while refreshing, then springs open into `更新了 N 条` / `已是最新`.
 */
export function RefreshFeedbackPill({
  feedback,
  refreshing = false,
  onHidden,
  topOffset = spacing.sm,
  followCollapsibleHeader = false,
}: RefreshFeedbackPillProps) {
  if (!refreshing && !feedback) {
    return null;
  }

  const pill = (
    <RefreshFloatingCapsuleBody refreshing={refreshing} feedback={feedback} onHidden={onHidden} />
  );

  if (followCollapsibleHeader) {
    return <CollapsibleHeaderOverlay topOffset={topOffset}>{pill}</CollapsibleHeaderOverlay>;
  }

  return (
    <View pointerEvents="none" style={[styles.overlay, { top: topOffset }]}>
      {pill}
    </View>
  );
}

const styles = StyleSheet.create({
  overlay: {
    position: 'absolute',
    left: 0,
    right: 0,
    alignItems: 'center',
    zIndex: 20,
  },
  glassShell: {
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  solidShell: {
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#000',
    shadowOpacity: 0.09,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 3 },
    elevation: 3,
  },
  morphInner: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    alignItems: 'center',
    justifyContent: 'center',
  },
  centeredLayer: {
    position: 'absolute',
    alignItems: 'center',
    justifyContent: 'center',
  },
  resultLayerWrap: {
    position: 'absolute',
    alignItems: 'center',
    justifyContent: 'center',
  },
  resultRow: {
    height: CAPSULE_HEIGHT,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 15,
    gap: 7,
  },
  pillText: {
    fontSize: 13.5,
    lineHeight: 18,
  },
  spinnerBox: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  spinnerTrack: {
    borderWidth: 2,
  },
  spinnerArcImg: {
    width: '100%',
    height: '100%',
  },
});
