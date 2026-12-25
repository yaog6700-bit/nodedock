import Ionicons from '@react-native-vector-icons/ionicons';
import * as Clipboard from 'expo-clipboard';
import * as Haptics from 'expo-haptics';
import React, { useCallback } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { openBase64Decode } from '@/components/Base64DecodeModal';
import { useAppTheme } from '@/theme/ThemeProvider';
import { radius, spacing } from '@/theme/tokens';
import type { DetectedBase64Item } from '@/utils/base64';
import { toastError, toastSuccess } from '@/utils/toast';

interface Base64DecodeBarProps {
  items: readonly DetectedBase64Item[];
}

export function Base64DecodeBar({ items }: Base64DecodeBarProps) {
  const { colors } = useAppTheme();

  const handleOpenModal = useCallback((encoded: string) => {
    void Haptics.selectionAsync();
    openBase64Decode(encoded);
  }, []);

  const handleCopy = useCallback(
    async (decoded: string) => {
      try {
        await Clipboard.setStringAsync(decoded);
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        toastSuccess('已复制解码结果', {
          iosIcon: 'doc.on.doc.fill',
          iosIconColor: colors.brand,
        });
      } catch {
        toastError('复制失败', '请点击解码条查看并手动复制');
      }
    },
    [colors.brand],
  );

  if (items.length === 0) {
    return null;
  }

  return (
    <View style={styles.list}>
      {items.map((item) => {
        const preview = item.decoded.replace(/\s+/g, ' ').trim();
        return (
          <View
            key={item.normalized}
            style={[
              styles.capsule,
              {
                backgroundColor: colors.surface2,
                borderColor: colors.divider,
              },
            ]}
          >
            <Pressable
              onPress={() => handleOpenModal(item.encoded)}
              accessibilityRole="button"
              accessibilityLabel={`查看 Base64 解码详情：${preview}`}
              style={({ pressed }) => [styles.previewBtn, { opacity: pressed ? 0.68 : 1 }]}
            >
              <View style={[styles.badge, { backgroundColor: `${colors.brand}16` }]}>
                <Ionicons name="lock-open-outline" size={11} color={colors.brand} />
                <Text style={[styles.badgeText, { color: colors.brand }]} allowFontScaling={false}>
                  Base64
                </Text>
              </View>
              <Text
                numberOfLines={1}
                ellipsizeMode="tail"
                style={[styles.previewText, { color: colors.textPrimary }]}
              >
                {preview}
              </Text>
            </Pressable>

            <Pressable
              hitSlop={4}
              onPress={() => void handleCopy(item.decoded)}
              accessibilityRole="button"
              accessibilityLabel={`复制解码结果：${preview}`}
              style={({ pressed }) => [
                styles.copyBtn,
                {
                  backgroundColor: `${colors.brand}14`,
                  opacity: pressed ? 0.65 : 1,
                },
              ]}
            >
              <Ionicons name="copy-outline" size={12} color={colors.brand} />
              <Text style={[styles.copyText, { color: colors.brand }]} allowFontScaling={false}>
                复制
              </Text>
            </Pressable>
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  list: {
    marginTop: spacing.xs,
    gap: 6,
  },
  capsule: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: radius.md,
    borderCurve: 'continuous',
    borderWidth: StyleSheet.hairlineWidth,
    minHeight: 34,
  },
  previewBtn: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingVertical: 6,
    paddingLeft: 8,
    paddingRight: 6,
  },
  badge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    paddingHorizontal: 5,
    paddingVertical: 2,
    borderRadius: 4,
    flexShrink: 0,
  },
  badgeText: {
    fontSize: 10,
    fontWeight: '700',
    lineHeight: 13,
  },
  previewText: {
    flex: 1,
    fontSize: 13,
    lineHeight: 18,
  },
  copyBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    paddingHorizontal: 8,
    paddingVertical: 4,
    marginRight: 4,
    borderRadius: 6,
    flexShrink: 0,
  },
  copyText: {
    fontSize: 12,
    fontWeight: '600',
    lineHeight: 15,
  },
});
