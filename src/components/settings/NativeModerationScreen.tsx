import {
  Button,
  ContentUnavailableView,
  Form,
  HStack,
  Host,
  Section,
  Spacer,
  SwipeActions,
  Text,
  VStack,
} from '@expo/ui/swift-ui';
import { font, foregroundStyle, lineLimit, tint } from '@expo/ui/swift-ui/modifiers';
import * as Haptics from 'expo-haptics';
import { Stack } from 'expo-router';
import React from 'react';
import { Alert, StyleSheet } from 'react-native';

import { openMemberQuickCard } from '@/components/MemberQuickCardModal';
import { SafeScreen } from '@/components/SafeScreen';
import { getIosNativeFormScreenOptions, SettingsIcon } from '@/components/settings/SettingsRows';
import { useModeration } from '@/store/ModerationProvider';
import { getUserTagColorPreset, removeUserTag, useAllUserTags } from '@/store/userTagsStore';
import { useAppTheme } from '@/theme/ThemeProvider';
import { formatDate } from '@/utils/format';
import { toastSuccess } from '@/utils/toast';

export function NativeModerationScreen() {
  const { colors } = useAppTheme();
  const {
    blockedUsers,
    hiddenTopics,
    hiddenReplyIds,
    unblockUser,
    unhideTopic,
    clearAllModeration,
    titleFilterRules,
    invalidTitleFilterPatterns,
    addTitleFilterRule,
    removeTitleFilterRule,
  } = useModeration();
  const invalidPatternSet = new Set(invalidTitleFilterPatterns);
  const userTags = useAllUserTags();

  const promptAddTitleRule = (defaultValue = '') => {
    Alert.prompt(
      '添加标题屏蔽规则',
      '支持正则表达式，不区分大小写。例如：出售|收购、^\\[广告\\]',
      [
        { text: '取消', style: 'cancel' },
        {
          text: '添加',
          onPress: async (value?: string) => {
            const input = value ?? '';
            const error = await addTitleFilterRule(input);
            if (error) {
              Alert.alert('无法添加', error, [
                { text: '取消', style: 'cancel' },
                { text: '重新编辑', onPress: () => promptAddTitleRule(input) },
              ]);
              return;
            }
            void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
            toastSuccess('已添加屏蔽规则');
          },
        },
      ],
      'plain-text',
      defaultValue,
    );
  };

  const handleRemoveTitleRule = async (pattern: string) => {
    void Haptics.selectionAsync();
    await removeTitleFilterRule(pattern);
    toastSuccess('已删除屏蔽规则');
  };

  const hasAny = blockedUsers.length > 0 || hiddenTopics.length > 0 || hiddenReplyIds.length > 0;

  const handleClearAll = () => {
    Alert.alert('清空全部屏蔽记录', '确定解除所有已屏蔽用户、已隐藏主题和回复吗？', [
      { text: '取消', style: 'cancel' },
      {
        text: '确认清空',
        style: 'destructive',
        onPress: async () => {
          void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
          await clearAllModeration();
          toastSuccess('已清空全部屏蔽记录');
        },
      },
    ]);
  };

  const handleUnblock = async (username: string) => {
    void Haptics.selectionAsync();
    await unblockUser(username);
    toastSuccess(`已取消屏蔽 @${username}`);
  };

  const handleUnhideTopic = async (topicId: number) => {
    void Haptics.selectionAsync();
    await unhideTopic(topicId);
    toastSuccess('已恢复显示该主题');
  };

  return (
    <SafeScreen>
      <Stack.Screen options={getIosNativeFormScreenOptions('屏蔽管理', colors.isDark)} />
      <Host style={styles.host} colorScheme={colors.isDark ? 'dark' : 'light'}>
        <Form modifiers={[tint(colors.brand)]}>
          <Section
            title={`标题屏蔽规则 (${titleFilterRules.length})`}
            footer={
              <Text
                modifiers={[
                  font({ textStyle: 'footnote' }),
                  foregroundStyle({ type: 'hierarchical', style: 'secondary' }),
                ]}
              >
                标题匹配任一规则的主题不会出现在首页、节点、热议、搜索和小组件中。规则仅对当前账号生效，无效的正则会被跳过。
              </Text>
            }
          >
            {titleFilterRules.map((rule) => {
              const invalid = invalidPatternSet.has(rule.pattern);
              return (
                <SwipeActions key={rule.pattern}>
                  <HStack spacing={12}>
                    <SettingsIcon
                      systemName={invalid ? 'exclamationmark.triangle.fill' : 'text.badge.xmark'}
                      color={invalid ? 'yellow' : 'purple'}
                    />
                    <VStack alignment="leading" spacing={2}>
                      <Text
                        modifiers={[
                          font({ design: 'monospaced' }),
                          foregroundStyle({ type: 'hierarchical', style: 'primary' }),
                          lineLimit(2),
                        ]}
                      >
                        {rule.pattern}
                      </Text>
                      {invalid ? (
                        <Text
                          modifiers={[font({ textStyle: 'caption' }), foregroundStyle('#FF9500')]}
                        >
                          正则无效，已跳过
                        </Text>
                      ) : null}
                    </VStack>
                    <Spacer />
                  </HStack>
                  <SwipeActions.Actions edge="trailing">
                    <Button
                      role="destructive"
                      label="删除"
                      onPress={() => void handleRemoveTitleRule(rule.pattern)}
                    />
                  </SwipeActions.Actions>
                </SwipeActions>
              );
            })}
            <Button onPress={() => promptAddTitleRule()}>
              <HStack spacing={12}>
                <SettingsIcon systemName="plus" color="green" />
                <Text>添加规则…</Text>
                <Spacer />
              </HStack>
            </Button>
          </Section>

          <Section
            title={`本地用户备注与标签 (${userTags.length})`}
            footer={
              <Text
                modifiers={[
                  font({ textStyle: 'footnote' }),
                  foregroundStyle({ type: 'hierarchical', style: 'secondary' }),
                ]}
              >
                在帖子详情点击楼层头像或用户主页右上角标签按钮即可添加备注标签。标签仅保存在本机，不会上传任何服务器。
              </Text>
            }
          >
            {userTags.length === 0 ? (
              <HStack spacing={12}>
                <SettingsIcon systemName="tag.fill" color="blue" />
                <Text modifiers={[foregroundStyle({ type: 'hierarchical', style: 'secondary' })]}>
                  暂无已标记用户
                </Text>
                <Spacer />
              </HStack>
            ) : (
              userTags.map((entry) => {
                const preset = getUserTagColorPreset(entry.color);
                const hex = colors.isDark ? preset.darkHex : preset.hex;
                return (
                  <SwipeActions key={entry.username.toLowerCase()}>
                    <Button
                      onPress={() =>
                        openMemberQuickCard({
                          username: entry.username,
                          uid: entry.uid,
                          focusTagEditor: true,
                        })
                      }
                    >
                      <HStack spacing={12}>
                        <SettingsIcon systemName="tag.fill" color="blue" />
                        <VStack alignment="leading" spacing={2}>
                          <HStack spacing={6}>
                            <Text
                              modifiers={[
                                font({ weight: 'semibold' }),
                                foregroundStyle({ type: 'hierarchical', style: 'primary' }),
                              ]}
                            >
                              {`@${entry.username}`}
                            </Text>
                            <Text
                              modifiers={[
                                font({ textStyle: 'caption', weight: 'semibold' }),
                                foregroundStyle(hex),
                              ]}
                            >
                              {`[${entry.label}]`}
                            </Text>
                          </HStack>
                          {entry.note ? (
                            <Text
                              modifiers={[
                                font({ textStyle: 'caption' }),
                                foregroundStyle({ type: 'hierarchical', style: 'secondary' }),
                                lineLimit(1),
                              ]}
                            >
                              {entry.note}
                            </Text>
                          ) : null}
                        </VStack>
                        <Spacer />
                      </HStack>
                    </Button>
                    <SwipeActions.Actions edge="trailing">
                      <Button
                        role="destructive"
                        label="删除"
                        onPress={() => {
                          void Haptics.selectionAsync();
                          removeUserTag(entry.username);
                          toastSuccess(`已移除 @${entry.username} 的标签`);
                        }}
                      />
                    </SwipeActions.Actions>
                  </SwipeActions>
                );
              })
            )}
          </Section>

          {!hasAny ? (
            <Section>
              <ContentUnavailableView
                title="暂无屏蔽记录"
                systemImage="checkmark.shield"
                description="在主题详情、回复或用户主页中，你可以随时举报不当内容或屏蔽指定用户。"
              />
            </Section>
          ) : null}
          {blockedUsers.length > 0 ? (
            <Section
              title={`已屏蔽用户 (${blockedUsers.length})`}
              footer={
                <Text
                  modifiers={[
                    font({ textStyle: 'footnote' }),
                    foregroundStyle({ type: 'hierarchical', style: 'secondary' }),
                  ]}
                >
                  向左滑动或点击右侧按钮即可解除屏蔽。
                </Text>
              }
            >
              {blockedUsers.map((item) => (
                <SwipeActions key={item.username.toLowerCase()}>
                  <HStack spacing={12}>
                    <SettingsIcon systemName="person.crop.circle.badge.xmark" color="red" />
                    <VStack alignment="leading" spacing={2}>
                      <Text
                        modifiers={[
                          font({ weight: 'semibold' }),
                          foregroundStyle({ type: 'hierarchical', style: 'primary' }),
                        ]}
                      >
                        {`@${item.username}`}
                      </Text>
                      <Text
                        modifiers={[
                          font({ textStyle: 'caption' }),
                          foregroundStyle({ type: 'hierarchical', style: 'secondary' }),
                        ]}
                      >
                        {`屏蔽于 ${formatDate(Math.floor(item.blockedAt / 1000))}`}
                      </Text>
                    </VStack>
                    <Spacer />
                    <Button label="解除" onPress={() => void handleUnblock(item.username)} />
                  </HStack>
                  <SwipeActions.Actions edge="trailing">
                    <Button
                      role="destructive"
                      label="解除屏蔽"
                      onPress={() => void handleUnblock(item.username)}
                    />
                  </SwipeActions.Actions>
                </SwipeActions>
              ))}
            </Section>
          ) : null}

          {hiddenTopics.length > 0 ? (
            <Section title={`已隐藏主题 (${hiddenTopics.length})`}>
              {hiddenTopics.map((item) => (
                <SwipeActions key={item.id}>
                  <HStack spacing={12}>
                    <SettingsIcon systemName="eye.slash.fill" color="orange" />
                    <VStack alignment="leading" spacing={2}>
                      <Text
                        modifiers={[
                          foregroundStyle({ type: 'hierarchical', style: 'primary' }),
                          lineLimit(2),
                        ]}
                      >
                        {item.title || `主题 #${item.id}`}
                      </Text>
                      <Text
                        modifiers={[
                          font({ textStyle: 'caption' }),
                          foregroundStyle({ type: 'hierarchical', style: 'secondary' }),
                        ]}
                      >
                        {`#${item.id} · 隐藏于 ${formatDate(Math.floor(item.hiddenAt / 1000))}`}
                      </Text>
                    </VStack>
                    <Spacer />
                    <Button label="恢复" onPress={() => void handleUnhideTopic(item.id)} />
                  </HStack>
                  <SwipeActions.Actions edge="trailing">
                    <Button label="恢复显示" onPress={() => void handleUnhideTopic(item.id)} />
                  </SwipeActions.Actions>
                </SwipeActions>
              ))}
            </Section>
          ) : null}

          {hiddenReplyIds.length > 0 ? (
            <Section title="已隐藏回复">
              <HStack spacing={12}>
                <SettingsIcon
                  systemName="bubble.left.and.exclamationmark.bubble.right.fill"
                  color="gray"
                />
                <Text modifiers={[foregroundStyle({ type: 'hierarchical', style: 'secondary' })]}>
                  {`已隐藏 ${hiddenReplyIds.length} 条已举报回复`}
                </Text>
                <Spacer />
              </HStack>
            </Section>
          ) : null}

          {hasAny ? (
            <Section>
              <Button role="destructive" onPress={handleClearAll}>
                <HStack spacing={12}>
                  <SettingsIcon systemName="trash.fill" color="red" />
                  <Text modifiers={[foregroundStyle('#FF3B30')]}>清空全部屏蔽记录</Text>
                  <Spacer />
                </HStack>
              </Button>
            </Section>
          ) : null}
        </Form>
      </Host>
    </SafeScreen>
  );
}

const styles = StyleSheet.create({
  host: {
    flex: 1,
  },
});
