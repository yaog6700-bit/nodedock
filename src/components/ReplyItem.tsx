import Ionicons from '@react-native-vector-icons/ionicons';
import * as Haptics from 'expo-haptics';
import { SymbolView } from 'expo-symbols';
import React from 'react';
import { Platform, Pressable, StyleSheet, Text, View } from 'react-native';

import type { Reply } from '@/api';
import { AvatarImage } from '@/components/AvatarImage';
import { DrumstickIcon } from '@/components/DrumstickIcon';
import { openMemberQuickCard } from '@/components/MemberQuickCardModal';
import { ProBadge } from '@/components/ProBadge';
import { ReplyMoreMenu } from '@/components/ReplyMoreMenu';
import { RichContent } from '@/components/RichContent';
import { RoleBadges } from '@/components/RoleBadges';
import { UserMetaBadges } from '@/components/UserMetaBadges';
import { useAppTheme } from '@/theme/ThemeProvider';
import { radius, spacing } from '@/theme/tokens';
import { formatRelativeTime } from '@/utils/format';
import { getQuotedPreviewText, type QuotedReply } from '@/utils/replyQuotes';
import {
  stripLeadingQuoteForNestedReply,
  THREAD_GEOMETRY,
  type ReplyThreadRow,
} from '@/utils/replyThreading';

interface ReplyItemProps {
  reply: Reply;
  floor: number;
  topicId?: number;
  commentsPerPage?: number;
  isOp: boolean;
  isThanked?: boolean;
  isUpvoted?: boolean;
  isChickenLegged?: boolean;
  thanksCount?: number;
  quotedReplies?: QuotedReply[];
  threadRow?: ReplyThreadRow;
  onToggleThreadCollapse?: (replyId: number) => void;
  isHighlighted?: boolean;
  onPressQuotedReply?: (quoted: QuotedReply) => void;
  onReplyToUser?: (username: string, floor?: number) => void;
  onThankReply?: (reply: Reply) => void;
  onEditReply?: (reply: Reply, floor: number) => void;
  canEdit?: boolean;
  isSelf?: boolean;
  onPressMember?: (username: string) => void;
  onMore?: (reply: Reply) => void;
  onCopyReply?: (reply: Reply) => void;
  onReportReply?: (reply: Reply, reason: string) => void;
  onBlockAuthor?: (reply: Reply) => void;
  onLongPress?: (reply: Reply) => void;
}

/**
 * Long-press anywhere on a floor opens the native action sheet (iOS convention, like Mail / Messages).
 */
export function ReplyItem(props: ReplyItemProps) {
  const { onLongPress, reply } = props;
  if (!onLongPress) {
    return <ReplyItemBody {...props} />;
  }
  return (
    <Pressable
      delayLongPress={380}
      onLongPress={() => {
        void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
        onLongPress(reply);
      }}
      accessibilityActions={[{ name: 'longpress', label: '更多操作' }]}
      onAccessibilityAction={(e) => {
        if (e.nativeEvent.actionName === 'longpress') onLongPress(reply);
      }}
    >
      <ReplyItemBody {...props} />
    </Pressable>
  );
}

