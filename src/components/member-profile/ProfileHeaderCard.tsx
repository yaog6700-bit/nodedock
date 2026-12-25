import Ionicons from '@react-native-vector-icons/ionicons';
import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import React from 'react';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';
import { useCollapseProgress } from 'react-native-collapsible-tab';
import Animated, {
  Extrapolation,
  interpolate,
  useAnimatedReaction,
  useAnimatedStyle,
  type SharedValue,
} from 'react-native-reanimated';

import type { BalanceInfo, Member } from '@/api';
import { AvatarImage } from '@/components/AvatarImage';
import { ClientIconBadge } from '@/components/ClientIconBadge';
import { AccountShortcuts } from '@/components/member-profile/AccountShortcuts';
import { ProfileCoverPattern } from '@/components/member-profile/ProfileCoverPattern';
import { openMemberQuickCard } from '@/components/MemberQuickCardModal';
import { ProBadge } from '@/components/ProBadge';
import { RoleBadges } from '@/components/RoleBadges';
import { useAuth } from '@/store/AuthProvider';
import { useRecordedClientBadgeUser } from '@/store/clientBadgeStore';
import { useDevicePrefs } from '@/store/devicePrefs';
import { formatJoinDays } from '@/store/memberMetaCache';
import { useUserTag } from '@/store/userTagsStore';
import { typography, type AppColors } from '@/theme/tokens';
import { formatDate } from '@/utils/format';
import type { ProfileCoverPreset } from '@/utils/profileCoverTheme';

import { AVATAR_SIZE, styles } from './styles';

export interface ProfileHeaderCardProps {
  colors: AppColors;
  cover: ProfileCoverPreset;
  /** Top inset reserved when extending behind a transparent iOS navigation bar */
  topInset?: number;
  /** Optional shared value mirrored with collapse progress (0..1) for animated nav title */
  collapseProgressShared?: SharedValue<number>;
  member?: Member;
  username?: string;
  isLoadingMember: boolean;
  isOwnProfile: boolean;
  isSelf: boolean;
  myBalance?: BalanceInfo | null;
  targetUsername: string;
  isFollowing: boolean;
  isBlocked: boolean;
  isTogglingFollow: boolean;
  onToggleFollow: () => void;
  onMemberMore: () => void;
}

