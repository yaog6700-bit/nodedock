import {
  BottomSheet,
  Button,
  ColorPicker,
  Form,
  HStack,
  Host,
  Image,
  NavigationStack,
  Picker,
  RNHostView,
  Section,
  Spacer,
  Text,
  Toolbar,
  ToolbarItem,
  VStack,
} from '@expo/ui/swift-ui';
import {
  font,
  foregroundStyle,
  labelsHidden,
  navigationBarTitleDisplayMode,
  navigationTitle,
  pickerStyle,
  presentationDetents,
  presentationDragIndicator,
  tag,
  tint,
} from '@expo/ui/swift-ui/modifiers';
import * as Haptics from 'expo-haptics';
import React, { useEffect, useState } from 'react';
import { StyleSheet } from 'react-native';

import { AvatarImage } from '@/components/AvatarImage';
import {
  SettingsIcon,
  SettingsIconTitle,
  SettingsLinkRow,
} from '@/components/settings/SettingsRows';
import type { ThemeMode, ViewMode } from '@/theme/ThemeProvider';
import {
  ACCENT_COLOR_PRESETS,
  normalizeHexColor,
  type AccentColorValue,
  type AppColors,
} from '@/theme/tokens';

export interface DrawerAccountSheetProps {
  visible: boolean;
  colors: AppColors;
  bottomInset: number;
  isAuthenticated: boolean;
  displayAvatar?: string;
  displayUsername: string;
  displayRank?: number;
  displayCoin?: number;
  onClose: () => void;
  onOpenProfile: () => void;
  onOpenSignin: () => void;
  onSwitchAccount?: () => void;
  onLogout: () => void;
}

function useDelayedSheetMount(visible: boolean, unmountDelayMs = 380): boolean {
  const [mounted, setMounted] = useState(visible);

  useEffect(() => {
    if (visible) {
      setMounted(true);
      return;
    }
    if (!mounted) return;
    const timer = setTimeout(() => {
      setMounted(false);
    }, unmountDelayMs);
    return () => clearTimeout(timer);
  }, [mounted, unmountDelayMs, visible]);

  return visible || mounted;
}

export function DrawerAccountSheet({
  visible,
  colors,
  isAuthenticated,
  displayAvatar,
  displayUsername,
  displayRank,
  displayCoin,
  onClose,
  onOpenProfile,
  onOpenSignin,
  onSwitchAccount,
  onLogout,
}: DrawerAccountSheetProps) {
  const shouldMount = useDelayedSheetMount(visible);
  if (!shouldMount) {
    return null;
  }

  return (
    <Host style={styles.sheetHost} colorScheme={colors.isDark ? 'dark' : 'light'}>
      <BottomSheet
        isPresented={visible}
        onIsPresentedChange={(open) => {
          if (!open) onClose();
        }}
      >
        <NavigationStack
          modifiers={[
            presentationDetents([{ height: isAuthenticated ? 390 : 230 }]),
            presentationDragIndicator('visible'),
            tint(colors.brand),
          ]}
        >
          <Toolbar>
            <Form
              modifiers={[navigationTitle('账号管理'), navigationBarTitleDisplayMode('inline')]}
            >
              {isAuthenticated ? (
                <Section>
                  <Button
                    onPress={() => {
                      void Haptics.selectionAsync();
                      onOpenProfile();
                    }}
                  >
                    <HStack spacing={12}>
                      <RNHostView matchContents>
                        <AvatarImage
                          uri={displayAvatar}
                          style={[styles.avatar, { backgroundColor: colors.surface2 }]}
                          iconSize={20}
                        />
                      </RNHostView>
                      <VStack alignment="leading" spacing={3}>
                        <Text
                          modifiers={[
                            font({ textStyle: 'headline' }),
                            foregroundStyle({ type: 'hierarchical', style: 'primary' }),
                          ]}
                        >
                          {displayUsername}
                        </Text>
                        <Text
                          modifiers={[
                            font({ textStyle: 'subheadline' }),
                            foregroundStyle({ type: 'hierarchical', style: 'secondary' }),
                          ]}
                        >
                          {`Lv.${displayRank ?? 0} · 鸡腿 ${displayCoin ?? 0}`}
                        </Text>
                      </VStack>
                      <Spacer />
                      <Image systemName="checkmark.circle.fill" size={20} color={colors.success} />
                    </HStack>
                  </Button>
                </Section>
              ) : null}

              <Section>
                {isAuthenticated ? (
                  <>
                    <SettingsLinkRow
                      title="切换其他账号"
                      systemName="person.2.badge.gearshape.fill"
                      color="blue"
                      onPress={onSwitchAccount ?? onOpenSignin}
                    />
                    <SettingsLinkRow
                      title="刷新当前登录验证"
                      systemName="checkmark.shield.fill"
                      color="teal"
                      onPress={onOpenSignin}
                    />
                  </>
                ) : (
                  <SettingsLinkRow
                    title="登录 NodeSeek 账号"
                    systemName="person.badge.key.fill"
                    color="blue"
                    onPress={onOpenSignin}
                  />
                )}
                {isAuthenticated ? (
                  <Button
                    role="destructive"
                    onPress={() => {
                      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
                      onLogout();
                    }}
                  >
                    <HStack spacing={12}>
                      <SettingsIcon systemName="rectangle.portrait.and.arrow.right" color="red" />
                      <Text modifiers={[foregroundStyle('#FF3B30')]}>退出当前账号</Text>
                      <Spacer />
                    </HStack>
                  </Button>
                ) : null}
              </Section>
            </Form>

            <Toolbar.Content>
              <ToolbarItem placement="topBarTrailing">
                <Button role="close" onPress={onClose} />
              </ToolbarItem>
            </Toolbar.Content>
          </Toolbar>
        </NavigationStack>
      </BottomSheet>
    </Host>
  );
}

