import * as Haptics from 'expo-haptics';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type LayoutChangeEvent,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated';

import { useAppTheme } from '@/theme/ThemeProvider';
import { parseCategoryChipLabel } from '@/utils/categoryChipLabel';

export interface FilterPillOption {
  key: string;
  label: string;
}

interface FilterPillsProps {
  options: FilterPillOption[];
  selectedKey: string;
  onSelect: (key: string) => void;
  equalDistribution?: boolean;
  style?: StyleProp<ViewStyle>;
}

const CHIP_SPRING = {
  damping: 22,
  stiffness: 300,
  mass: 0.75,
} as const;

interface FilterChipItemProps {
  option: FilterPillOption;
  index: number;
  active: boolean;
  equalDistribution: boolean;
  activeFillBg: string;
  activeTextColor: string;
  inactiveFillBg: string;
  inactiveBorderColor: string;
  inactiveTextColor: string;
  badgeBrandColor: string;
  isDark: boolean;
  onSelect: (key: string) => void;
  onLayout?: (index: number, e: LayoutChangeEvent) => void;
}

function FilterChipItem({
  option,
  index,
  active,
  equalDistribution,
  activeFillBg,
  activeTextColor,
  inactiveFillBg,
  inactiveBorderColor,
  inactiveTextColor,
  badgeBrandColor,
  isDark,
  onSelect,
  onLayout,
}: FilterChipItemProps) {
  const { title, badgeCount } = parseCategoryChipLabel(option.label);
  const focusProgress = useSharedValue(active ? 1 : 0);

  useEffect(() => {
    focusProgress.value = withSpring(active ? 1 : 0, CHIP_SPRING);
  }, [active, focusProgress]);

  const activeOverlayStyle = useAnimatedStyle(() => {
    const p = focusProgress.value;
    return {
      opacity: p,
      transform: [{ scale: 0.96 + 0.04 * p }],
    };
  });

  return (
    <Pressable
      hitSlop={{ top: 6, bottom: 6 }}
      accessibilityRole="tab"
      accessibilityState={{ selected: active }}
      accessibilityLabel={option.label}
      onLayout={onLayout ? (e) => onLayout(index, e) : undefined}
      onPress={() => {
        if (!active) {
          void Haptics.selectionAsync();
          onSelect(option.key);
        }
      }}
      style={({ pressed }) => [
        styles.chipOuter,
        equalDistribution ? styles.chipEqual : null,
        {
          backgroundColor: inactiveFillBg,
          borderColor: active ? 'transparent' : inactiveBorderColor,
          opacity: pressed && !active ? 0.72 : 1,
        },
      ]}
    >
      <Animated.View
        pointerEvents="none"
        style={[styles.chipActiveFill, { backgroundColor: activeFillBg }, activeOverlayStyle]}
      />

      <View style={styles.chipContentRow}>
        <Text
          numberOfLines={1}
          maxFontSizeMultiplier={1.25}
          style={[
            styles.chipLabel,
            {
              color: active ? activeTextColor : inactiveTextColor,
              fontWeight: active ? '700' : '600',
            },
          ]}
        >
          {title}
        </Text>

        {badgeCount !== null ? (
          <View
            style={[
              styles.countBadge,
              {
                backgroundColor: active
                  ? isDark
                    ? 'rgba(0, 0, 0, 0.16)'
                    : 'rgba(255, 255, 255, 0.24)'
                  : `${badgeBrandColor}1C`,
              },
            ]}
          >
            <Text
              allowFontScaling={false}
              style={[
                styles.countBadgeText,
                {
                  color: active ? activeTextColor : badgeBrandColor,
                },
              ]}
            >
              {badgeCount > 99 ? '99+' : String(badgeCount)}
            </Text>
          </View>
        ) : null}
      </View>
    </Pressable>
  );
}

