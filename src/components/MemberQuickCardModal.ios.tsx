import {
  BottomSheet,
  Button,
  Form,
  HStack,
  Host,
  Image,
  LabeledContent,
  Menu,
  NavigationStack,
  Picker,
  RNHostView,
  Section,
  Spacer,
  Text,
  TextField,
  Toolbar,
  ToolbarItem,
  VStack,
  type TextFieldRef,
} from '@expo/ui/swift-ui';
import {
  autocorrectionDisabled,
  disabled,
  font,
  foregroundStyle,
  lineLimit,
  navigationBarTitleDisplayMode,
  navigationTitle,
  pickerStyle,
  presentationDetents,
  presentationDragIndicator,
  tag,
  tint,
} from '@expo/ui/swift-ui/modifiers';
import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { members } from '@/api';
import { fetchMemberProfileDetail, memberAvatarUrl } from '@/api/account';
import { AvatarImage } from '@/components/AvatarImage';
import { ClientIconBadge } from '@/components/ClientIconBadge';
import { ProBadge } from '@/components/ProBadge';
import { RoleBadges } from '@/components/RoleBadges';
import {
  IOS_SETTINGS_COLORS,
  SettingsIcon,
  SettingsIconTitle,
  SettingsLinkRow,
} from '@/components/settings/SettingsRows';
import { useAuth } from '@/store/AuthProvider';
import { useRecordedClientBadgeUser } from '@/store/clientBadgeStore';
import { useDevicePrefs } from '@/store/devicePrefs';
import { formatJoinDays, useCachedMemberMeta } from '@/store/memberMetaCache';
import {
  removeUserTag,
  setUserTag,
  USER_TAG_COLOR_PRESETS,
  USER_TAG_QUICK_TEMPLATES,
  useUserTag,
  type UserTagColorKey,
} from '@/store/userTagsStore';
import { useAppTheme } from '@/theme/ThemeProvider';
import { formatDate } from '@/utils/format';
import { toastSuccess } from '@/utils/toast';

export interface MemberQuickCardTarget {
  username: string;
  uid?: number;
  avatar?: string;
  badges?: string[];
  isPro?: boolean;
  /** 打开后自动展开或聚焦备注标签编辑 */
  focusTagEditor?: boolean;
}

type Listener = (target: MemberQuickCardTarget | null) => void;
const modalListeners = new Set<Listener>();

export function openMemberQuickCard(target: MemberQuickCardTarget): void {
  if (!target.username?.trim()) return;
  void Haptics.selectionAsync();
  for (const listener of modalListeners) {
    listener(target);
  }
}

export function closeMemberQuickCard(): void {
  for (const listener of modalListeners) {
    listener(null);
  }
}

