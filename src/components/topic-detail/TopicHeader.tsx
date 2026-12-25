import Ionicons from '@react-native-vector-icons/ionicons';
import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import React from 'react';
import { ActivityIndicator, Pressable, Text, View, type LayoutChangeEvent } from 'react-native';

import type { TopicDetail } from '@/api';
import { AvatarImage } from '@/components/AvatarImage';
import { openMemberQuickCard } from '@/components/MemberQuickCardModal';
import { NativeSegmentedControl } from '@/components/NativeSegmentedControl';
import { ProBadge } from '@/components/ProBadge';
import { RichContent } from '@/components/RichContent';
import { RoleBadges } from '@/components/RoleBadges';
import { UserMetaBadges } from '@/components/UserMetaBadges';
import type { ReplyDisplayMode, ReplySortOrder } from '@/theme/ThemeProvider';
import type { AppColors, AppTypography } from '@/theme/tokens';
import { formatRelativeTime } from '@/utils/format';

import { REPLY_MODE_OPTIONS, styles } from './styles';

export type { ReplySortOrder };

export interface TopicHeaderProps {
  topic: TopicDetail;
  colors: AppColors;
  typography: AppTypography;
  isSelfTopic: boolean;
  hasBody: boolean;
  isTopicPreview?: boolean;
  isTopicPaused?: boolean;
  useFrostedIosHeader?: boolean;
  replyDisplayMode: ReplyDisplayMode;
  replySortOrder?: ReplySortOrder;
  onTitleLayout?: (event: LayoutChangeEvent) => void;
  onOpenMember: (username?: string) => void;
  onOpenEditTopic: () => void;
  onSelectReplyMode: (nextMode: ReplyDisplayMode) => void;
  onToggleReplySort?: () => void;
}

