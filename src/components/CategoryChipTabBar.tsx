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
import type { TabBarRenderProps } from 'react-native-collapsible-tab';
import Animated, {
  Extrapolation,
  interpolate,
  useAnimatedStyle,
  type SharedValue,
} from 'react-native-reanimated';

import { useAppTheme } from '@/theme/ThemeProvider';
import { parseCategoryChipLabel } from '@/utils/categoryChipLabel';

export interface CategoryChipTabBarProps extends TabBarRenderProps {
  /** 是否均分整行宽度（如消息页固定 4 项分类或他人主页固定 2 项分类） */
  equalDistribution?: boolean;
  /** 是否开启顶部大圆角衔接封面（如个人主页 16pt 圆角卡片头） */
  roundedTop?: boolean;
  style?: StyleProp<ViewStyle>;
}

interface ChipItemProps {
  name: string;
  rawLabel: string;
  index: number;
  focused: boolean;
  equalDistribution: boolean;
  indexDecimal: SharedValue<number>;
  activeFillBg: string;
  activeTextColor: string;
  inactiveFillBg: string;
  inactiveBorderColor: string;
  inactiveTextColor: string;
  badgeBrandColor: string;
  isDark: boolean;
  onPress: (name: string) => void;
  onLayout?: (index: number, e: LayoutChangeEvent) => void;
}

function CategoryChipItem({
  name,
  rawLabel,
  index,
  focused,
  equalDistribution,
  indexDecimal,
  activeFillBg,
  activeTextColor,
  inactiveFillBg,
  inactiveBorderColor,
  inactiveTextColor,
  badgeBrandColor,
  isDark,
  onPress,
  onLayout,
}: ChipItemProps) {
  const { title, badgeCount } = parseCategoryChipLabel(rawLabel);

  // 跟随左右滑动手势的连续选中进度（0 = 未选中，1 = 当前选中）
  const activeOverlayStyle = useAnimatedStyle(() => {
    const distance = Math.abs(indexDecimal.value - index);
    const progress = interpolate(distance, [0, 1], [1, 0], Extrapolation.CLAMP);
    return {
      opacity: progress,
      transform: [{ scale: 0.96 + 0.04 * progress }],
    };
  }, [index]);

  return (
    <Pressable
      hitSlop={{ top: 6, bottom: 6 }}
      accessibilityRole="tab"
      accessibilityState={{ selected: focused }}
      accessibilityLabel={rawLabel}
      onLayout={onLayout ? (e) => onLayout(index, e) : undefined}
      onPress={() => onPress(name)}
      style={({ pressed }) => [
        styles.chipOuter,
        equalDistribution ? styles.chipEqual : null,
        {
          backgroundColor: inactiveFillBg,
          borderColor: focused ? 'transparent' : inactiveBorderColor,
          opacity: pressed && !focused ? 0.72 : 1,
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
              color: focused ? activeTextColor : inactiveTextColor,
              fontWeight: focused ? '700' : '600',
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
                backgroundColor: focused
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
                  color: focused ? activeTextColor : badgeBrandColor,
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
 * 用于消息页（回复 / @我 / 收藏 / 私信）与个人主页（主题 / 回复）。
 */
export function CategoryChipTabBar({
  tabNames,
  tabLabels,
  indexDecimal,
  activeIndex,
  onTabPress,
  equalDistribution = false,
  roundedTop = false,
  style,
}: CategoryChipTabBarProps) {
  const { colors, accentColor } = useAppTheme();
  const scrollRef = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const layoutsRef = useRef<{ x: number; width: number }[]>([]);
  const [barWidth, setBarWidth] = useState(0);

  // 默认强调色下使用纯正 iOS 邮件 App 高对比深墨/亮白实心胶囊；自定义主题色时跟随用户所选强调色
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
    if (equalDistribution || barWidth <= 0) return;
    const layout = layoutsRef.current[activeIndex];
    if (!layout) return;
    scrollRef.current?.scrollTo({
      x: Math.max(0, layout.x + layout.width / 2 - barWidth / 2),
      animated: true,
    });
  }, [activeIndex, barWidth, equalDistribution]);

  const chips = tabNames.map((name, index) => (
    <CategoryChipItem
      key={name}
      name={name}
      rawLabel={tabLabels?.[name] ?? name}
      index={index}
      focused={index === activeIndex}
      equalDistribution={equalDistribution}
      indexDecimal={indexDecimal}
      activeFillBg={activeFillBg}
      activeTextColor={activeTextColor}
      inactiveFillBg={inactiveFillBg}
      inactiveBorderColor={inactiveBorderColor}
      inactiveTextColor={colors.textSecondary}
      badgeBrandColor={colors.brand}
      isDark={colors.isDark}
      onPress={onTabPress}
      onLayout={equalDistribution ? undefined : handleItemLayout}
    />
  ));

  return (
    <View
      accessibilityRole="tablist"
      onLayout={(e) => setBarWidth(e.nativeEvent.layout.width)}
      style={[
        styles.barRoot,
        roundedTop ? styles.roundedTop : null,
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
          contentContainerStyle={styles.scrollRow}
        >
          {chips}
        </ScrollView>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  barRoot: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    paddingVertical: 8,
  },
  roundedTop: {
    borderTopLeftRadius: 16,
    borderTopRightRadius: 16,
    borderCurve: 'continuous',
    overflow: 'hidden',
    paddingTop: 10,
  },
  equalRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    gap: 8,
  },
  scrollRow: {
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
