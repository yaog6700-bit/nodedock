import Ionicons from '@react-native-vector-icons/ionicons';
import React, { useEffect, useRef } from 'react';
import { Pressable, StyleSheet, Text } from 'react-native';
import Animated, { FadeInUp, FadeOutUp } from 'react-native-reanimated';

import { FEED_UPDATE_AUTO_DISMISS_MS } from '@/hooks/useFeedUpdateCheck';
import { useAppTheme } from '@/theme/ThemeProvider';
import { spacing } from '@/theme/tokens';
import { formatFeedUpdateLabel, type FeedUpdateCount } from '@/utils/feedUpdates';

/** 列表顶部的「有新内容」胶囊提示，点按后回到顶部并刷新，停留 5s 后自动收起。 */
export function FeedUpdatesBanner({
  count,
  updateKey,
  onPress,
  onDismiss,
  autoDismissDelayMs = FEED_UPDATE_AUTO_DISMISS_MS,
}: {
  count: FeedUpdateCount;
  updateKey?: number | string;
  onPress: () => void;
  onDismiss?: () => void;
  autoDismissDelayMs?: number;
}) {
  const { colors } = useAppTheme();
  const onDismissRef = useRef(onDismiss);
  useEffect(() => {
    onDismissRef.current = onDismiss;
  }, [onDismiss]);

  useEffect(() => {
    if (!onDismiss || autoDismissDelayMs <= 0) return;
    const timer = setTimeout(() => {
      onDismissRef.current?.();
    }, autoDismissDelayMs);
    return () => clearTimeout(timer);
  }, [autoDismissDelayMs, count.total, Boolean(onDismiss), updateKey]);

  return (
    <Animated.View
      entering={FadeInUp.duration(220)}
      exiting={FadeOutUp.duration(160)}
      pointerEvents="box-none"
      style={styles.wrap}
    >
      <Pressable
        onPress={onPress}
        accessibilityRole="button"
        accessibilityLabel={`${formatFeedUpdateLabel(count)}，点按刷新`}
        style={({ pressed }) => [
          styles.pill,
          { backgroundColor: colors.brand, opacity: pressed ? 0.85 : 1 },
        ]}
      >
        <Ionicons name="arrow-up" size={14} color="#fff" />
        <Text style={styles.label}>{formatFeedUpdateLabel(count)}</Text>
      </Pressable>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    position: 'absolute',
    top: spacing.sm,
    left: 0,
    right: 0,
    alignItems: 'center',
    zIndex: 10,
  },
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: spacing.md,
    paddingVertical: 7,
    borderRadius: 999,
    shadowColor: '#000',
    shadowOpacity: 0.15,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 2 },
    elevation: 3,
  },
  label: {
    color: '#fff',
    fontSize: 13,
    fontWeight: '600',
  },
});
