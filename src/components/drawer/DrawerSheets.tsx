import Ionicons from '@react-native-vector-icons/ionicons';
import * as Haptics from 'expo-haptics';
import React from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { AvatarImage } from '@/components/AvatarImage';
import type { ThemeMode, ViewMode } from '@/theme/ThemeProvider';
import { ACCENT_COLOR_PRESETS, type AccentColorValue, type AppColors } from '@/theme/tokens';

import { APPEARANCE_OPTIONS, styles, VIEW_MODE_CARDS } from './styles';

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

export function DrawerAccountSheet({
  visible,
  colors,
  bottomInset,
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
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.sheetBackdrop}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} />
        <View
          style={[
            styles.bottomSheet,
            {
              backgroundColor: colors.card,
              paddingBottom: Math.max(bottomInset, 20) + 8,
            },
          ]}
        >
          <View style={[styles.sheetGrabber, { backgroundColor: colors.divider }]} />
          <Text style={[styles.sheetTitle, { color: colors.textPrimary }]}>账号</Text>

          {isAuthenticated ? (
            <Pressable
              onPress={onOpenProfile}
              style={({ pressed }) => [styles.sheetAccountRow, pressed && { opacity: 0.75 }]}
            >
              <AvatarImage
                uri={displayAvatar}
                style={[styles.avatar, { backgroundColor: colors.surface2 }]}
                iconSize={20}
              />
              <View style={styles.sheetAccountMeta}>
                <Text
                  style={[styles.sheetAccountName, { color: colors.textPrimary }]}
                  numberOfLines={1}
                >
                  {displayUsername}
                </Text>
                <Text
                  style={[styles.sheetAccountSub, { color: colors.textSecondary }]}
                  numberOfLines={1}
                >
                  Lv.{displayRank ?? 0} · 鸡腿 {displayCoin ?? 0}
                </Text>
              </View>
              <Ionicons name="checkmark-circle" size={22} color={colors.success} />
            </Pressable>
          ) : null}

          <View style={styles.sheetButtonGroup}>
            {isAuthenticated ? (
              <Pressable
                onPress={() => {
                  void Haptics.selectionAsync();
                  (onSwitchAccount ?? onOpenSignin)();
                }}
                style={({ pressed }) => [
                  styles.sheetOutlineCapsule,
                  {
                    borderColor: colors.divider,
                    opacity: pressed ? 0.72 : 1,
                  },
                ]}
              >
                <Text style={[styles.sheetOutlineCapsuleText, { color: colors.textPrimary }]}>
                  切换其他账号
                </Text>
              </Pressable>
            ) : null}

            <Pressable
              onPress={() => {
                void Haptics.selectionAsync();
                onOpenSignin();
              }}
              style={({ pressed }) => [
                styles.sheetOutlineCapsule,
                {
                  borderColor: colors.divider,
                  opacity: pressed ? 0.72 : 1,
                },
              ]}
            >
              <Text style={[styles.sheetOutlineCapsuleText, { color: colors.textPrimary }]}>
                {isAuthenticated ? '刷新当前登录验证' : '登录 NodeSeek 账号'}
              </Text>
            </Pressable>

            {isAuthenticated ? (
              <Pressable
                onPress={onLogout}
                style={({ pressed }) => [
                  styles.sheetDestructiveBtn,
                  { opacity: pressed ? 0.65 : 1 },
                ]}
              >
                <Text style={[styles.sheetDestructiveText, { color: colors.accentWarm }]}>
                  退出当前账号
                </Text>
              </Pressable>
            ) : null}
          </View>
        </View>
      </View>
    </Modal>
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

export function DrawerAppearanceSheet({
  visible,
  colors,
  bottomInset,
  viewMode,
  themeMode,
  accentColor,
  onClose,
  onSelectViewMode,
  onSelectThemeMode,
  onSelectAccentColor,
}: DrawerAppearanceSheetProps) {
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.sheetBackdrop}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} />
        <View
          style={[
            styles.bottomSheet,
            {
              backgroundColor: colors.card,
              paddingBottom: Math.max(bottomInset, 20) + 10,
            },
          ]}
        >
          <View style={[styles.sheetGrabber, { backgroundColor: colors.divider }]} />
          <Text style={[styles.sheetTitle, { color: colors.textPrimary }]}>主题风格与外观</Text>

          {/* Dual Layout Persona Quick Cards */}
          <View style={styles.personaCardsRow}>
            {VIEW_MODE_CARDS.map((card) => {
              const selected = viewMode === card.key;
              return (
                <Pressable
                  key={card.key}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    onSelectViewMode(card.key);
                  }}
                  style={[
                    styles.personaCard,
                    {
                      backgroundColor: colors.surface2,
                      borderColor: selected ? colors.brand : colors.divider,
                      borderWidth: selected ? 1.6 : StyleSheet.hairlineWidth * 2,
                    },
                  ]}
                >
                  <View style={styles.personaCardHeader}>
                    <Text style={[styles.personaCardTitle, { color: colors.textPrimary }]}>
                      {card.title}
                    </Text>
                    <Ionicons
                      name={selected ? 'checkmark-circle' : 'ellipse-outline'}
                      size={17}
                      color={selected ? colors.brand : colors.textSecondary}
                    />
                  </View>
                  <Text
                    style={[styles.personaCardSub, { color: colors.textSecondary }]}
                    numberOfLines={1}
                  >
                    {card.subtitle}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          {/* Appearance Radio List */}
          <View style={styles.appearanceList}>
            {APPEARANCE_OPTIONS.map((opt) => {
              const active = themeMode === opt.key;
              return (
                <Pressable
                  key={opt.key}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    onSelectThemeMode(opt.key);
                  }}
                  style={({ pressed }) => [styles.appearanceRow, pressed && { opacity: 0.7 }]}
                >
                  <Text style={[styles.appearanceRowLabel, { color: colors.textPrimary }]}>
                    {opt.label}
                  </Text>
                  <Ionicons
                    name={active ? 'checkmark-circle' : 'ellipse-outline'}
                    size={21}
                    color={active ? colors.brand : colors.textSecondary}
                  />
                </Pressable>
              );
            })}
          </View>

          {/* Brand Accent Color Swatches */}
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.swatchesRow}
          >
            {ACCENT_COLOR_PRESETS.map((preset) => {
              const swatchHex = colors.isDark ? preset.dark : preset.light;
              const selected = accentColor === preset.key;
              return (
                <Pressable
                  key={preset.key}
                  hitSlop={6}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    onSelectAccentColor(preset.key);
                  }}
                  accessibilityRole="button"
                  accessibilityLabel={preset.label}
                  style={[styles.swatchCircle, { backgroundColor: swatchHex }]}
                >
                  {selected ? <Ionicons name="checkmark" size={14} color="#FFFFFF" /> : null}
                </Pressable>
              );
            })}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}
