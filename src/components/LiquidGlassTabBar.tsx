import Ionicons from '@react-native-vector-icons/ionicons';
import { GlassView, isLiquidGlassAvailable } from 'expo-glass-effect';
import * as Haptics from 'expo-haptics';
import { SymbolView } from 'expo-symbols';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  I18nManager,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type LayoutChangeEvent,
} from 'react-native';
import type { TabBarRenderProps } from 'react-native-collapsible-tab';
import Animated, {
  useAnimatedReaction,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
} from 'react-native-reanimated';

import { useAppTheme } from '@/theme/ThemeProvider';

interface TabLayout {
  x: number;
  width: number;
}

const PILL_SPRING = {
  damping: 24,
  stiffness: 280,
  mass: 0.82,
} as const;

export interface LiquidGlassTabBarProps extends TabBarRenderProps {
  onPressEditTabs?: () => void;
}

/**
 * 首页方案 A：iOS 26 液态玻璃滑动胶囊标签栏（Sliding Liquid Glass Pill）。
 * - 选中态滑块采用原生 `GlassView` 液态玻璃胶囊（低版本系统自动降级为 UISegmentedControl 风格浮起滑块）；
 * - 左右滑动列表时 1:1 实时跟随手指并带有液态弹性微形变，直接点按跨板块切换时走阻尼弹簧动画；
 * - 右侧编辑入口采用无分割线的独立原生 SF Symbol 玻璃圆钮。
 */
