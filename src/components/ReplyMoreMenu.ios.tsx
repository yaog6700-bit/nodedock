import { Button, Host, Image, Menu, Section } from '@expo/ui/swift-ui';
import {
  accessibilityLabel,
  contentShape,
  frame,
  menuIndicator,
  menuOrder,
  shapes,
} from '@expo/ui/swift-ui/modifiers';
import React from 'react';
import { StyleSheet } from 'react-native';

import type { ReplyMoreMenuProps } from './ReplyMoreMenu';

import { openMemberQuickCard } from '@/components/MemberQuickCardModal';
import { useAppTheme } from '@/theme/ThemeProvider';
import { REPORT_REASONS } from '@/utils/moderationActions';

export type { ReplyMoreMenuProps };

const MENU_MODIFIERS = [
  menuIndicator('hidden'),
  menuOrder('fixed'),
  accessibilityLabel('更多操作'),
];
const ICON_MODIFIERS = [frame({ width: 44, height: 44 }), contentShape(shapes.rectangle())];

export function ReplyMoreMenu({
  reply,
  floor,
  canEdit = false,
  isSelf = false,
  isUpvoted = false,
  isChickenLegged = false,
  onReplyToUser,
  onThankReply,
  onCopyReply,
  onEditReply,
  onReportReply,
  onBlockAuthor,
}: ReplyMoreMenuProps) {
  const { colors } = useAppTheme();
  const username = reply.member.username;
  const isFullyThanked = isUpvoted && isChickenLegged;
  const reactionMenuLabel = isUpvoted ? '加鸡腿' : isChickenLegged ? '点赞' : '点赞 / 加鸡腿';

  return (
    <Host style={styles.host} colorScheme={colors.isDark ? 'dark' : 'light'}>
      <Menu
        modifiers={MENU_MODIFIERS}
        label={
          <Image
            systemName="ellipsis"
            size={14}
            color={colors.iconInactive}
            modifiers={ICON_MODIFIERS}
          />
        }
      >
        <Section>
          {onReplyToUser ? (
            <Button
              label={`回复 @${username}`}
              systemImage="arrowshape.turn.up.left"
              onPress={() => onReplyToUser(username, floor)}
            />
          ) : null}

          {!isFullyThanked && onThankReply ? (
            <Button
              label={reactionMenuLabel}
              systemImage="heart"
              onPress={() => onThankReply(reply)}
            />
          ) : null}

          {onCopyReply ? (
            <Button label="复制内容" systemImage="doc.on.doc" onPress={() => onCopyReply(reply)} />
          ) : null}

          {canEdit && onEditReply ? (
            <Button
              label="编辑此回复"
              systemImage="pencil"
              onPress={() => onEditReply(reply, floor)}
            />
          ) : null}

          {username ? (
            <Button
              label={`@${username} 资料与备注标签`}
              systemImage="tag"
              onPress={() =>
                openMemberQuickCard({
                  username,
                  uid: reply.member.id,
                  avatar: reply.member.avatar,
                  badges: reply.member.badges ?? reply.badges,
                  isPro: reply.member.isPro,
                  focusTagEditor: true,
                })
              }
            />
          ) : null}
        </Section>

        <Section>
          {onReportReply ? (
            <Menu label="举报此回复" systemImage="exclamationmark.bubble">
              {REPORT_REASONS.map((reason) => (
                <Button key={reason} label={reason} onPress={() => onReportReply(reply, reason)} />
              ))}
            </Menu>
          ) : null}

          {!isSelf && onBlockAuthor ? (
            <Button
              role="destructive"
              label={`屏蔽 @${username}`}
              systemImage="hand.raised"
              onPress={() => onBlockAuthor(reply)}
            />
          ) : null}
        </Section>
      </Menu>
    </Host>
  );
}

const styles = StyleSheet.create({
  host: {
    width: 44,
    height: 44,
  },
});
