import Ionicons from '@react-native-vector-icons/ionicons';
import * as Haptics from 'expo-haptics';
import React from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';

import { AvatarImage } from '@/components/AvatarImage';
import type { AppColors } from '@/theme/tokens';
import { getLevelBadgeVisual } from '@/utils/levelBadgeTheme';

import { styles } from './styles';

export interface DrawerAccountHeaderProps {
  colors: AppColors;
  isAuthenticated: boolean;
  webSessionExpired?: boolean;
  displayUsername: string;
  displayAvatar?: string;
  displayUid?: number;
  displayBio?: string;
  displayRank?: number;
  displayCoin?: number;
  displayStardust?: number;
  isCheckedIn: boolean;
  isCheckinBusy: boolean;
  onOpenProfileOrSignin: () => void;
  onOpenAccountSheet: () => void;
  onCheckin: () => void;
  onGuestSignin: () => void;
}

export function DrawerAccountHeader({
  colors,
  isAuthenticated,
  webSessionExpired = false,
  displayUsername,
  displayAvatar,
  displayUid,
  displayBio,
  displayRank,
  displayCoin,
  displayStardust,
  isCheckedIn,
  isCheckinBusy,
  onOpenProfileOrSignin,
  onOpenAccountSheet,
  onCheckin,
  onGuestSignin,
}: DrawerAccountHeaderProps) {
  if (!isAuthenticated) {
    return (
      <View style={styles.guestCardWrap}>
        <View
          style={[
            styles.guestCard,
            {
              backgroundColor: colors.isDark ? 'rgba(255,255,255,0.06)' : colors.surface2,
              borderColor: colors.divider,
            },
          ]}
        >
          <View style={styles.guestCardTopRow}>
            <View style={[styles.guestIconBadge, { backgroundColor: `${colors.brand}1A` }]}>
              <Ionicons name="person-add-outline" size={21} color={colors.brand} />
            </View>
            <Pressable
              hitSlop={10}
              onPress={() => {
                void Haptics.selectionAsync();
                onOpenAccountSheet();
              }}
              accessibilityRole="button"
              accessibilityLabel="账号管理"
              style={({ pressed }) => [pressed && { opacity: 0.65 }]}
            >
              <Ionicons
                name="ellipsis-horizontal-circle-outline"
                size={23}
                color={colors.textSecondary}
              />
            </Pressable>
          </View>

          <View style={{ gap: 4 }}>
            <Text
              style={[styles.guestCardTitle, { color: colors.textPrimary }]}
              allowFontScaling={false}
            >
              欢迎来到 NodeDock
            </Text>
            <Text style={[styles.guestCardDesc, { color: colors.textSecondary }]}>
              当前处于未登录浏览模式，登录 NodeSeek 账号即可解锁完整社区功能：
            </Text>
          </View>

          <View style={styles.guestPerksRow}>
            {[
              { icon: 'sparkles-outline' as const, label: '每日签到领鸡腿' },
              { icon: 'chatbubble-ellipses-outline' as const, label: '发帖与回复' },
              { icon: 'lock-open-outline' as const, label: '查看等级权限帖' },
              { icon: 'notifications-outline' as const, label: '消息提醒' },
            ].map((perk) => (
              <View
                key={perk.label}
                style={[
                  styles.guestPerkChip,
                  {
                    backgroundColor: colors.isDark ? 'rgba(255,255,255,0.07)' : 'rgba(0,0,0,0.045)',
                  },
                ]}
              >
                <Ionicons name={perk.icon} size={12} color={colors.brand} />
                <Text
                  style={[styles.guestPerkText, { color: colors.textPrimary }]}
                  allowFontScaling={false}
                >
                  {perk.label}
                </Text>
              </View>
            ))}
          </View>

          <Pressable
            onPress={() => {
              void Haptics.selectionAsync();
              onGuestSignin();
            }}
            accessibilityRole="button"
            accessibilityLabel="去登录 NodeSeek 账号"
            style={({ pressed }) => [
              styles.guestPrimaryBtn,
              {
                backgroundColor: pressed ? colors.brandPressed : colors.brand,
              },
            ]}
          >
            <Ionicons name="log-in-outline" size={18} color="#FFFFFF" />
            <Text style={styles.guestPrimaryBtnText} allowFontScaling={false}>
              去登录
            </Text>
          </Pressable>
        </View>
      </View>
    );
  }

  return (
    <View style={styles.accountHeader}>
      <View style={styles.headerTopRow}>
        <Pressable
          hitSlop={8}
          onPress={onOpenProfileOrSignin}
          style={({ pressed }) => [pressed && { opacity: 0.72 }]}
        >
          {isAuthenticated ? (
            <AvatarImage
              uri={displayAvatar}
              style={[styles.avatar, { backgroundColor: colors.surface2 }]}
              iconSize={20}
              transition={150}
            />
          ) : (
            <View
              style={[
                styles.avatar,
                styles.guestAvatar,
                { backgroundColor: colors.surface2, borderColor: colors.divider },
              ]}
            >
              <Ionicons name="person-outline" size={20} color={colors.textSecondary} />
            </View>
          )}
        </Pressable>

        <Pressable
          hitSlop={10}
          onPress={() => {
            void Haptics.selectionAsync();
            onOpenAccountSheet();
          }}
          accessibilityRole="button"
          accessibilityLabel="账号管理"
          style={({ pressed }) => [pressed && { opacity: 0.65 }]}
        >
          <Ionicons
            name="ellipsis-horizontal-circle-outline"
            size={24}
            color={colors.textPrimary}
          />
        </Pressable>
      </View>

      {/* Screen Name + Lv.X + Check-in Pill + Bio */}
      <View style={styles.identityBlock}>
        <View style={styles.screenNameRow}>
          <Pressable
            hitSlop={4}
            onPress={onOpenProfileOrSignin}
            style={({ pressed }) => [styles.nameAndLevelTap, pressed && { opacity: 0.72 }]}
          >
            <Text
              style={[styles.screenName, { color: colors.textPrimary }]}
              numberOfLines={1}
              allowFontScaling={false}
            >
              {displayUsername}
            </Text>
            {isAuthenticated && displayRank !== undefined
              ? (() => {
                  const lvVisual = getLevelBadgeVisual(displayRank, colors.isDark);
                  return (
                    <View
                      style={[
                        styles.levelBadge,
                        {
                          backgroundColor: lvVisual.backgroundColor,
                          borderColor: lvVisual.borderColor,
                          borderWidth: StyleSheet.hairlineWidth,
                          experimental_backgroundImage: lvVisual.backgroundImage,
                        },
                      ]}
                    >
                      <Text
                        style={[styles.levelBadgeText, { color: lvVisual.textColor }]}
                        allowFontScaling={false}
                      >
                        Lv.{displayRank}
                      </Text>
                    </View>
                  );
                })()
              : null}
          </Pressable>

          {isAuthenticated ? (
            <Pressable
              hitSlop={8}
              disabled={isCheckinBusy}
              onPress={onCheckin}
              accessibilityRole="button"
              accessibilityLabel={isCheckedIn ? '今日已签到' : '每日签到'}
              style={({ pressed }) => [
                styles.inlineCheckinBadge,
                isCheckedIn
                  ? {
                      backgroundColor: `${colors.success}18`,
                      borderColor: `${colors.success}40`,
                      borderWidth: StyleSheet.hairlineWidth,
                    }
                  : {
                      backgroundColor: colors.textPrimary,
                    },
                pressed && { opacity: 0.74 },
              ]}
            >
              {isCheckinBusy ? (
                <ActivityIndicator
                  size="small"
                  color={isCheckedIn ? colors.success : colors.card}
                  style={styles.checkinSpinner}
                />
              ) : (
                <Ionicons
                  name={isCheckedIn ? 'checkmark-circle' : 'sparkles'}
                  size={12}
                  color={isCheckedIn ? colors.success : colors.card}
                />
              )}
              <Text
                style={[
                  styles.inlineCheckinText,
                  { color: isCheckedIn ? colors.success : colors.card },
                ]}
                allowFontScaling={false}
              >
                {isCheckinBusy ? '签到中' : isCheckedIn ? '已签到' : '签到'}
              </Text>
            </Pressable>
          ) : null}
        </View>

        <Pressable
          hitSlop={4}
          onPress={onOpenProfileOrSignin}
          style={({ pressed }) => [pressed && { opacity: 0.75 }]}
        >
          {isAuthenticated ? (
            <Text style={[styles.bioText, { color: colors.textSecondary }]} numberOfLines={2}>
              {displayBio ||
                (displayUid ? `NodeSeek 第 ${displayUid} 号会员` : '查看个人主页与发帖记录')}
            </Text>
          ) : (
            <Text style={[styles.bioText, { color: colors.textSecondary }]}>
              点按右上角或下方按钮登录 NodeSeek 账号
            </Text>
          )}
        </Pressable>
      </View>

      {/* Qingbo / X Stats Row (`鸡腿 / 等级 / 星辰` or Guest Login Pill) */}
      {isAuthenticated ? (
        <View style={styles.statsRow}>
          <Pressable
            hitSlop={6}
            onPress={onCheckin}
            style={({ pressed }) => [styles.statItem, pressed && { opacity: 0.68 }]}
          >
            <Text
              style={[styles.statNumber, { color: colors.textPrimary }]}
              allowFontScaling={false}
            >
              {displayCoin ?? 0}
            </Text>
            <Text
              style={[styles.statLabel, { color: colors.textSecondary }]}
              allowFontScaling={false}
            >
              鸡腿
            </Text>
          </Pressable>

          <Pressable
            hitSlop={6}
            onPress={onOpenProfileOrSignin}
            style={({ pressed }) => [styles.statItem, pressed && { opacity: 0.68 }]}
          >
            <Text
              style={[styles.statNumber, { color: colors.textPrimary }]}
              allowFontScaling={false}
            >
              Lv.{displayRank ?? 0}
            </Text>
            <Text
              style={[styles.statLabel, { color: colors.textSecondary }]}
              allowFontScaling={false}
            >
              等级
            </Text>
          </Pressable>

          {(displayStardust ?? 0) > 0 ? (
            <View style={styles.statItem}>
              <Text
                style={[styles.statNumber, { color: colors.textPrimary }]}
                allowFontScaling={false}
              >
                {displayStardust}
              </Text>
              <Text
                style={[styles.statLabel, { color: colors.textSecondary }]}
                allowFontScaling={false}
              >
                星辰
              </Text>
            </View>
          ) : null}
        </View>
      ) : (
        <Pressable
          onPress={() => {
            void Haptics.selectionAsync();
            onGuestSignin();
          }}
          style={({ pressed }) => [
            styles.guestLoginCapsule,
            {
              backgroundColor: colors.textPrimary,
              opacity: pressed ? 0.8 : 1,
            },
          ]}
        >
          <Text style={[styles.guestLoginText, { color: colors.card }]} allowFontScaling={false}>
            登录 NodeSeek 账号
          </Text>
        </Pressable>
      )}

      {isAuthenticated && webSessionExpired ? (
        <Pressable
          onPress={() => {
            void Haptics.selectionAsync();
            onGuestSignin();
          }}
          accessibilityRole="button"
          accessibilityLabel="网页登录已过期，点击重新登录"
          style={({ pressed }) => [
            styles.reloginBanner,
            {
              backgroundColor: `${colors.alert}14`,
              borderColor: `${colors.alert}3D`,
              opacity: pressed ? 0.78 : 1,
            },
          ]}
        >
          <Ionicons name="alert-circle-outline" size={16} color={colors.alert} />
          <Text
            style={[styles.reloginBannerText, { color: colors.textPrimary }]}
            numberOfLines={1}
            allowFontScaling={false}
          >
            登录态已过期 · 点击重新登录
          </Text>
          <Ionicons name="chevron-forward" size={14} color={colors.alert} />
        </Pressable>
      ) : null}
    </View>
  );
}