export function LiquidGlassTabBar({
  tabNames,
  tabLabels,
  indexDecimal,
  activeIndex,
  onTabPress,
  onPressEditTabs,
}: LiquidGlassTabBarProps) {
  const { colors, accentColor } = useAppTheme();
  const useLiquidGlass = Platform.OS === 'ios' && isLiquidGlassAvailable();
  const glassColorScheme = colors.isDark ? 'dark' : 'light';

  const scrollRef = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const layoutsJS = useRef<TabLayout[]>([]);
  const layoutsSV = useSharedValue<TabLayout[]>([]);
  const rowWidthSV = useSharedValue(0);
  const [barWidth, setBarWidth] = useState(0);
  const isRTL = I18nManager.isRTL;

  // 平滑位置：手势拖动时紧跟 indexDecimal，点击远端标签跳变时以弹簧平滑过渡
  const smoothIndex = useSharedValue(activeIndex);
  const isTapAnimating = useSharedValue(false);
  const tapTargetIndex = useSharedValue(activeIndex);

  useAnimatedReaction(
    () => indexDecimal.value,
    (nextVal, prevVal) => {
      if (prevVal === null) {
        smoothIndex.value = nextVal;
        return;
      }
      if (isTapAnimating.value) {
        if (Math.abs(nextVal - tapTargetIndex.value) < 0.02) {
          isTapAnimating.value = false;
          smoothIndex.value = nextVal;
        }
        return;
      }
      // 若单帧突跳超过 0.85（例如跨多个标签点击切换），用阻尼弹簧过渡而非瞬移
      if (Math.abs(nextVal - prevVal) > 0.85) {
        smoothIndex.value = withSpring(nextVal, PILL_SPRING);
      } else {
        smoothIndex.value = nextVal;
      }
    },
  );

  const handleBarLayout = useCallback((e: LayoutChangeEvent) => {
    setBarWidth(e.nativeEvent.layout.width);
  }, []);

  const handleItemLayout = useCallback(
    (index: number, e: LayoutChangeEvent) => {
      const { x, width } = e.nativeEvent.layout;
      layoutsJS.current[index] = { x, width };
      layoutsSV.value = layoutsJS.current.slice();
    },
    [layoutsSV],
  );

  // 选中板块自动平滑滚至轨道中央
  useEffect(() => {
    if (barWidth <= 0) return;
    const layout = layoutsJS.current[activeIndex];
    if (!layout) return;
    scrollRef.current?.scrollTo({
      x: Math.max(0, layout.x + layout.width / 2 - barWidth / 2),
      animated: true,
    });
  }, [activeIndex, barWidth]);

  const slidingPillStyle = useAnimatedStyle(() => {
    const hidden = {
      opacity: 0,
      width: 0,
      transform: [{ translateX: 0 }, { scaleY: 1 }],
    };
    const layouts = layoutsSV.value;
    const count = tabNames.length;
    if (count === 0 || layouts.length < count || (isRTL && rowWidthSV.value <= 0)) {
      return hidden;
    }
    for (let i = 0; i < count; i += 1) {
      if (!layouts[i]) return hidden;
    }

    const pos = Math.min(Math.max(smoothIndex.value, 0), count - 1);
    const i0 = Math.floor(pos);
    const i1 = Math.min(i0 + 1, count - 1);
    const fraction = pos - i0;
    const l0 = layouts[i0] as TabLayout;
    const l1 = layouts[i1] as TabLayout;

    // 液态微拉伸：在两个板块中间过渡时横向略微舒展、纵向微收，呈现水滴滑移质感
    const midProgress = Math.sin(fraction * Math.PI);
    const extraStretch = midProgress * 6;
    const baseWidth = l0.width + (l1.width - l0.width) * fraction;
    const width = baseWidth + extraStretch;
    const baseX = l0.x + (l1.x - l0.x) * fraction - extraStretch * 0.5;
    const translateX = isRTL ? baseX + width - rowWidthSV.value : baseX;
    const scaleY = 1 - midProgress * 0.035;

    return {
      opacity: 1,
      width,
      transform: [{ translateX }, { scaleY }],
    };
  }, [tabNames.length, isRTL]);

  const handlePressTab = useCallback(
    (name: string, index: number) => {
      if (index !== activeIndex) {
        tapTargetIndex.value = index;
        isTapAnimating.value = true;
        smoothIndex.value = withSpring(index, PILL_SPRING, (finished) => {
          if (finished) {
            isTapAnimating.value = false;
          }
        });
      }
      onTabPress(name);
    },
    [activeIndex, isTapAnimating, onTabPress, smoothIndex, tapTargetIndex],
  );

  const trackBg = colors.isDark ? 'rgba(255, 255, 255, 0.065)' : 'rgba(118, 118, 128, 0.105)';
  const fallbackPillBg = colors.isDark ? 'rgba(99, 99, 104, 0.78)' : '#FFFFFF';
  const activeTextColor = accentColor === 'default' ? colors.textPrimary : colors.brand;

  return (
    <View style={[styles.outerRow, { backgroundColor: colors.card }]}>
      <View style={styles.scrollArea} onLayout={handleBarLayout}>
        <ScrollView
          ref={scrollRef}
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.scrollContent}
          onContentSizeChange={(w) => {
            rowWidthSV.value = w;
          }}
        >
          <View
            accessibilityRole="tablist"
            style={[styles.trackRail, { backgroundColor: trackBg }]}
          >
            <Animated.View
              pointerEvents="none"
              style={[
                styles.slidingPillOuter,
                !useLiquidGlass && [
                  styles.fallbackPillShadow,
                  {
                    backgroundColor: fallbackPillBg,
                    borderColor: colors.isDark
                      ? 'rgba(255, 255, 255, 0.16)'
                      : 'rgba(0, 0, 0, 0.04)',
                  },
                ],
                slidingPillStyle,
              ]}
            >
              {useLiquidGlass ? (
                <GlassView
                  glassEffectStyle="regular"
                  isInteractive
                  colorScheme={glassColorScheme}
                  style={[
                    styles.glassPillFill,
                    {
                      borderColor: colors.isDark
                        ? 'rgba(255, 255, 255, 0.22)'
                        : 'rgba(255, 255, 255, 0.72)',
                    },
                  ]}
                />
              ) : null}
            </Animated.View>

            {tabNames.map((name, index) => {
              const focused = index === activeIndex;
              const label = tabLabels?.[name] ?? name;
              return (
                <Pressable
                  key={name}
                  hitSlop={{ top: 6, bottom: 6 }}
                  accessibilityRole="tab"
                  accessibilityState={{ selected: focused }}
                  accessibilityLabel={label}
                  onLayout={(e) => handleItemLayout(index, e)}
                  onPress={() => handlePressTab(name, index)}
                  style={({ pressed }) => [
                    styles.tabButton,
                    pressed && !focused ? { opacity: 0.65 } : null,
                  ]}
                >
                  <Text
                    maxFontSizeMultiplier={1.25}
                    style={[
                      styles.tabLabel,
                      {
                        color: focused ? activeTextColor : colors.textSecondary,
                        fontWeight: focused ? '700' : '500',
                      },
                    ]}
                  >
                    {label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </ScrollView>
      </View>

      {onPressEditTabs ? (
        <View style={styles.editBtnWrap}>
          {useLiquidGlass ? (
            <GlassView
              glassEffectStyle="regular"
              isInteractive
              colorScheme={glassColorScheme}
              style={styles.editGlassCircle}
            >
              <Pressable
                hitSlop={8}
                onPress={() => {
                  void Haptics.selectionAsync();
                  onPressEditTabs();
                }}
                accessibilityRole="button"
                accessibilityLabel="编辑首页标签"
                style={({ pressed }) => [styles.editPressFill, pressed && { opacity: 0.65 }]}
              >
                <SymbolView name="slider.horizontal.3" size={15.5} tintColor={colors.textPrimary} />
              </Pressable>
            </GlassView>
          ) : (
            <Pressable
              hitSlop={8}
              onPress={() => {
                void Haptics.selectionAsync();
                onPressEditTabs();
              }}
              accessibilityRole="button"
              accessibilityLabel="编辑首页标签"
              style={({ pressed }) => [
                styles.editFallbackCircle,
                {
                  backgroundColor: trackBg,
                  opacity: pressed ? 0.65 : 1,
                },
              ]}
            >
              {Platform.OS === 'ios' ? (
                <SymbolView name="slider.horizontal.3" size={15} tintColor={colors.textSecondary} />
              ) : (
                <Ionicons name="options-outline" size={17} color={colors.textSecondary} />
              )}
            </Pressable>
          )}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  outerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 5,
    paddingLeft: 10,
    paddingRight: 10,
    gap: 8,
  },
  scrollArea: {
    flex: 1,
    overflow: 'hidden',
  },
  scrollContent: {
    flexGrow: 1,
    alignItems: 'center',
  },
  trackRail: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 999,
    borderCurve: 'continuous',
    padding: 3,
    position: 'relative',
  },
  slidingPillOuter: {
    position: 'absolute',
    top: 3,
    bottom: 3,
    left: 0,
    borderRadius: 999,
    borderCurve: 'continuous',
    overflow: 'hidden',
  },
  fallbackPillShadow: {
    borderWidth: StyleSheet.hairlineWidth,
    shadowColor: '#000000',
    shadowOpacity: 0.12,
    shadowRadius: 3.5,
    shadowOffset: { width: 0, height: 1.5 },
    elevation: 2,
  },
  glassPillFill: {
    flex: 1,
    borderRadius: 999,
    borderCurve: 'continuous',
    borderWidth: StyleSheet.hairlineWidth,
  },
  tabButton: {
    paddingHorizontal: 14,
    height: 31,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 999,
    zIndex: 1,
  },
  tabLabel: {
    fontSize: 13.5,
    lineHeight: 18,
  },
  editBtnWrap: {
    justifyContent: 'center',
    alignItems: 'center',
  },
  editGlassCircle: {
    width: 34,
    height: 34,
    borderRadius: 17,
    overflow: 'hidden',
  },
  editPressFill: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  editFallbackCircle: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
