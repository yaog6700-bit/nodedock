import Ionicons, { type IoniconsIconName } from '@react-native-vector-icons/ionicons';
import * as Haptics from 'expo-haptics';
import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import type { NotificationItem, NotificationKind } from '@/api';
import { getSelectedRowStyle } from '@/components/selectedRowStyle';
import { useAppTheme } from '@/theme/ThemeProvider';
import { radius, spacing, typography } from '@/theme/tokens';
import { formatRelativeTime } from '@/utils/format';

interface NotificationRowProps {
  item: NotificationItem;
  onPress: (item: NotificationItem) => void;
  onMarkRead?: (item: NotificationItem) => void;
  /** 双栏里右侧正打开的就是这条通知对应的帖子。 */
  selected?: boolean;
}

const KIND_META: Record<
  NotificationKind,
  {
    icon: IoniconsIconName;
    label: string;
    colorKey: 'link' | 'accentWarm' | 'warning' | 'brand' | 'iconInactive';
  }
> = {
  reply: { icon: 'chatbubble-ellipses-outline', label: '回复', colorKey: 'link' },
  mention: { icon: 'at-outline', label: '@我', colorKey: 'brand' },
  collect: { icon: 'bookmark-outline', label: '收藏', colorKey: 'warning' },
  thank: { icon: 'heart-outline', label: '感谢', colorKey: 'accentWarm' },
  other: { icon: 'notifications-outline', label: '提醒', colorKey: 'iconInactive' },
};

function resolveRowMeta(item: NotificationItem) {
  if (item.tab === 'message') {
    return {
      icon: 'mail-outline' as IoniconsIconName,
      label: '私信',
      colorKey: 'accentWarm' as const,
    };
  }
  return KIND_META[item.kind];
}

export function NotificationRow({
  item,
  onPress,
  onMarkRead,
  selected = false,
}: NotificationRowProps) {
  const { colors, viewMode } = useAppTheme();
  const isCard = viewMode === 'card';
  const meta = resolveRowMeta(item);
  const badgeColor = colors[meta.colorKey];
  const isUnread = Boolean(item.isUnread);

  return (
    <Pressable
      onPress={() => onPress(item)}
      style={({ pressed }) => [
        styles.base,
        isCard ? styles.cardContainer : styles.classicContainer,
        {
          backgroundColor: pressed ? colors.surface2 : selected ? `${colors.brand}12` : colors.card,
          borderBottomColor: colors.divider,
        },
        isCard &&
          isUnread && {
            borderWidth: StyleSheet.hairlineWidth,
            borderColor: `${colors.brand}45`,
          },
        selected && getSelectedRowStyle(isCard, colors.brand),
      ]}
    >
      <View style={styles.topRow}>
        {isUnread ? <View style={styles.unreadDot} /> : null}

        <View style={[styles.kindBadge, { backgroundColor: `${badgeColor}18` }]}>
          <Ionicons name={meta.icon} size={13} color={badgeColor} />
          <Text style={[typography.nodePill, { color: badgeColor }]} maxFontSizeMultiplier={1.35}>
            {meta.label}
          </Text>
        </View>

        <Text
          style={[typography.username, { color: colors.textPrimary, flexShrink: 1 }]}
          numberOfLines={1}
          maxFontSizeMultiplier={1.35}
        >
          {item.actorUsername}
        </Text>

        <Text style={[styles.dot, { color: colors.textSecondary }]} maxFontSizeMultiplier={1.35}>
          •
        </Text>

        <Text
          style={[typography.metadata, { color: colors.textSecondary }]}
          maxFontSizeMultiplier={1.35}
        >
          {item.created ? formatRelativeTime(item.created) : (item.timeText ?? '')}
        </Text>

        <View style={styles.spacer} />

        {isUnread && onMarkRead ? (
          <Pressable
            hitSlop={10}
            accessibilityRole="button"
            accessibilityLabel="标为已读"
            onPress={() => {
              void Haptics.selectionAsync();
              onMarkRead(item);
            }}
            style={({ pressed }) => [
              styles.markReadBtn,
              {
                backgroundColor: `${colors.brand}16`,
                opacity: pressed ? 0.65 : 1,
              },
            ]}
          >
            <Ionicons name="checkmark" size={12} color={colors.brand} />
            <Text style={[styles.markReadText, { color: colors.brand }]} allowFontScaling={false}>
              已读
            </Text>
          </Pressable>
        ) : null}
      </View>

      <Text
        style={[
          typography.body,
          {
            color: isUnread ? colors.textPrimary : colors.textSecondary,
            fontWeight: isUnread ? '600' : '400',
          },
        ]}
        numberOfLines={3}
      >
        {item.summary}
      </Text>

      {item.payload ? (
        <View
          style={[
            styles.payloadBox,
            {
              backgroundColor: colors.surface2,
            },
          ]}
        >
          <View style={[styles.payloadAccentBar, { backgroundColor: badgeColor }]} />
          <Text
            style={[typography.body, styles.payloadText, { color: colors.textSecondary }]}
            numberOfLines={4}
          >
            {item.payload}
          </Text>
        </View>
      ) : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  base: {
    gap: spacing.sm,
  },
  cardContainer: {
    marginHorizontal: spacing.lg,
    marginVertical: spacing.xs,
    padding: spacing.md,
    borderRadius: radius.card,
  },
  classicContainer: {
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    borderRadius: radius.none,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  unreadDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: '#FF3B30',
  },
  kindBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: radius.soft,
  },
  dot: {
    fontSize: 12,
  },
  spacer: {
    flex: 1,
  },
  markReadBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: radius.pill,
  },
  markReadText: {
    fontSize: 11,
    fontWeight: '600',
  },
  payloadBox: {
    flexDirection: 'row',
    alignItems: 'stretch',
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderRadius: radius.md,
    borderCurve: 'continuous',
  },
  payloadAccentBar: {
    width: 3,
    borderRadius: 1.5,
  },
  payloadText: {
    flex: 1,
  },
});
