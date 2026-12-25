import Ionicons from '@react-native-vector-icons/ionicons';
import * as Haptics from 'expo-haptics';
import { SymbolView } from 'expo-symbols';
import React from 'react';
import { Platform, Pressable, Text, View } from 'react-native';

import type { ViewMode } from '@/theme/ThemeProvider';
import type { AppColors } from '@/theme/tokens';

import { styles } from './styles';

export interface DrawerBottomBarProps {
  colors: AppColors;
  bottomInset: number;
  viewMode: ViewMode;
  onSelectViewMode: (mode: ViewMode) => void;
  onOpenAppearanceSheet: () => void;
}

export function DrawerBottomBar({
  colors,
  bottomInset,
  viewMode,
  onSelectViewMode,
  onOpenAppearanceSheet,
}: DrawerBottomBarProps) {
  return (
    <View style={[styles.bottomBarWrap, { paddingBottom: Math.max(bottomInset, 10) }]}>
      <View style={styles.bottomBar}>
        <Pressable
          hitSlop={8}
          onPress={() => {
            void Haptics.selectionAsync();
            onOpenAppearanceSheet();
          }}
          accessibilityRole="button"
          accessibilityLabel="主题风格与外观"
          style={({ pressed }) => [styles.sunMoonBtn, pressed && { opacity: 0.65 }]}
        >
          {Platform.OS === 'ios' ? (
            <SymbolView
              name={colors.isDark ? 'moon.fill' : 'sun.max'}
              size={19}
              tintColor={colors.textPrimary}
            />
          ) : (
            <Ionicons
              name={colors.isDark ? 'moon' : 'sunny-outline'}
              size={21}
              color={colors.textPrimary}
            />
          )}
        </Pressable>

        {/* 1-Tap `卡片 ⇄ 经典` Segmented Capsule Pill (1:1 with Qingbo's bottom-right persona pill) */}
        <View
          accessibilityRole="radiogroup"
          accessibilityLabel="列表布局切换"
          style={[
            styles.personaCapsule,
            {
              backgroundColor: colors.surface2,
              borderColor: colors.divider,
            },
          ]}
        >
          {(
            [
              { key: 'card', label: '卡片' },
              { key: 'classic', label: '经典' },
            ] as { key: ViewMode; label: string }[]
          ).map((item) => {
            const selected = viewMode === item.key;
            return (
              <Pressable
                key={item.key}
                hitSlop={{ top: 8, bottom: 8, left: 4, right: 4 }}
                accessibilityRole="radio"
                accessibilityLabel={`${item.label}布局`}
                accessibilityState={{ selected }}
                onPress={() => {
                  if (!selected) {
                    void Haptics.selectionAsync();
                    onSelectViewMode(item.key);
                  }
                }}
                style={[styles.personaOption, selected && { backgroundColor: colors.textPrimary }]}
              >
                <Text
                  style={[
                    styles.personaOptionText,
                    {
                      color: selected ? colors.card : colors.textSecondary,
                      fontWeight: selected ? '700' : '500',
                    },
                  ]}
                  allowFontScaling={false}
                >
                  {item.label}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </View>
    </View>
  );
}