export function ProfileHeaderCard({
  colors,
  cover,
  topInset = 0,
  collapseProgressShared,
  member,
  username,
  isLoadingMember,
  isOwnProfile,
  isSelf,
  myBalance,
  targetUsername,
  isFollowing,
  isBlocked,
  isTogglingFollow,
  onToggleFollow,
  onMemberMore,
}: ProfileHeaderCardProps) {
  const selfBalanceRank = myBalance ? (myBalance.rank ?? myBalance.silver ?? 0) : 0;
  const rank = isSelf ? selfBalanceRank || (member?.rank ?? 0) : (member?.rank ?? 0);
  const joinDaysLabel = formatJoinDays(member?.created);
  const profileName = member?.username ?? username;
  const userTag = useUserTag(profileName);
  const { webSession } = useAuth();
  const { clientBadgeStamp } = useDevicePrefs();
  const recordedClientUser = useRecordedClientBadgeUser(profileName);
  const showClientIconBadge = Boolean(
    recordedClientUser ||
    (clientBadgeStamp &&
      (isOwnProfile ||
        (profileName &&
          webSession?.username &&
          profileName.trim().toLowerCase() === webSession.username.trim().toLowerCase()))),
  );
  const collapseProgress = useCollapseProgress();

  useAnimatedReaction(
    () => collapseProgress.value,
    (val) => {
      if (collapseProgressShared) {
        collapseProgressShared.set(val);
      }
    },
  );

  const heroFadeStyle = useAnimatedStyle(() => {
    const p = collapseProgress.value;
    return {
      opacity: interpolate(p, [0, 0.78], [1, 0], Extrapolation.CLAMP),
      transform: [
        { translateY: interpolate(p, [0, 1], [0, 14], Extrapolation.CLAMP) },
        { scale: interpolate(p, [0, 1], [1, 0.94], Extrapolation.CLAMP) },
      ],
    };
  });

  const topPadding = topInset > 0 ? topInset + 6 : 20;
  const avatarCenterY = topPadding + AVATAR_SIZE / 2;

  return (
    <View
      style={[
        styles.profileCard,
        {
          paddingTop: topPadding,
          backgroundColor: cover.bottomColor,
          experimental_backgroundImage: cover.backgroundImage,
        },
      ]}
    >
      <Animated.View style={[styles.coverAnimatedContent, heroFadeStyle]}>
        <ProfileCoverPattern avatarCenterY={avatarCenterY - topPadding + AVATAR_SIZE / 2} />

        {/* Centered Avatar */}
        <View style={styles.avatarCenterWrap}>
          {isSelf ? (
            <Pressable
              onPress={() => {
                void Haptics.selectionAsync();
                router.push('/profile-edit');
              }}
              accessibilityRole="button"
              accessibilityLabel="编辑资料与更换头像"
              style={({ pressed }) => [styles.avatarPressable, pressed && { opacity: 0.82 }]}
            >
              <AvatarImage
                uri={member?.avatar}
                style={styles.avatar}
                iconSize={36}
                transition={150}
              />
              <View style={styles.avatarEditBadge}>
                <Ionicons name="camera" size={12} color="#FFFFFF" />
              </View>
            </Pressable>
          ) : (
            <View style={styles.avatarPressable}>
              <AvatarImage
                uri={member?.avatar}
                style={styles.avatar}
                iconSize={36}
                transition={150}
              />
            </View>
          )}
        </View>

        {/* Centered Identity & Bio */}
        <View style={styles.identityCenterBlock}>
          <View style={styles.centeredNameRow}>
            <Text style={styles.usernameText} numberOfLines={1} ellipsizeMode="tail">
              {member?.username ?? username ?? (isLoadingMember ? '加载中...' : 'NodeSeek 用户')}
            </Text>
            {member?.isPro ? <ProBadge /> : null}
            <RoleBadges badges={member?.badges} skipPro={Boolean(member?.isPro)} onCover />
            {showClientIconBadge ? <ClientIconBadge size={18} onCover /> : null}
            {rank > 0 ? (
              <View style={styles.levelPill}>
                <Text style={styles.levelPillText} allowFontScaling={false}>
                  Lv.{rank}
                </Text>
              </View>
            ) : null}
            {!isSelf && userTag ? (
              <Pressable
                hitSlop={6}
                onPress={() => {
                  const targetName = member?.username ?? username;
                  if (targetName) {
                    openMemberQuickCard({
                      username: targetName,
                      uid: member?.id,
                      avatar: member?.avatar,
                      badges: member?.badges,
                      isPro: member?.isPro,
                      focusTagEditor: true,
                    });
                  }
                }}
                style={styles.levelPill}
              >
                <Text style={styles.levelPillText} allowFontScaling={false}>
                  {`🏷 ${userTag.label}`}
                </Text>
              </Pressable>
            ) : null}
          </View>

          {member?.tagline || member?.bio ? (
            <Text style={styles.bioText} numberOfLines={2}>
              {member.tagline || member.bio}
            </Text>
          ) : null}

          {member?.id || member?.created ? (
            <View style={styles.metaRow}>
              {member?.id ? (
                <Text style={[typography.metadata, styles.metaText]} maxFontSizeMultiplier={1.35}>
                  第 {member.id} 号会员
                </Text>
              ) : null}
              {member?.created ? (
                <Text style={[typography.metadata, styles.metaText]} maxFontSizeMultiplier={1.35}>
                  {member?.id ? '· ' : ''}加入于 {formatDate(member.created)}
                  {joinDaysLabel ? `（${joinDaysLabel}）` : ''}
                </Text>
              ) : null}
            </View>
          ) : null}
        </View>

        {/* Peer Actions (!isOwnProfile) or Self Account Shortcuts */}
        {!isOwnProfile && targetUsername ? (
          <View style={styles.peerActionRow}>
            <Pressable
              disabled={isTogglingFollow}
              onPress={onToggleFollow}
              style={({ pressed }) => [
                styles.peerPrimaryPill,
                isFollowing ? styles.peerFrostedPill : styles.peerSolidWhitePill,
                { opacity: pressed || isTogglingFollow ? 0.76 : 1 },
              ]}
            >
              {isTogglingFollow ? (
                <ActivityIndicator
                  size="small"
                  color={isFollowing ? '#FFFFFF' : cover.buttonTextColor}
                />
              ) : (
                <>
                  <Ionicons
                    name={isFollowing ? 'checkmark' : 'person-add'}
                    size={14}
                    color={isFollowing ? '#FFFFFF' : cover.buttonTextColor}
                  />
                  <Text
                    style={[
                      styles.peerPillLabel,
                      { color: isFollowing ? '#FFFFFF' : cover.buttonTextColor },
                    ]}
                    maxFontSizeMultiplier={1.35}
                  >
                    {isFollowing ? '已关注' : '关注'}
                  </Text>
                </>
              )}
            </Pressable>

            {member?.id ? (
              <Pressable
                hitSlop={6}
                accessibilityLabel="发私信"
                onPress={() => {
                  void Haptics.selectionAsync();
                  router.push({
                    pathname: '/message/[uid]',
                    params: { uid: String(member.id), name: targetUsername },
                  });
                }}
                style={({ pressed }) => [
                  styles.peerPrimaryPill,
                  styles.peerFrostedPill,
                  { opacity: pressed ? 0.74 : 1 },
                ]}
              >
                <Ionicons name="chatbubble-ellipses" size={14} color="#FFFFFF" />
                <Text
                  style={[styles.peerPillLabel, { color: '#FFFFFF' }]}
                  maxFontSizeMultiplier={1.35}
                >
                  私信
                </Text>
              </Pressable>
            ) : null}

            <Pressable
              hitSlop={6}
              accessibilityLabel="更多操作"
              onPress={onMemberMore}
              style={({ pressed }) => [
                styles.peerCircleBtn,
                isBlocked ? styles.peerBlockedBtn : styles.peerFrostedPill,
                { opacity: pressed ? 0.74 : 1 },
              ]}
            >
              <Ionicons
                name={isBlocked ? 'ban' : 'ellipsis-horizontal'}
                size={16}
                color={isBlocked ? '#FFD2D2' : '#FFFFFF'}
              />
            </Pressable>
          </View>
        ) : null}

        {isSelf ? <AccountShortcuts colors={colors} balance={myBalance} onCover /> : null}
      </Animated.View>
    </View>
  );
}