export function TopicHeader({
  topic,
  colors,
  typography,
  isSelfTopic,
  hasBody,
  isTopicPreview = false,
  isTopicPaused = false,
  useFrostedIosHeader = false,
  replyDisplayMode,
  replySortOrder = 'default',
  onTitleLayout,
  onOpenMember,
  onOpenEditTopic,
  onSelectReplyMode,
  onToggleReplySort,
}: TopicHeaderProps) {
  const isLatestSort = replySortOrder === 'latest';
  const sortTintColor = isLatestSort ? colors.brand : colors.textSecondary;
  return (
    <View>
      {useFrostedIosHeader ? (
        <View
          pointerEvents="none"
          style={[styles.liquidHeaderTopCap, { backgroundColor: colors.card }]}
        />
      ) : null}
      <View
        style={[
          styles.topicHeader,
          { backgroundColor: colors.card, borderBottomColor: colors.divider },
        ]}
      >
        <View style={styles.authorRow}>
          <Pressable
            disabled={!topic.member?.username}
            onPress={() => {
              if (topic.member?.username) {
                openMemberQuickCard({
                  username: topic.member.username,
                  uid: topic.member.id,
                  avatar: topic.member.avatar,
                  badges: topic.member.badges,
                  isPro: topic.member.isPro,
                });
              } else {
                onOpenMember(topic.member?.username);
              }
            }}
            style={({ pressed }) => [styles.authorPressable, pressed && { opacity: 0.65 }]}
          >
            <AvatarImage
              uri={topic.member?.avatar}
              style={[styles.avatar, { backgroundColor: colors.surface2 }]}
              iconSize={14}
            />

            <View style={styles.authorMeta}>
              <View style={styles.authorNameRow}>
                <Text style={[typography.username, { color: colors.textPrimary }]}>
                  {topic.member?.username ?? '匿名'}
                </Text>
                {topic.member?.isPro ? <ProBadge /> : null}
                <RoleBadges badges={topic.member?.badges} skipPro={Boolean(topic.member?.isPro)} />
                <UserMetaBadges
                  username={topic.member?.username}
                  viaNodeDock={topic.viaNodeDock}
                  onPressTag={() => {
                    if (topic.member?.username) {
                      openMemberQuickCard({
                        username: topic.member.username,
                        uid: topic.member.id,
                        avatar: topic.member.avatar,
                        badges: topic.member.badges,
                        isPro: topic.member.isPro,
                        focusTagEditor: true,
                      });
                    }
                  }}
                />
              </View>
              <Text style={[typography.metadata, { color: colors.textSecondary }]}>
                {topic.created ? `${formatRelativeTime(topic.created)} • ` : ''}
                {topic.replies} 条回复
                {topic.editedText ? ' • 已编辑' : ''}
              </Text>
            </View>
          </Pressable>

          {isSelfTopic && !topic.isLocked ? (
            <Pressable
              hitSlop={8}
              onPress={() => {
                void Haptics.selectionAsync();
                onOpenEditTopic();
              }}
              style={({ pressed }) => [
                styles.editTopicChip,
                {
                  backgroundColor: `${colors.brand}16`,
                  opacity: pressed ? 0.68 : 1,
                },
              ]}
            >
              <Ionicons name="create-outline" size={13} color={colors.brand} />
              <Text style={[typography.nodePill, { color: colors.brand }]}>编辑</Text>
            </Pressable>
          ) : null}

          {topic.node ? (
            <Pressable
              onPress={() =>
                router.push({
                  pathname: '/node/[name]',
                  params: { name: topic.node!.name },
                })
              }
              style={[styles.nodePill, { backgroundColor: colors.surface2 }]}
            >
              <Text style={[typography.nodePill, { color: colors.textPrimary }]}>
                {topic.node.title || topic.node.name}
              </Text>
            </Pressable>
          ) : null}
        </View>

        <Text
          onLayout={onTitleLayout}
          style={[typography.largeTitle, styles.title, { color: colors.textPrimary }]}
          selectable
        >
          {topic.title}
        </Text>

        {hasBody ? (
          <RichContent
            content={topic.content}
            contentRendered={topic.contentRendered}
            topicId={topic.id}
            floor={0}
            commentsPerPage={topic.commentsPerPage}
          />
        ) : null}

        {isTopicPreview &&
          (isTopicPaused ? (
            <Text style={[typography.metadata, { color: colors.textSecondary }]}>
              网络恢复后将加载完整主题
            </Text>
          ) : (
            <ActivityIndicator color={colors.textSecondary} accessibilityLabel="正在加载主题" />
          ))}

        {topic.supplements && topic.supplements.length > 0 ? (
          <View style={styles.supplementsWrap}>
            {topic.supplements.map((sup, idx) => (
              <View
                key={sup.id ?? idx}
                style={[
                  styles.supplementBox,
                  {
                    backgroundColor: colors.surface2,
                  },
                ]}
              >
                <View
                  pointerEvents="none"
                  style={[styles.supplementAccent, { backgroundColor: colors.brand }]}
                />
                <Text style={[typography.metadata, { color: colors.textSecondary }]}>
                  附言 {idx + 1} • {formatRelativeTime(sup.created)}
                </Text>
                <RichContent
                  content={sup.content}
                  contentRendered={sup.content_rendered}
                  topicId={topic.id}
                  floor={0}
                  commentsPerPage={topic.commentsPerPage}
                />
              </View>
            ))}
          </View>
        ) : null}

        <View style={[styles.repliesDivider, { borderTopColor: colors.divider }]}>
          <Text style={[typography.sectionHeader, { color: colors.textSecondary }]}>
            全部回复 ({topic.replies})
          </Text>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            {onToggleReplySort ? (
              <Pressable
                hitSlop={8}
                onPress={() => {
                  void Haptics.selectionAsync();
                  onToggleReplySort();
                }}
                accessibilityRole="button"
                accessibilityState={{ selected: isLatestSort }}
                accessibilityLabel={
                  isLatestSort
                    ? '当前按最新回复排序，点击切换为默认排序'
                    : '当前默认排序，点击切换为按最新回复排序'
                }
                style={({ pressed }) => [
                  styles.replyModeBtn,
                  {
                    backgroundColor: isLatestSort ? `${colors.brand}16` : colors.surface2,
                    opacity: pressed ? 0.65 : 1,
                  },
                ]}
              >
                <Text
                  style={[styles.replyModeBtnText, { color: sortTintColor }]}
                  allowFontScaling={false}
                >
                  {isLatestSort ? '最新' : '默认'}
                </Text>
                <Ionicons name="swap-vertical-outline" size={13} color={sortTintColor} />
              </Pressable>
            ) : null}
            <NativeSegmentedControl
              accessibilityLabel="回复样式"
              value={replyDisplayMode}
              onChange={onSelectReplyMode}
              options={REPLY_MODE_OPTIONS}
              style={styles.replyModeNative}
            />
          </View>
        </View>
      </View>
    </View>
  );
}