export interface DrawerAppearanceSheetProps {
  visible: boolean;
  colors: AppColors;
  bottomInset: number;
  viewMode: ViewMode;
  themeMode: ThemeMode;
  accentColor: AccentColorValue;
  onClose: () => void;
  onSelectViewMode: (mode: ViewMode) => void;
  onSelectThemeMode: (mode: ThemeMode) => void;
  onSelectAccentColor: (value: AccentColorValue) => void;
}

const VIEW_OPTIONS: { key: ViewMode; label: string }[] = [
  { key: 'card', label: '卡片视图' },
  { key: 'classic', label: '紧凑列表' },
];

const THEME_OPTIONS: { key: ThemeMode; label: string }[] = [
  { key: 'system', label: '跟随系统' },
  { key: 'light', label: '浅色' },
  { key: 'dark', label: '深色' },
];

export function DrawerAppearanceSheet({
  visible,
  colors,
  viewMode,
  themeMode,
  accentColor,
  onClose,
  onSelectViewMode,
  onSelectThemeMode,
  onSelectAccentColor,
}: DrawerAppearanceSheetProps) {
  const shouldMount = useDelayedSheetMount(visible);
  if (!shouldMount) {
    return null;
  }

  return (
    <Host style={styles.sheetHost} colorScheme={colors.isDark ? 'dark' : 'light'}>
      <BottomSheet
        isPresented={visible}
        onIsPresentedChange={(open) => {
          if (!open) onClose();
        }}
      >
        <NavigationStack
          modifiers={[
            presentationDetents([{ height: 480 }, 'large']),
            presentationDragIndicator('visible'),
            tint(colors.brand),
          ]}
        >
          <Toolbar>
            <Form
              modifiers={[
                navigationTitle('主题风格与外观'),
                navigationBarTitleDisplayMode('inline'),
              ]}
            >
              <Section title="列表与深浅模式">
                <VStack alignment="leading" spacing={10}>
                  <SettingsIconTitle
                    title="帖子排版"
                    systemName="rectangle.grid.1x2.fill"
                    color="cyan"
                  />
                  <Picker<ViewMode>
                    selection={viewMode}
                    onSelectionChange={(next) => {
                      if (next && next !== viewMode) {
                        void Haptics.selectionAsync();
                        onSelectViewMode(next);
                      }
                    }}
                    modifiers={[pickerStyle('segmented'), labelsHidden()]}
                  >
                    {VIEW_OPTIONS.map((opt) => (
                      <Text key={opt.key} modifiers={[tag(opt.key)]}>
                        {opt.label}
                      </Text>
                    ))}
                  </Picker>
                </VStack>

                <VStack alignment="leading" spacing={10}>
                  <SettingsIconTitle
                    title="深浅外观"
                    systemName="circle.lefthalf.filled"
                    color="indigo"
                  />
                  <Picker<ThemeMode>
                    selection={themeMode}
                    onSelectionChange={(next) => {
                      if (next && next !== themeMode) {
                        void Haptics.selectionAsync();
                        onSelectThemeMode(next);
                      }
                    }}
                    modifiers={[pickerStyle('segmented'), labelsHidden()]}
                  >
                    {THEME_OPTIONS.map((opt) => (
                      <Text key={opt.key} modifiers={[tag(opt.key)]}>
                        {opt.label}
                      </Text>
                    ))}
                  </Picker>
                </VStack>
              </Section>

              <Section title="主题强调色">
                {ACCENT_COLOR_PRESETS.map((preset) => {
                  const swatchHex = colors.isDark ? preset.dark : preset.light;
                  const selected = accentColor === preset.key;
                  return (
                    <Button
                      key={preset.key}
                      onPress={() => {
                        void Haptics.selectionAsync();
                        onSelectAccentColor(preset.key);
                      }}
                    >
                      <HStack spacing={12}>
                        <Image systemName="circle.fill" size={18} color={swatchHex} />
                        <Text
                          modifiers={[foregroundStyle({ type: 'hierarchical', style: 'primary' })]}
                        >
                          {preset.label}
                        </Text>
                        <Spacer />
                        {selected ? (
                          <Image systemName="checkmark" size={14} color={colors.brand} />
                        ) : null}
                      </HStack>
                    </Button>
                  );
                })}

                <HStack spacing={12}>
                  <SettingsIcon systemName="eyedropper.halffull" color="pink" />
                  <ColorPicker
                    label="自定义强调色"
                    selection={colors.brand}
                    supportsOpacity={false}
                    onSelectionChange={(hex) => {
                      const normalized = normalizeHexColor(hex);
                      if (normalized && normalized !== colors.brand.toUpperCase()) {
                        onSelectAccentColor(normalized);
                      }
                    }}
                  />
                </HStack>
              </Section>
            </Form>

            <Toolbar.Content>
              <ToolbarItem placement="topBarTrailing">
                <Button role="close" onPress={onClose} />
              </ToolbarItem>
            </Toolbar.Content>
          </Toolbar>
        </NavigationStack>
      </BottomSheet>
    </Host>
  );
}

const styles = StyleSheet.create({
  sheetHost: {
    position: 'absolute',
    width: 0,
    height: 0,
  },
  avatar: {
    width: 44,
    height: 44,
    borderRadius: 22,
  },
});
