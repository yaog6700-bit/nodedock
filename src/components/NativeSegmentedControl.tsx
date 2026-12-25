import { Host, Picker, Text as SwiftUIText } from '@expo/ui/swift-ui';
import { pickerStyle, tag } from '@expo/ui/swift-ui/modifiers';
import * as Haptics from 'expo-haptics';
import React from 'react';
import {
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';

import { useAppTheme } from '@/theme/ThemeProvider';
import { radius } from '@/theme/tokens';

export interface SegmentOption<T extends string> {
  key: T;
  label: string;
}

interface NativeSegmentedControlProps<T extends string> {
  options: readonly SegmentOption<T>[];
  value: T;
  onChange: (next: T) => void;
  style?: StyleProp<ViewStyle>;
  accessibilityLabel?: string;
}

/**
 * iOS: real SwiftUI `Picker` with `.segmented` style (UISegmentedControl look, haptics, VoiceOver, Dynamic Type).
 * Other platforms: lightweight pill fallback with 44pt touch targets.
 */
export function NativeSegmentedControl<T extends string>({
  options,
  value,
  onChange,
  style,
  accessibilityLabel,
}: NativeSegmentedControlProps<T>) {
  const { colors, typography } = useAppTheme();

  if (Platform.OS === 'ios') {
    return (
      <Host matchContents colorScheme={colors.isDark ? 'dark' : 'light'} style={style}>
        <Picker
          selection={value}
          onSelectionChange={(next) => {
            if (typeof next === 'string' && next !== value) {
              onChange(next as T);
            }
          }}
          modifiers={[pickerStyle('segmented')]}
        >
          {options.map((opt) => (
            <SwiftUIText key={opt.key} modifiers={[tag(opt.key)]}>
              {opt.label}
            </SwiftUIText>
          ))}
        </Picker>
      </Host>
    );
  }

  return (
    <View
      accessibilityRole="tablist"
      accessibilityLabel={accessibilityLabel}
      style={[styles.fallbackRow, { backgroundColor: colors.surface2 }, style]}
    >
      {options.map((opt) => {
        const active = opt.key === value;
        return (
          <Pressable
            key={opt.key}
            accessibilityRole="tab"
            accessibilityState={{ selected: active }}
            hitSlop={{ top: 8, bottom: 8 }}
            onPress={() => {
              if (active) return;
              void Haptics.selectionAsync();
              onChange(opt.key);
            }}
            style={[styles.fallbackItem, active && { backgroundColor: colors.card }]}
          >
            <Text
              maxFontSizeMultiplier={1.35}
              style={[
                typography.nodePill,
                { color: active ? colors.textPrimary : colors.textSecondary },
              ]}
            >
              {opt.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  fallbackRow: {
    flexDirection: 'row',
    padding: 2,
    borderRadius: radius.md,
  },
  fallbackItem: {
    flex: 1,
    minHeight: 30,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.md - 2,
    paddingHorizontal: 10,
  },
});