/**
 * 方案 B：iOS「邮件 / Apple Music」风格独立分类芯片栏（Category Chips）。
 * 用于节点版块分组（全部版块 / 综合交流 / 技术测评…）与搜索范围切换。
 */
export function FilterPills({
  options,
  selectedKey,
  onSelect,
  equalDistribution = false,
  style,
}: FilterPillsProps) {
  const { colors, accentColor } = useAppTheme();
  const scrollRef = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const layoutsRef = useRef<{ x: number; width: number }[]>([]);
  const [barWidth, setBarWidth] = useState(0);

  const activeIndex = options.findIndex((opt) => opt.key === selectedKey);

  const useCustomAccent = accentColor !== 'default';
  const activeFillBg = useCustomAccent ? colors.brand : colors.isDark ? '#F2F2F7' : '#1C1C1E';
  const activeTextColor = useCustomAccent ? '#FFFFFF' : colors.isDark ? '#1C1C1E' : '#FFFFFF';

  const inactiveFillBg = colors.isDark ? 'rgba(255, 255, 255, 0.075)' : 'rgba(118, 118, 128, 0.10)';
  const inactiveBorderColor = colors.isDark
    ? 'rgba(255, 255, 255, 0.10)'
    : 'rgba(60, 60, 67, 0.07)';

  const handleItemLayout = useCallback((index: number, e: LayoutChangeEvent) => {
    layoutsRef.current[index] = {
      x: e.nativeEvent.layout.x,
      width: e.nativeEvent.layout.width,
    };
  }, []);

  useEffect(() => {
    if (equalDistribution || barWidth <= 0 || activeIndex < 0) return;
    const layout = layoutsRef.current[activeIndex];
    if (!layout) return;
    scrollRef.current?.scrollTo({
      x: Math.max(0, layout.x + layout.width / 2 - barWidth / 2),
      animated: true,
    });
  }, [activeIndex, barWidth, equalDistribution]);

  const chips = options.map((opt, index) => (
    <FilterChipItem
      key={opt.key}
      option={opt}
      index={index}
      active={opt.key === selectedKey}
      equalDistribution={equalDistribution}
      activeFillBg={activeFillBg}
      activeTextColor={activeTextColor}
      inactiveFillBg={inactiveFillBg}
      inactiveBorderColor={inactiveBorderColor}
      inactiveTextColor={colors.textSecondary}
      badgeBrandColor={colors.brand}
      isDark={colors.isDark}
      onSelect={onSelect}
      onLayout={equalDistribution ? undefined : handleItemLayout}
    />
  ));

  return (
    <View
      accessibilityRole="tablist"
      onLayout={(e) => setBarWidth(e.nativeEvent.layout.width)}
      style={[
        styles.wrapper,
        {
          backgroundColor: colors.card,
          borderBottomColor: colors.divider,
        },
        style,
      ]}
    >
      {equalDistribution ? (
        <View style={styles.equalRow}>{chips}</View>
      ) : (
        <ScrollView
          ref={scrollRef}
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.scrollContent}
        >
          {chips}
        </ScrollView>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    paddingVertical: 8,
  },
  equalRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    gap: 8,
  },
  scrollContent: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    gap: 8,
  },
  chipOuter: {
    height: 33,
    paddingHorizontal: 15,
    borderRadius: 999,
    borderCurve: 'continuous',
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
    position: 'relative',
  },
  chipEqual: {
    flex: 1,
    paddingHorizontal: 8,
  },
  chipActiveFill: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    borderRadius: 999,
    borderCurve: 'continuous',
  },
  chipContentRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    zIndex: 1,
  },
  chipLabel: {
    fontSize: 13.5,
    lineHeight: 18,
  },
  countBadge: {
    minWidth: 17,
    height: 17,
    paddingHorizontal: 4.5,
    borderRadius: 999,
    alignItems: 'center',
    justifyContent: 'center',
  },
  countBadgeText: {
    fontSize: 10.5,
    lineHeight: 13,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
    includeFontPadding: false,
  },
});