function useDelayedSheetMount(visible: boolean, unmountDelayMs = 420): boolean {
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

export function MemberQuickCardHost() {
  const [state, setState] = useState<{
    visible: boolean;
    target: MemberQuickCardTarget | null;
    sessionId: number;
  }>({
    visible: false,
    target: null,
    sessionId: 0,
  });

  useEffect(() => {
    const listener: Listener = (next) => {
      if (next) {
        setState((prev) => ({
          visible: true,
          target: next,
          sessionId: prev.sessionId + 1,
        }));
      } else {
        setState((prev) => ({ ...prev, visible: false }));
      }
    };
    modalListeners.add(listener);
    return () => {
      modalListeners.delete(listener);
    };
  }, []);

  const shouldMount = useDelayedSheetMount(state.visible);
  if (!shouldMount || !state.target) {
    return null;
  }

  return (
    <MemberQuickCardNativeSheet
      key={state.sessionId}
      visible={state.visible}
      target={state.target}
      onClose={() => setState((prev) => ({ ...prev, visible: false }))}
    />
  );
}

function MemberQuickCardNativeSheet({
  visible,
  target,
  onClose,
}: {
  visible: boolean;
  target: MemberQuickCardTarget;
  onClose: () => void;
}) {
  const { colors } = useAppTheme();
  const { isAuthenticated, webSession } = useAuth();
  const { clientBadgeStamp } = useDevicePrefs();
  const recordedClientUser = useRecordedClientBadgeUser(target.username);
  const isNodeDockUser = Boolean(
    recordedClientUser ||
    (clientBadgeStamp &&
      webSession?.username &&
      target.username.trim().toLowerCase() === webSession.username.trim().toLowerCase()),
  );
  const cachedMeta = useCachedMemberMeta(target.username);
  const existingTag = useUserTag(target.username);

  const [loadingInfo, setLoadingInfo] = useState(false);
  const [resolvedUid, setResolvedUid] = useState<number | undefined>(target.uid ?? cachedMeta?.uid);
  const [tagLabel, setTagLabel] = useState(existingTag?.label ?? '');
  const [tagNote, setTagNote] = useState(existingTag?.note ?? '');
  const [tagColor, setTagColor] = useState<UserTagColorKey>(existingTag?.color ?? 'blue');

  const labelFieldRef = useRef<TextFieldRef>(null);
  const noteFieldRef = useRef<TextFieldRef>(null);

  useEffect(() => {
    const nextLabel = existingTag?.label ?? '';
    const nextNote = existingTag?.note ?? '';
    setTagLabel(nextLabel);
    setTagNote(nextNote);
    setTagColor(existingTag?.color ?? 'blue');
    void labelFieldRef.current?.setText(nextLabel);
    void noteFieldRef.current?.setText(nextNote);
    if (target.focusTagEditor) {
      const t = setTimeout(() => {
        void labelFieldRef.current?.focus();
      }, 280);
      return () => clearTimeout(t);
    }
  }, [existingTag, target.focusTagEditor, target.username]);

  // 单次按需拉取当前点击的单个用户资料并写入 7 天被动缓存（不批量并发，避免 429）
  useEffect(() => {
    let active = true;
    const knownUid = target.uid ?? cachedMeta?.uid;
    const isFresh = cachedMeta && Date.now() - cachedMeta.updatedAt < 10 * 60 * 1000;
    if (isFresh && cachedMeta.rank !== undefined && cachedMeta.created !== undefined) {
      return;
    }

    setLoadingInfo(true);
    (async () => {
      try {
        if (knownUid && knownUid > 0) {
          const detail = await fetchMemberProfileDetail(knownUid);
          if (active) setResolvedUid(detail.uid);
        } else {
          const member = await members.get(target.username);
          if (active && member.id > 0) {
            setResolvedUid(member.id);
          }
        }
      } catch {
        // 离线或受限时静默保留已有缓存展示
      } finally {
        if (active) {
          setLoadingInfo(false);
        }
      }
    })();

    return () => {
      active = false;
    };
  }, [cachedMeta, target.uid, target.username]);

  const effectiveUid = resolvedUid ?? target.uid ?? cachedMeta?.uid;
  const avatarUri =
    target.avatar ?? (effectiveUid && effectiveUid > 0 ? memberAvatarUrl(effectiveUid) : undefined);
  const isSelf =
    Boolean(webSession?.username) &&
    webSession!.username.toLowerCase() === target.username.toLowerCase();

  const joinDaysText = formatJoinDays(cachedMeta?.created);
  const joinDateText =
    cachedMeta?.created && cachedMeta.created > 0 ? formatDate(cachedMeta.created) : null;

  const handleApplyQuickTemplate = (tplLabel: string, tplColor: UserTagColorKey) => {
    void Haptics.selectionAsync();
    setTagLabel(tplLabel);
    setTagColor(tplColor);
    void labelFieldRef.current?.setText(tplLabel);
  };

  const handleSaveTag = useCallback(() => {
    const clean = tagLabel.trim();
    if (!clean) {
      if (existingTag) {
        removeUserTag(target.username);
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        toastSuccess(`已清除 @${target.username} 的标签`);
        onClose();
      }
      return;
    }
    setUserTag({
      username: target.username,
      uid: effectiveUid,
      label: clean,
      note: tagNote,
      color: tagColor,
    });
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    toastSuccess(`已保存 @${target.username} 的标签`);
    onClose();
  }, [effectiveUid, existingTag, onClose, tagColor, tagLabel, tagNote, target.username]);

  const handleRemoveTag = useCallback(() => {
    removeUserTag(target.username);
    setTagLabel('');
    setTagNote('');
    void labelFieldRef.current?.clear();
    void noteFieldRef.current?.clear();
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    toastSuccess(`已移除 @${target.username} 的标签`);
    onClose();
  }, [onClose, target.username]);

  const handleOpenFullProfile = useCallback(() => {
    onClose();
    setTimeout(() => {
      router.push({ pathname: '/member/[username]', params: { username: target.username } });
    }, 240);
  }, [onClose, target.username]);

  const handleOpenDirectMessage = useCallback(() => {
    if (!effectiveUid) return;
    onClose();
    setTimeout(() => {
      router.push({
        pathname: '/message/[uid]',
        params: { uid: String(effectiveUid), username: target.username },
      });
    }, 240);
  }, [effectiveUid, onClose, target.username]);

  const subtitleParts: string[] = [];
  if (effectiveUid) subtitleParts.push(`UID #${effectiveUid}`);
  if (joinDateText) subtitleParts.push(`${joinDateText} 加入`);
  if (loadingInfo) subtitleParts.push('同步资料中…');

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
            presentationDetents(['medium', 'large']),
            presentationDragIndicator('visible'),
            tint(colors.brand),
          ]}
        >
          <Toolbar>
            <Form
              modifiers={[
                navigationTitle(`@${target.username}`),
                navigationBarTitleDisplayMode('inline'),
              ]}
            >
              {/* 1. 用户头部摘要与信誉数据 */}
              <Section>
                <Button onPress={handleOpenFullProfile}>
                  <HStack spacing={12}>
                    <RNHostView matchContents>
                      <AvatarImage
                        uri={avatarUri}
                        style={[styles.avatar, { backgroundColor: colors.surface2 }]}
                        iconSize={22}
                      />
                    </RNHostView>
                    <VStack alignment="leading" spacing={3}>
                      <HStack spacing={6}>
                        <Text
                          modifiers={[
                            font({ textStyle: 'headline' }),
                            foregroundStyle({ type: 'hierarchical', style: 'primary' }),
                            lineLimit(1),
                          ]}
                        >
                          {target.username}
                        </Text>
                        {target.isPro ||
                        (target.badges && target.badges.length > 0) ||
                        isNodeDockUser ? (
                          <RNHostView matchContents>
                            <View style={styles.badgesInline}>
                              {target.isPro ? <ProBadge /> : null}
                              <RoleBadges badges={target.badges} skipPro={Boolean(target.isPro)} />
                              {isNodeDockUser ? <ClientIconBadge size={16} /> : null}
                            </View>
                          </RNHostView>
                        ) : null}
                      </HStack>

                      {subtitleParts.length > 0 ? (
                        <Text
                          modifiers={[
                            font({ textStyle: 'caption' }),
                            foregroundStyle({ type: 'hierarchical', style: 'secondary' }),
                          ]}
                        >
                          {subtitleParts.join(' · ')}
                        </Text>
                      ) : null}

                      {cachedMeta?.bio ? (
                        <Text
                          modifiers={[
                            font({ textStyle: 'caption' }),
                            foregroundStyle({ type: 'hierarchical', style: 'secondary' }),
                            lineLimit(2),
                          ]}
                        >
                          {cachedMeta.bio}
                        </Text>
                      ) : null}
                    </VStack>
                    <Spacer />
                    <Image
                      systemName="chevron.right"
                      size={13}
                      color="#8E8E93"
                      modifiers={[foregroundStyle({ type: 'hierarchical', style: 'tertiary' })]}
                    />
                  </HStack>
                </Button>

                <LabeledContent label="社区等级">
                  <Text modifiers={[font({ weight: 'semibold' })]}>
                    {cachedMeta?.rank !== undefined ? `Lv.${cachedMeta.rank}` : '—'}
                  </Text>
                </LabeledContent>

                <LabeledContent label="注册时长">
                  <Text>{joinDaysText ?? '—'}</Text>
                </LabeledContent>

                <LabeledContent label="鸡腿数量">
                  <Text>{cachedMeta?.coin !== undefined ? String(cachedMeta.coin) : '—'}</Text>
                </LabeledContent>

                {cachedMeta?.nPost !== undefined || cachedMeta?.nComment !== undefined ? (
                  <LabeledContent label="主题 / 回复">
                    <Text>{`${cachedMeta?.nPost ?? 0} 主题 · ${cachedMeta?.nComment ?? 0} 回复`}</Text>
                  </LabeledContent>
                ) : null}
              </Section>

              {/* 2. 快捷操作 */}
              <Section>
                <SettingsLinkRow
                  title="查看完整个人主页"
                  systemName="person.crop.circle.fill"
                  color="blue"
                  onPress={handleOpenFullProfile}
                />
                {!isSelf && isAuthenticated && effectiveUid ? (
                  <SettingsLinkRow
                    title="发送站内私信"
                    systemName="paperplane.fill"
                    color="indigo"
                    onPress={handleOpenDirectMessage}
                  />
                ) : null}
              </Section>

              {/* 3. 本地用户备注标签编辑 */}
              <Section
                title="本地用户标签与私密备注"
                footer={
                  <Text
                    modifiers={[
                      font({ textStyle: 'footnote' }),
                      foregroundStyle({ type: 'hierarchical', style: 'secondary' }),
                    ]}
                  >
                    标签仅保存在你的设备本地，显示在该用户的帖子与回复昵称旁，方便识别熟人与交易信誉。
                  </Text>
                }
              >
                <HStack spacing={12}>
                  <SettingsIcon systemName="tag.fill" color="teal" />
                  <TextField
                    ref={labelFieldRef}
                    maxLength={16}
                    placeholder="简短标签（如：靠谱卖家，最多 16 字）"
                    onTextChange={setTagLabel}
                    modifiers={[autocorrectionDisabled()]}
                  />
                </HStack>

                <Menu
                  label={
                    <HStack spacing={12}>
                      <SettingsIcon systemName="sparkles" color="orange" />
                      <Text modifiers={[foregroundStyle(colors.brand)]}>套用常用快捷标签…</Text>
                      <Spacer />
                    </HStack>
                  }
                >
                  {USER_TAG_QUICK_TEMPLATES.map((tpl) => (
                    <Button
                      key={tpl.label}
                      label={tpl.label}
                      onPress={() => handleApplyQuickTemplate(tpl.label, tpl.color)}
                    />
                  ))}
                </Menu>

                <Picker
                  label={
                    <SettingsIconTitle
                      title="标签颜色"
                      systemName="paintpalette.fill"
                      color="purple"
                    />
                  }
                  selection={tagColor}
                  onSelectionChange={(next: string) => {
                    void Haptics.selectionAsync();
                    setTagColor(next as UserTagColorKey);
                  }}
                  modifiers={[pickerStyle('menu')]}
                >
                  {USER_TAG_COLOR_PRESETS.map((preset) => (
                    <Text key={preset.key} modifiers={[tag(preset.key)]}>
                      {preset.label}
                    </Text>
                  ))}
                </Picker>

                <HStack spacing={12}>
                  <SettingsIcon systemName="note.text" color="gray" />
                  <TextField
                    ref={noteFieldRef}
                    axis="vertical"
                    maxLength={120}
                    placeholder="详细私密备注（选填，仅在资料卡可见）"
                    onTextChange={setTagNote}
                    modifiers={[lineLimit({ min: 2, max: 4 })]}
                  />
                </HStack>

                <Button
                  modifiers={[disabled(!tagLabel.trim() && !existingTag)]}
                  onPress={handleSaveTag}
                >
                  <HStack spacing={12}>
                    <SettingsIcon systemName="checkmark.circle.fill" color="green" />
                    <Text modifiers={[foregroundStyle(colors.brand), font({ weight: 'semibold' })]}>
                      {tagLabel.trim() ? '保存标签与备注' : '清空并移除标签'}
                    </Text>
                  </HStack>
                </Button>

                {existingTag ? (
                  <Button role="destructive" onPress={handleRemoveTag}>
                    <HStack spacing={12}>
                      <SettingsIcon systemName="trash.fill" color="red" />
                      <Text modifiers={[foregroundStyle(IOS_SETTINGS_COLORS.red)]}>
                        移除该用户标签
                      </Text>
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

const styles = StyleSheet.create({
  sheetHost: {
    position: 'absolute',
    width: 0,
    height: 0,
  },
  avatar: {
    width: 46,
    height: 46,
    borderRadius: 23,
  },
  badgesInline: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
});