function ReplyItemBody({
  reply,
  floor,
  topicId,
  commentsPerPage,
  isOp,
  isThanked = false,
  isUpvoted = false,
  isChickenLegged = false,
  thanksCount,
  quotedReplies,
  threadRow,
  onToggleThreadCollapse,
  isHighlighted = false,
  onPressQuotedReply,
  onReplyToUser,
  onThankReply,
  onEditReply,
  canEdit = false,
  isSelf = false,
  onPressMember,
  onMore,
  onCopyReply,
  onReportReply,
  onBlockAuthor,
}: ReplyItemProps) {
  const { colors, accentColor, typography } = useAppTheme();
  const pinColor = accentColor === 'default' ? '#FF6B2C' : colors.brand;
  const displayThanks = thanksCount ?? reply.thanks ?? 0;
  const isAnyThanked = isThanked || isUpvoted || isChickenLegged;
  const isFullyThanked = isUpvoted && isChickenLegged;
  const thankActionLabel = isFullyThanked
    ? '已赞·鸡腿'
    : isChickenLegged
      ? '已加鸡腿'
      : isUpvoted
        ? '已赞·加鸡腿'
        : '鸡腿';
  const quoteFontSize = Math.max(12, (typography.body.fontSize ?? 16) - 2);
  const quoteLineHeight = Math.round(quoteFontSize * 1.45);
  const handlePressAuthorCard = (focusTagEditor = false) => {
    if (!reply.member.username) return;
    openMemberQuickCard({
      username: reply.member.username,
      uid: reply.member.id,
      avatar: reply.member.avatar,
      badges: reply.member.badges ?? reply.badges,
      isPro: reply.member.isPro,
      focusTagEditor,
    });
  };

  // Reddit-style conversation tree layout (1:1 ported from Downloads/v2ex ReplyCell & ReplyThreading)
  if (threadRow) {
    const depth = threadRow.depth;
    const avatarSize = THREAD_GEOMETRY.avatarSize(depth);
    const avatarLeft = THREAD_GEOMETRY.avatarLeadingX(depth);
    const ownSpineX = THREAD_GEOMETRY.avatarCenterX(depth);
    const rowTopPad = depth > 0 ? 4 : 12;
    const rowBottomPad = threadRow.isTreeEnd ? 16 : 3;
    const avatarMidY = rowTopPad + avatarSize / 2;
    const avatarBottom = rowTopPad + avatarSize;
    const toggleCenterFromBottom = rowBottomPad + (threadRow.isCollapsed ? 14 : 15);
    const spineColor = colors.isDark ? 'rgba(155, 162, 175, 0.34)' : 'rgba(120, 126, 138, 0.36)';

    const bodyData = threadRow.hidesQuote
      ? stripLeadingQuoteForNestedReply(reply)
      : { content: reply.content, contentRendered: reply.contentRendered };

    const lastAncestorLevel = threadRow.ancestorContinues.length - 1;
    const parentSpineX =
      lastAncestorLevel >= 0 ? THREAD_GEOMETRY.avatarCenterX(lastAncestorLevel) : 0;

    return (
      <View
        style={[
          styles.threadRowRoot,
          {
            paddingTop: rowTopPad,
            paddingBottom: rowBottomPad,
            paddingLeft: avatarLeft,
            paddingRight: 14,
            backgroundColor: isHighlighted ? `${colors.brand}14` : colors.card,
            borderBottomWidth: threadRow.isTreeEnd ? StyleSheet.hairlineWidth : 0,
            borderBottomColor: colors.divider,
          },
        ]}
      >
        {/* Continuing ancestor vertical spines */}
        {threadRow.ancestorContinues.map((keep, level) =>
          keep ? (
            <View
              key={`spine-${level}`}
              pointerEvents="none"
              style={{
                position: 'absolute',
                left: THREAD_GEOMETRY.avatarCenterX(level) - 0.75,
                top: 0,
                bottom: 0,
                width: 1.5,
                backgroundColor: spineColor,
              }}
            />
          ) : null,
        )}

        {/* Curved Reddit elbow bending from parent spine into this avatar's left edge */}
        {lastAncestorLevel >= 0 ? (
          <View
            pointerEvents="none"
            style={{
              position: 'absolute',
              left: parentSpineX - 0.75,
              top: 0,
              width: Math.max(THREAD_GEOMETRY.ELBOW_RADIUS, avatarLeft - parentSpineX - 1),
              height: avatarMidY + 0.75,
              borderLeftWidth: 1.5,
              borderBottomWidth: 1.5,
              borderBottomLeftRadius: THREAD_GEOMETRY.ELBOW_RADIUS,
              borderColor: spineColor,
            }}
          />
        ) : null}

        {/* Own vertical spine broken cleanly around the [-]/[+] collapse toggle */}
        {threadRow.hasChildren ? (
          <>
            <View
              pointerEvents="none"
              style={{
                position: 'absolute',
                left: ownSpineX - 0.75,
                top: avatarBottom + 4,
                bottom: toggleCenterFromBottom + 9,
                width: 1.5,
                backgroundColor: spineColor,
              }}
            />
            {threadRow.extendsOwnLine && !threadRow.isCollapsed ? (
              <View
                pointerEvents="none"
                style={{
                  position: 'absolute',
                  left: ownSpineX - 0.75,
                  height: Math.max(0, toggleCenterFromBottom - 9),
                  bottom: 0,
                  width: 1.5,
                  backgroundColor: spineColor,
                }}
              />
            ) : null}
          </>
        ) : null}

        {/* Left column: circular avatar */}
        <Pressable
          hitSlop={6}
          disabled={!reply.member.username && !onPressMember}
          onPress={() => {
            if (reply.member.username) {
              handlePressAuthorCard(false);
            } else if (onPressMember) {
              onPressMember(reply.member.username);
            }
          }}
          style={({ pressed }) => [pressed ? { opacity: 0.65 } : null]}
        >
          <AvatarImage
            uri={reply.member.avatar}
            style={{
              width: avatarSize,
              height: avatarSize,
              borderRadius: avatarSize / 2,
              backgroundColor: colors.surface2,
            }}
            iconSize={depth > 0 ? 12 : 15}
            transition={120}
          />
        </Pressable>

        {/* Right column: author header + body + Reddit action bar + collapsed summary */}
        <View style={styles.threadBodyCol}>
          <View style={styles.header}>
            <Pressable
              hitSlop={6}
              disabled={!reply.member.username && !onPressMember}
              onPress={() => {
                if (reply.member.username) {
                  handlePressAuthorCard(false);
                } else if (onPressMember) {
                  onPressMember(reply.member.username);
                }
              }}
              style={({ pressed }) => [styles.authorTrigger, pressed ? { opacity: 0.65 } : null]}
            >
              <Text
                style={[typography.username, styles.usernameText, { color: colors.textPrimary }]}
                numberOfLines={1}
                ellipsizeMode="tail"
                maxFontSizeMultiplier={1.35}
              >
                {reply.member.username}
              </Text>
            </Pressable>

            {reply.member.isPro ? <ProBadge /> : null}
            <RoleBadges
              badges={reply.member.badges ?? reply.badges}
              skipPro={Boolean(reply.member.isPro)}
            />

            <UserMetaBadges
              username={reply.member.username}
              viaNodeDock={reply.viaNodeDock}
              onPressTag={() => handlePressAuthorCard(true)}
            />

            {isOp ? (
              <View style={[styles.opBadge, { backgroundColor: colors.brand }]}>
                <Text style={styles.opText} maxFontSizeMultiplier={1.35}>
                  OP
                </Text>
              </View>
            ) : null}

            {reply.isPinned ? (
              <View style={[styles.pinReplyBadge, { backgroundColor: `${pinColor}1A` }]}>
                {Platform.OS === 'ios' ? (
                  <SymbolView
                    name="pin.fill"
                    size={9.5}
                    tintColor={pinColor}
                    style={styles.pinReplyIcon}
                  />
                ) : (
                  <Ionicons name="pin" size={10} color={pinColor} style={styles.pinReplyIcon} />
                )}
                <Text
                  style={[styles.pinReplyText, { color: pinColor }]}
                  maxFontSizeMultiplier={1.3}
                >
                  置顶
                </Text>
              </View>
            ) : null}

            <Text
              style={[typography.metadata, { color: colors.textSecondary }]}
              maxFontSizeMultiplier={1.35}
            >
              {formatRelativeTime(reply.created) || reply.createdText || ''}
              {reply.editedText ? ' · 已编辑' : ''}
            </Text>

            {displayThanks > 0 ? (
              <View style={styles.thanksBadge}>
                <DrumstickIcon colored size={13} />
                <Text
                  style={[
                    typography.metadata,
                    { color: isAnyThanked ? colors.brand : colors.textSecondary },
                  ]}
                  maxFontSizeMultiplier={1.35}
                >
                  {displayThanks}
                </Text>
              </View>
            ) : null}

            <View style={styles.spacer} />

            <Text
              style={[typography.metadata, { color: colors.textTertiary, fontSize: 11 }]}
              maxFontSizeMultiplier={1.35}
            >
              #{floor}
            </Text>
          </View>

          <RichContent
            content={bodyData.content}
            contentRendered={bodyData.contentRendered}
            topicId={topicId}
            floor={floor}
            commentsPerPage={commentsPerPage}
          />

          <View style={styles.threadActions}>
            {onReplyToUser ? (
              <Pressable
                hitSlop={12}
                onPress={() => {
                  void Haptics.selectionAsync();
                  onReplyToUser(reply.member.username, floor);
                }}
                style={styles.replyAction}
              >
                <Ionicons name="arrow-undo-outline" size={14} color={colors.iconInactive} />
                <Text
                  style={[typography.metadata, { color: colors.textSecondary }]}
                  maxFontSizeMultiplier={1.35}
                >
                  回复
                </Text>
              </Pressable>
            ) : null}

            {onThankReply ? (
              <Pressable
                hitSlop={12}
                disabled={isFullyThanked}
                onPress={() => {
                  void Haptics.selectionAsync();
                  onThankReply(reply);
                }}
                style={({ pressed }) => [
                  styles.replyAction,
                  pressed && !isFullyThanked ? { opacity: 0.65 } : null,
                ]}
              >
                <DrumstickIcon
                  active={isAnyThanked}
                  size={15}
                  color={isAnyThanked ? colors.brand : colors.iconInactive}
                />
                <Text
                  style={[
                    typography.metadata,
                    { color: isAnyThanked ? colors.brand : colors.textSecondary },
                  ]}
                  maxFontSizeMultiplier={1.35}
                >
                  {thankActionLabel}
                </Text>
              </Pressable>
            ) : null}

            {canEdit && onEditReply ? (
              <Pressable
                hitSlop={12}
                onPress={() => {
                  void Haptics.selectionAsync();
                  onEditReply(reply, floor);
                }}
                style={({ pressed }) => [styles.replyAction, pressed ? { opacity: 0.65 } : null]}
              >
                <Ionicons name="create-outline" size={14} color={colors.iconInactive} />
                <Text
                  style={[typography.metadata, { color: colors.textSecondary }]}
                  maxFontSizeMultiplier={1.35}
                >
                  编辑
                </Text>
              </Pressable>
            ) : null}

            {onMore ? (
              <ReplyMoreMenu
                reply={reply}
                floor={floor}
                canEdit={canEdit}
                isSelf={isSelf}
                isThanked={isAnyThanked}
                isUpvoted={isUpvoted}
                isChickenLegged={isChickenLegged}
                onMore={onMore}
                onReplyToUser={onReplyToUser}
                onThankReply={onThankReply}
                onCopyReply={onCopyReply}
                onEditReply={onEditReply}
                onReportReply={onReportReply}
                onBlockAuthor={onBlockAuthor}
              />
            ) : null}
          </View>

          {threadRow.isCollapsed ? (
            <Pressable
              hitSlop={6}
              onPress={() => {
                void Haptics.selectionAsync();
                onToggleThreadCollapse?.(reply.id);
              }}
              style={({ pressed }) => [styles.collapsedSummaryBtn, pressed && { opacity: 0.65 }]}
            >
              <Text style={[styles.collapsedSummaryText, { color: colors.brand }]}>
                {`${threadRow.descendantCount} 条回复`}
              </Text>
            </Pressable>
          ) : null}
        </View>

        {/* Reddit [-]/[+] collapse toggle sitting right over the spine gap */}
        {threadRow.hasChildren ? (
          <Pressable
            hitSlop={10}
            accessibilityRole="button"
            accessibilityLabel={
              threadRow.isCollapsed ? `展开 ${threadRow.descendantCount} 条回复` : '折叠子回复'
            }
            onPress={() => {
              void Haptics.selectionAsync();
              onToggleThreadCollapse?.(reply.id);
            }}
            style={({ pressed }) => [
              styles.threadToggleHit,
              {
                left: ownSpineX - 13,
                bottom: toggleCenterFromBottom - 13,
                opacity: pressed ? 0.6 : 1,
              },
            ]}
          >
            <Ionicons
              name={threadRow.isCollapsed ? 'add-circle-outline' : 'remove-circle-outline'}
              size={14}
              color={threadRow.isCollapsed ? colors.brand : colors.textTertiary}
            />
          </Pressable>
        ) : null}
      </View>
    );
  }

  return (
    <View
      style={[
        styles.container,
        {
          backgroundColor: isHighlighted ? `${colors.brand}14` : colors.card,
          borderBottomColor: colors.divider,
        },
      ]}
    >
      {isOp ? <View style={[styles.indentBar, { backgroundColor: colors.brand }]} /> : null}
      <View style={styles.content}>
        <View style={styles.header}>
          <Pressable
            hitSlop={6}
            disabled={!reply.member.username && !onPressMember}
            onPress={() => {
              if (reply.member.username) {
                handlePressAuthorCard(false);
              } else if (onPressMember) {
                onPressMember(reply.member.username);
              }
            }}
            style={({ pressed }) => [styles.authorTrigger, pressed ? { opacity: 0.65 } : null]}
          >
            <AvatarImage
              uri={reply.member.avatar}
              style={[styles.avatar, { backgroundColor: colors.surface2 }]}
              iconSize={11}
              transition={120}
            />

            <Text
              style={[typography.username, styles.usernameText, { color: colors.textPrimary }]}
              numberOfLines={1}
              ellipsizeMode="tail"
              maxFontSizeMultiplier={1.35}
            >
              {reply.member.username}
            </Text>
          </Pressable>

          {reply.member.isPro ? <ProBadge /> : null}
          <RoleBadges
            badges={reply.member.badges ?? reply.badges}
            skipPro={Boolean(reply.member.isPro)}
          />

          <UserMetaBadges
            username={reply.member.username}
            viaNodeDock={reply.viaNodeDock}
            onPressTag={() => handlePressAuthorCard(true)}
          />

          {isOp ? (
            <View style={[styles.opBadge, { backgroundColor: colors.brand }]}>
              <Text style={styles.opText} maxFontSizeMultiplier={1.35}>
                OP
              </Text>
            </View>
          ) : null}

          {reply.isPinned ? (
            <View style={[styles.pinReplyBadge, { backgroundColor: `${pinColor}1A` }]}>
              {Platform.OS === 'ios' ? (
                <SymbolView
                  name="pin.fill"
                  size={9.5}
                  tintColor={pinColor}
                  style={styles.pinReplyIcon}
                />
              ) : (
                <Ionicons name="pin" size={10} color={pinColor} style={styles.pinReplyIcon} />
              )}
              <Text style={[styles.pinReplyText, { color: pinColor }]} maxFontSizeMultiplier={1.3}>
                置顶
              </Text>
            </View>
          ) : null}

          <Text style={[styles.dot, { color: colors.textSecondary }]} maxFontSizeMultiplier={1.35}>
            •
          </Text>

          <Text
            style={[typography.metadata, { color: colors.textSecondary }]}
            maxFontSizeMultiplier={1.35}
          >
            {formatRelativeTime(reply.created) || reply.createdText || ''}
            {reply.editedText ? ' · 已编辑' : ''}
          </Text>

          {displayThanks > 0 ? (
            <View style={styles.thanksBadge}>
              <DrumstickIcon colored size={13} />
              <Text
                style={[
                  typography.metadata,
                  { color: isThanked ? colors.brand : colors.textSecondary },
                ]}
                maxFontSizeMultiplier={1.35}
              >
                {displayThanks}
              </Text>
            </View>
          ) : null}

          <View style={styles.spacer} />

          <Text
            style={[typography.metadata, { color: colors.textTertiary }]}
            maxFontSizeMultiplier={1.35}
          >
            #{floor}
          </Text>
        </View>

        {quotedReplies && quotedReplies.length > 0 ? (
          <View style={styles.quotedList}>
            {quotedReplies.map((quoted) => {
              const previewText = getQuotedPreviewText(quoted.reply);
              return (
                <Pressable
                  key={quoted.reply.id}
                  disabled={!onPressQuotedReply}
                  onPress={() => {
                    if (onPressQuotedReply) {
                      void Haptics.selectionAsync();
                      onPressQuotedReply(quoted);
                    }
                  }}
                  accessibilityRole="button"
                  accessibilityLabel={`查看 ${quoted.reply.member.username} 在第 ${quoted.floor} 楼的回复`}
                  style={({ pressed }) => [
                    styles.quotedCard,
                    { backgroundColor: colors.surface2 },
                    pressed && onPressQuotedReply ? { opacity: 0.75 } : null,
                  ]}
                >
                  <View style={styles.quotedHeader}>
                    <AvatarImage
                      uri={quoted.reply.member.avatar}
                      style={[styles.quotedAvatar, { backgroundColor: colors.divider }]}
                      iconSize={9}
                      transition={100}
                    />

                    <Text
                      style={[styles.quotedUsername, { color: colors.textPrimary }]}
                      numberOfLines={1}
                      maxFontSizeMultiplier={1.35}
                    >
                      {quoted.reply.member.username}
                    </Text>

                    {quoted.isOp ? (
                      <View style={[styles.quotedOpBadge, { backgroundColor: colors.brand }]}>
                        <Text style={styles.quotedOpText} maxFontSizeMultiplier={1.35}>
                          OP
                        </Text>
                      </View>
                    ) : null}

                    <View style={styles.spacer} />

                    <Text
                      style={[styles.quotedFloor, { color: colors.textTertiary }]}
                      maxFontSizeMultiplier={1.35}
                    >
                      #{quoted.floor}
                    </Text>
                  </View>

                  {previewText ? (
                    <Text
                      style={{
                        color: colors.textSecondary,
                        fontSize: quoteFontSize,
                        lineHeight: quoteLineHeight,
                      }}
                      numberOfLines={4}
                    >
                      {previewText}
                    </Text>
                  ) : null}
                </Pressable>
              );
            })}
          </View>
        ) : null}

        <RichContent
          content={reply.content}
          contentRendered={reply.contentRendered}
          topicId={topicId}
          floor={floor}
          commentsPerPage={commentsPerPage}
        />

        {onReplyToUser || onThankReply || (canEdit && onEditReply) || onMore ? (
          <View style={styles.actions}>
            {onReplyToUser ? (
              <Pressable
                hitSlop={12}
                onPress={() => {
                  void Haptics.selectionAsync();
                  onReplyToUser(reply.member.username, floor);
                }}
                style={styles.replyAction}
              >
                <Ionicons name="arrow-undo-outline" size={14} color={colors.iconInactive} />
                <Text
                  style={[typography.metadata, { color: colors.textSecondary }]}
                  maxFontSizeMultiplier={1.35}
                >
                  回复
                </Text>
              </Pressable>
            ) : null}

            {onThankReply ? (
              <Pressable
                hitSlop={12}
                disabled={isFullyThanked}
                onPress={() => {
                  void Haptics.selectionAsync();
                  onThankReply(reply);
                }}
                style={({ pressed }) => [
                  styles.replyAction,
                  pressed && !isFullyThanked ? { opacity: 0.65 } : null,
                ]}
              >
                <DrumstickIcon
                  active={isAnyThanked}
                  size={15}
                  color={isAnyThanked ? colors.brand : colors.iconInactive}
                />
                <Text
                  style={[
                    typography.metadata,
                    { color: isAnyThanked ? colors.brand : colors.textSecondary },
                  ]}
                  maxFontSizeMultiplier={1.35}
                >
                  {thankActionLabel}
                </Text>
              </Pressable>
            ) : null}

            {canEdit && onEditReply ? (
              <Pressable
                hitSlop={12}
                onPress={() => {
                  void Haptics.selectionAsync();
                  onEditReply(reply, floor);
                }}
                style={({ pressed }) => [styles.replyAction, pressed ? { opacity: 0.65 } : null]}
              >
                <Ionicons name="create-outline" size={14} color={colors.iconInactive} />
                <Text
                  style={[typography.metadata, { color: colors.textSecondary }]}
                  maxFontSizeMultiplier={1.35}
                >
                  编辑
                </Text>
              </Pressable>
            ) : null}

            {onMore ? (
              <>
                <View style={styles.spacer} />
                <ReplyMoreMenu
                  reply={reply}
                  floor={floor}
                  canEdit={canEdit}
                  isSelf={isSelf}
                  isThanked={isAnyThanked}
                  isUpvoted={isUpvoted}
                  isChickenLegged={isChickenLegged}
                  onMore={onMore}
                  onReplyToUser={onReplyToUser}
                  onThankReply={onThankReply}
                  onCopyReply={onCopyReply}
                  onEditReply={onEditReply}
                  onReportReply={onReportReply}
                  onBlockAuthor={onBlockAuthor}
                />
              </>
            ) : null}
          </View>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flexDirection: 'row',
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.lg,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  indentBar: {
    width: 2,
    borderRadius: 1,
    marginRight: 10,
  },
  content: {
    flex: 1,
    minWidth: 0,
    gap: 6,
  },
  header: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 5,
    rowGap: 4,
  },
  authorTrigger: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexShrink: 1,
    minWidth: 0,
  },
  usernameText: {
    flexShrink: 1,
  },
  avatar: {
    width: 20,
    height: 20,
    borderRadius: 10,
  },
  avatarPlaceholder: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  opBadge: {
    paddingHorizontal: 5,
    paddingVertical: 1,
    borderRadius: radius.soft,
  },
  opText: {
    color: '#FFFFFF',
    fontSize: 10,
    fontWeight: '700',
  },
  pinReplyBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    paddingHorizontal: 6,
    paddingVertical: 1.5,
    borderRadius: 5,
  },
  pinReplyIcon: {
    transform: [{ rotate: '45deg' }],
  },
  pinReplyText: {
    fontSize: 10.5,
    fontWeight: '700',
  },
  dot: {
    fontSize: 12,
  },
  thanksBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    marginLeft: 2,
  },
  spacer: {
    flex: 1,
  },
  actions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.lg,
    minHeight: 36,
  },
  replyAction: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    minHeight: 36,
    paddingVertical: 4,
  },
  quotedList: {
    gap: 6,
    marginTop: 2,
    marginBottom: 2,
  },
  quotedCard: {
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: radius.md,
    gap: 3,
  },
  quotedHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  quotedAvatar: {
    width: 16,
    height: 16,
    borderRadius: 8,
  },
  quotedUsername: {
    fontSize: 12,
    fontWeight: '600',
    lineHeight: 16,
    flexShrink: 1,
  },
  quotedOpBadge: {
    paddingHorizontal: 4,
    paddingVertical: 0.5,
    borderRadius: radius.soft,
  },
  quotedOpText: {
    color: '#FFFFFF',
    fontSize: 9,
    fontWeight: '700',
    lineHeight: 12,
  },
  quotedFloor: {
    fontSize: 11,
    lineHeight: 14,
  },
  threadRowRoot: {
    flexDirection: 'row',
    alignItems: 'flex-start',
  },
  threadBodyCol: {
    flex: 1,
    marginLeft: THREAD_GEOMETRY.TEXT_GAP,
    gap: 5,
  },
  threadOpBadge: {
    paddingHorizontal: 5,
    paddingVertical: 1.5,
    borderRadius: 4,
  },
  threadOpText: {
    fontSize: 10,
    fontWeight: '600',
  },
  threadActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 16,
    minHeight: 36,
  },
  threadToggleHit: {
    position: 'absolute',
    width: 26,
    height: 26,
    alignItems: 'center',
    justifyContent: 'center',
  },
  collapsedSummaryBtn: {
    paddingVertical: 3,
    alignSelf: 'flex-start',
  },
  collapsedSummaryText: {
    fontSize: 13,
    fontWeight: '500',
  },
});
