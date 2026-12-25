import * as Haptics from 'expo-haptics';
import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { ClientIconBadge } from '@/components/ClientIconBadge';
import { useAuth } from '@/store/AuthProvider';
import { useRecordedClientBadgeUser } from '@/store/clientBadgeStore';
import { useDevicePrefs } from '@/store/devicePrefs';
import { formatJoinDays, useCachedMemberMeta } from '@/store/memberMetaCache';
import { getUserTagColorPreset, useUserTag } from '@/store/userTagsStore';
import { useAppTheme } from '@/theme/ThemeProvider';
import { getLevelBadgeVisual } from '@/utils/levelBadgeTheme';

export interface UserMetaBadgesProps {
  username?: string | null;
  /** 当前主题或楼层直接检测到了零宽隐形指纹 */
  viaNodeDock?: boolean;
  /** 是否同时展示被动缓存命中的 `Lv.X · XXX天`（默认展示；首页紧凑卡片列表可按需开启或关闭） */
  showTrustMeta?: boolean;
  onPressTag?: () => void;
}

/**
 * 在用户昵称旁静默渲染：
 * 1. NodeDock 客户端专属徽章（检测到零宽隐形指纹或命中已识别同好缓存）；
 * 2. 已缓存命中的用户等级与注册天数（`Lv.X · XXX天` 原创分段微渐变胶囊，零额外网络请求）；
 * 3. 本地自定义用户备注标签（如 `靠谱卖家` / `谨慎交易` 彩色胶囊）。
 */
export function UserMetaBadges({
  username,
  viaNodeDock = false,
  showTrustMeta = true,
  onPressTag,
}: UserMetaBadgesProps) {
  const { colors } = useAppTheme();
  const { webSession } = useAuth();
  const { clientBadgeStamp } = useDevicePrefs();
  const cachedMeta = useCachedMemberMeta(username);
  const userTag = useUserTag(username);
  const recordedClientUser = useRecordedClientBadgeUser(username);

  const isSelfActiveClient = Boolean(
    clientBadgeStamp &&
    username &&
    webSession?.username &&
    username.trim().toLowerCase() === webSession.username.trim().toLowerCase(),
  );
  const showClientBadge = Boolean(viaNodeDock || recordedClientUser || isSelfActiveClient);

  const hasRank =
    showTrustMeta && typeof cachedMeta?.rank === 'number' && Number.isFinite(cachedMeta.rank);
  const joinDays = showTrustMeta ? formatJoinDays(cachedMeta?.created) : null;
  const hasTrustPill = Boolean(hasRank || joinDays);

  if (!showClientBadge && !hasTrustPill && !userTag) {
    return null;
  }

  const levelVisual = hasRank ? getLevelBadgeVisual(cachedMeta?.rank, colors.isDark) : null;
  const tagPreset = userTag ? getUserTagColorPreset(userTag.color) : null;
  const tagAccent = tagPreset ? (colors.isDark ? tagPreset.darkHex : tagPreset.hex) : colors.brand;

  return (
    <>
      {showClientBadge ? <ClientIconBadge size={15.5} /> : null}

      {hasTrustPill ? (
        <View
          style={[
            styles.trustPill,
            levelVisual
              ? {
                  backgroundColor: levelVisual.backgroundColor,
                  borderColor: levelVisual.borderColor,
                  experimental_backgroundImage: levelVisual.backgroundImage,
                }
              : {
                  backgroundColor: colors.isDark ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.045)',
                  borderColor: colors.isDark ? 'rgba(255,255,255,0.12)' : 'rgba(0,0,0,0.08)',
                },
          ]}
        >
          {hasRank && levelVisual ? (
            <Text
              style={[styles.levelText, { color: levelVisual.textColor }]}
              numberOfLines={1}
              maxFontSizeMultiplier={1.2}
            >
              {`Lv.${cachedMeta!.rank}`}
            </Text>
          ) : null}
          {hasRank && joinDays && levelVisual ? (
            <Text
              style={[styles.dotText, { color: levelVisual.subTextColor }]}
              numberOfLines={1}
              maxFontSizeMultiplier={1.2}
            >
              ·
            </Text>
          ) : null}
          {joinDays ? (
            <Text
              style={[
                styles.daysText,
                {
                  color: levelVisual ? levelVisual.subTextColor : colors.textSecondary,
                },
              ]}
              numberOfLines={1}
              maxFontSizeMultiplier={1.2}
            >
              {joinDays}
            </Text>
          ) : null}
        </View>
      ) : null}

      {userTag ? (
        <Pressable
          disabled={!onPressTag}
          hitSlop={4}
          onPress={() => {
            if (onPressTag) {
              void Haptics.selectionAsync();
              onPressTag();
            }
          }}
          style={({ pressed }) => [
            styles.tagPill,
            {
              backgroundColor: `${tagAccent}1E`,
              borderColor: `${tagAccent}4D`,
              opacity: pressed && onPressTag ? 0.68 : 1,
            },
          ]}
        >
          <Text
            style={[styles.tagText, { color: tagAccent }]}
            numberOfLines={1}
            maxFontSizeMultiplier={1.2}
          >
            {userTag.label}
          </Text>
        </Pressable>
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  trustPill: {
    flexDirection: 'row',
    alignItems: 'center',
    flexShrink: 0,
    gap: 3,
    paddingHorizontal: 5.5,
    paddingVertical: 1.5,
    borderRadius: 5.5,
    borderCurve: 'continuous',
    borderWidth: StyleSheet.hairlineWidth,
  },
  levelText: {
    fontSize: 10.5,
    fontWeight: '700',
    lineHeight: 13,
  },
  dotText: {
    fontSize: 10.5,
    fontWeight: '600',
    lineHeight: 13,
    opacity: 0.78,
  },
  daysText: {
    fontSize: 10.5,
    fontWeight: '600',
    lineHeight: 13,
  },
  tagPill: {
    flexShrink: 0,
    paddingHorizontal: 6,
    paddingVertical: 1.5,
    borderRadius: 5.5,
    borderCurve: 'continuous',
    borderWidth: StyleSheet.hairlineWidth,
  },
  tagText: {
    fontSize: 10.5,
    fontWeight: '700',
    lineHeight: 13,
  },
});
