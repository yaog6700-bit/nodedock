import Ionicons from '@react-native-vector-icons/ionicons';
import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { members } from '@/api';
import { fetchMemberProfileDetail, memberAvatarUrl } from '@/api/account';
import { AvatarImage } from '@/components/AvatarImage';
import { ClientIconBadge } from '@/components/ClientIconBadge';
import { ProBadge } from '@/components/ProBadge';
import { RoleBadges } from '@/components/RoleBadges';
import { useAuth } from '@/store/AuthProvider';
import { useRecordedClientBadgeUser } from '@/store/clientBadgeStore';
import { useDevicePrefs } from '@/store/devicePrefs';
import { formatJoinDays, useCachedMemberMeta } from '@/store/memberMetaCache';
import {
  getUserTagColorPreset,
  removeUserTag,
  setUserTag,
  USER_TAG_COLOR_PRESETS,
  USER_TAG_QUICK_TEMPLATES,
  useUserTag,
  type UserTagColorKey,
} from '@/store/userTagsStore';
import { useAppTheme } from '@/theme/ThemeProvider';
import { radius, spacing } from '@/theme/tokens';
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

export function MemberQuickCardHost() {
  const [target, setTarget] = useState<MemberQuickCardTarget | null>(null);

  useEffect(() => {
    const listener: Listener = (next) => setTarget(next);
    modalListeners.add(listener);
    return () => {
      modalListeners.delete(listener);
    };
  }, []);

  if (!target) {
    return null;
  }

  return <MemberQuickCardSheet target={target} onClose={() => setTarget(null)} />;
}

function MemberQuickCardSheet({
  target,
  onClose,
}: {
  target: MemberQuickCardTarget;
  onClose: () => void;
}) {
  const { colors, typography } = useAppTheme();
  const insets = useSafeAreaInsets();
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
  const [editorExpanded, setEditorExpanded] = useState(
    Boolean(target.focusTagEditor || existingTag),
  );

  useEffect(() => {
    setTagLabel(existingTag?.label ?? '');
    setTagNote(existingTag?.note ?? '');
    setTagColor(existingTag?.color ?? 'blue');
    if (existingTag || target.focusTagEditor) {
      setEditorExpanded(true);
    }
  }, [existingTag, target.focusTagEditor, target.username]);

  // 单次按需拉取当前点击的单个用户资料并写入 7 天被动缓存（绝不批量并发，避免 429）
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
  const activeColorPreset = getUserTagColorPreset(tagColor);
  const activeColorHex = colors.isDark ? activeColorPreset.darkHex : activeColorPreset.hex;

  const handleSaveTag = useCallback(() => {
    const clean = tagLabel.trim();
    if (!clean) {
      if (existingTag) {
        removeUserTag(target.username);
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        toastSuccess(`已清除 @${target.username} 的标签`);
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
    setEditorExpanded(false);
  }, [effectiveUid, existingTag, tagColor, tagLabel, tagNote, target.username]);

  const handleRemoveTag = useCallback(() => {
    removeUserTag(target.username);
    setTagLabel('');
    setTagNote('');
    void Haptics.selectionAsync();
    toastSuccess(`已移除 @${target.username} 的标签`);
  }, [target.username]);

  const handleOpenFullProfile = useCallback(() => {
    onClose();
    router.push({ pathname: '/member/[username]', params: { username: target.username } });
  }, [onClose, target.username]);

  const handleOpenDirectMessage = useCallback(() => {
    if (!effectiveUid) return;
    onClose();
    router.push({
      pathname: '/message/[uid]',
      params: { uid: String(effectiveUid), username: target.username },
    });
  }, [effectiveUid, onClose, target.username]);

  return (
    <Modal visible transparent animationType="fade" onRequestClose={onClose}>
      <KeyboardAvoidingView
        style={styles.backdrop}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} />

        <View
          style={[
            styles.sheet,
            {
              backgroundColor: colors.card,
              paddingBottom: Math.max(insets.bottom, spacing.md) + 6,
            },
          ]}
        >
          <View style={[styles.grabber, { backgroundColor: colors.divider }]} />

          <ScrollView
            bounces={false}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
            contentContainerStyle={styles.sheetContent}
          >
            {/* 1. 用户头部摘要 */}
            <View style={styles.headerRow}>
              <AvatarImage
                uri={avatarUri}
                style={[styles.avatar, { backgroundColor: colors.surface2 }]}
                iconSize={22}
              />
              <View style={styles.headerMeta}>
                <View style={styles.nameRow}>
                  <Text
                    style={[typography.navTitle, { color: colors.textPrimary }]}
                    numberOfLines={1}
                  >
                    {target.username}
                  </Text>
                  {target.isPro ? <ProBadge /> : null}
                  <RoleBadges badges={target.badges} skipPro={Boolean(target.isPro)} />
                  {isNodeDockUser ? <ClientIconBadge size={17} /> : null}
                </View>
                <View style={styles.subMetaRow}>
                  {effectiveUid ? (
                    <Text style={[typography.metadata, { color: colors.textSecondary }]}>
                      {`UID #${effectiveUid}`}
                    </Text>
                  ) : null}
                  {joinDateText ? (
                    <Text style={[typography.metadata, { color: colors.textTertiary }]}>
                      {`${effectiveUid ? ' · ' : ''}${joinDateText} 加入`}
                    </Text>
                  ) : null}
                  {loadingInfo ? (
                    <ActivityIndicator
                      size="small"
                      color={colors.brand}
                      style={{ marginLeft: 6, transform: [{ scale: 0.78 }] }}
                    />
                  ) : null}
                </View>
              </View>

              <Pressable
                hitSlop={10}
                onPress={onClose}
                style={({ pressed }) => [
                  styles.closeBtn,
                  { backgroundColor: colors.surface2, opacity: pressed ? 0.65 : 1 },
                ]}
              >
                <Ionicons name="close" size={17} color={colors.textSecondary} />
              </Pressable>
            </View>

            {cachedMeta?.bio ? (
              <Text
                style={[typography.metadata, styles.bioText, { color: colors.textSecondary }]}
                numberOfLines={2}
              >
                {cachedMeta.bio}
              </Text>
            ) : null}

            {/* 2. 可信度核心指标卡（等级 / 注册天数 / 鸡腿 / 主题与回复） */}
            <View
              style={[
                styles.statsGrid,
                { backgroundColor: colors.surface2, borderColor: colors.divider },
              ]}
            >
              <View style={styles.statCell}>
                <Text style={[styles.statValue, { color: colors.textPrimary }]}>
                  {cachedMeta?.rank !== undefined ? `Lv.${cachedMeta.rank}` : '—'}
                </Text>
                <Text style={[styles.statLabel, { color: colors.textTertiary }]}>等级</Text>
              </View>

              <View style={[styles.statDivider, { backgroundColor: colors.divider }]} />

              <View style={styles.statCell}>
                <Text style={[styles.statValue, { color: colors.textPrimary }]}>
                  {joinDaysText ?? '—'}
                </Text>
                <Text style={[styles.statLabel, { color: colors.textTertiary }]}>注册天数</Text>
              </View>

              <View style={[styles.statDivider, { backgroundColor: colors.divider }]} />

              <View style={styles.statCell}>
                <Text style={[styles.statValue, { color: colors.textPrimary }]}>
                  {cachedMeta?.coin !== undefined ? String(cachedMeta.coin) : '—'}
                </Text>
                <Text style={[styles.statLabel, { color: colors.textTertiary }]}>鸡腿</Text>
              </View>

              {cachedMeta?.nPost !== undefined || cachedMeta?.nComment !== undefined ? (
                <>
                  <View style={[styles.statDivider, { backgroundColor: colors.divider }]} />
                  <View style={styles.statCell}>
                    <Text style={[styles.statValue, { color: colors.textPrimary }]}>
                      {`${cachedMeta?.nPost ?? 0}/${cachedMeta?.nComment ?? 0}`}
                    </Text>
                    <Text style={[styles.statLabel, { color: colors.textTertiary }]}>帖/评</Text>
                  </View>
                </>
              ) : null}
            </View>

            {/* 3. 本地自定义标签与备注区域 */}
            <View
              style={[
                styles.tagSection,
                { backgroundColor: colors.surface2, borderColor: colors.divider },
              ]}
            >
              <Pressable
                onPress={() => {
                  void Haptics.selectionAsync();
                  setEditorExpanded((prev) => !prev);
                }}
                style={styles.tagHeaderRow}
              >
                <View style={styles.tagHeaderLeft}>
                  <Ionicons name="pricetag-outline" size={15} color={activeColorHex} />
                  <Text style={[typography.body, { color: colors.textPrimary, fontWeight: '600' }]}>
                    本地用户标签
                  </Text>
                  {existingTag ? (
                    <View
                      style={[
                        styles.inlineTagPreview,
                        {
                          backgroundColor: `${activeColorHex}20`,
                          borderColor: `${activeColorHex}50`,
                        },
                      ]}
                    >
                      <Text style={[styles.inlineTagPreviewText, { color: activeColorHex }]}>
                        {existingTag.label}
                      </Text>
                    </View>
                  ) : null}
                </View>
                <Text style={[typography.metadata, { color: colors.brand, fontWeight: '600' }]}>
                  {editorExpanded ? '收起' : existingTag ? '编辑' : '添加备注'}
                </Text>
              </Pressable>

              {!editorExpanded && existingTag?.note ? (
                <Text
                  style={[typography.metadata, { color: colors.textSecondary, marginTop: 4 }]}
                  numberOfLines={3}
                >
                  {`备注：${existingTag.note}`}
                </Text>
              ) : null}

              {editorExpanded ? (
                <View style={styles.tagEditorBody}>
                  {/* 快捷预设模板 */}
                  <View style={styles.quickPresetWrap}>
                    {USER_TAG_QUICK_TEMPLATES.map((tpl) => {
                      const preset = getUserTagColorPreset(tpl.color);
                      const hex = colors.isDark ? preset.darkHex : preset.hex;
                      const selected = tagLabel.trim() === tpl.label && tagColor === tpl.color;
                      return (
                        <Pressable
                          key={tpl.label}
                          onPress={() => {
                            void Haptics.selectionAsync();
                            setTagLabel(tpl.label);
                            setTagColor(tpl.color);
                          }}
                          style={[
                            styles.quickPresetChip,
                            {
                              backgroundColor: selected ? `${hex}28` : colors.card,
                              borderColor: selected ? hex : colors.divider,
                            },
                          ]}
                        >
                          <Text
                            style={[
                              styles.quickPresetText,
                              { color: selected ? hex : colors.textSecondary },
                            ]}
                          >
                            {tpl.label}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>

                  <TextInput
                    value={tagLabel}
                    onChangeText={setTagLabel}
                    placeholder="输入简短标签（最多 16 字，显示在楼层昵称旁）"
                    placeholderTextColor={colors.textTertiary}
                    maxLength={16}
                    returnKeyType="done"
                    style={[
                      styles.tagInput,
                      {
                        backgroundColor: colors.card,
                        borderColor: colors.divider,
                        color: colors.textPrimary,
                      },
                    ]}
                  />

                  <TextInput
                    value={tagNote}
                    onChangeText={setTagNote}
                    placeholder="补充私密备注说明（选填，仅自己在此卡片可见）"
                    placeholderTextColor={colors.textTertiary}
                    maxLength={120}
                    style={[
                      styles.tagInput,
                      {
                        backgroundColor: colors.card,
                        borderColor: colors.divider,
                        color: colors.textPrimary,
                      },
                    ]}
                  />

                  {/* 6 色圆点选择器 + 保存/清除 */}
                  <View style={styles.colorAndSaveRow}>
                    <View style={styles.colorDotsRow}>
                      {USER_TAG_COLOR_PRESETS.map((preset) => {
                        const dotHex = colors.isDark ? preset.darkHex : preset.hex;
                        const active = tagColor === preset.key;
                        return (
                          <Pressable
                            key={preset.key}
                            hitSlop={6}
                            accessibilityLabel={preset.label}
                            onPress={() => {
                              void Haptics.selectionAsync();
                              setTagColor(preset.key);
                            }}
                            style={[
                              styles.colorDotOuter,
                              active && { borderColor: dotHex, borderWidth: 2 },
                            ]}
                          >
                            <View style={[styles.colorDotInner, { backgroundColor: dotHex }]} />
                          </Pressable>
                        );
                      })}
                    </View>

                    <View style={styles.saveActionsRow}>
                      {existingTag ? (
                        <Pressable
                          onPress={handleRemoveTag}
                          style={({ pressed }) => [
                            styles.clearTagBtn,
                            { opacity: pressed ? 0.6 : 1 },
                          ]}
                        >
                          <Text style={[typography.metadata, { color: colors.alert }]}>清除</Text>
                        </Pressable>
                      ) : null}

                      <Pressable
                        onPress={handleSaveTag}
                        style={({ pressed }) => [
                          styles.saveTagBtn,
                          {
                            backgroundColor: colors.brand,
                            opacity: pressed ? 0.78 : 1,
                          },
                        ]}
                      >
                        <Text style={styles.saveTagBtnText}>保存</Text>
                      </Pressable>
                    </View>
                  </View>
                </View>
              ) : null}
            </View>

            {/* 4. 底部跳转操作栏 */}
            <View style={styles.bottomActionsRow}>
              <Pressable
                onPress={handleOpenFullProfile}
                style={({ pressed }) => [
                  styles.primaryActionBtn,
                  {
                    backgroundColor: colors.brand,
                    opacity: pressed ? 0.82 : 1,
                  },
                ]}
              >
                <Ionicons name="person-outline" size={16} color="#FFFFFF" />
                <Text style={styles.primaryActionText}>查看完整个人主页</Text>
              </Pressable>

              {isAuthenticated && effectiveUid && !isSelf ? (
                <Pressable
                  onPress={handleOpenDirectMessage}
                  style={({ pressed }) => [
                    styles.secondaryActionBtn,
                    {
                      backgroundColor: colors.surface2,
                      borderColor: colors.divider,
                      opacity: pressed ? 0.72 : 1,
                    },
                  ]}
                >
                  <Ionicons name="paper-plane-outline" size={16} color={colors.textPrimary} />
                  <Text style={[styles.secondaryActionText, { color: colors.textPrimary }]}>
                    私信
                  </Text>
                </Pressable>
              ) : null}
            </View>
          </ScrollView>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.38)',
    justifyContent: 'flex-end',
  },
  sheet: {
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderCurve: 'continuous',
    maxHeight: '86%',
  },
  grabber: {
    alignSelf: 'center',
    width: 38,
    height: 5,
    borderRadius: 2.5,
    marginTop: 9,
    marginBottom: 4,
  },
  sheetContent: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.sm,
    paddingBottom: spacing.sm,
    gap: 12,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  avatar: {
    width: 50,
    height: 50,
    borderRadius: 25,
  },
  headerMeta: {
    flex: 1,
    gap: 3,
  },
  nameRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
  },
  subMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  closeBtn: {
    width: 30,
    height: 30,
    borderRadius: 15,
    alignItems: 'center',
    justifyContent: 'center',
  },
  bioText: {
    lineHeight: 18,
  },
  statsGrid: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: radius.card,
    borderCurve: 'continuous',
    borderWidth: StyleSheet.hairlineWidth,
    paddingVertical: 11,
    paddingHorizontal: 8,
  },
  statCell: {
    flex: 1,
    alignItems: 'center',
    gap: 3,
  },
  statDivider: {
    width: StyleSheet.hairlineWidth,
    height: 26,
  },
  statValue: {
    fontSize: 15,
    fontWeight: '700',
  },
  statLabel: {
    fontSize: 11,
    fontWeight: '500',
  },
  tagSection: {
    borderRadius: radius.card,
    borderCurve: 'continuous',
    borderWidth: StyleSheet.hairlineWidth,
    padding: 12,
  },
  tagHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  tagHeaderLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flex: 1,
  },
  inlineTagPreview: {
    paddingHorizontal: 6,
    paddingVertical: 1.5,
    borderRadius: 5,
    borderWidth: StyleSheet.hairlineWidth,
  },
  inlineTagPreviewText: {
    fontSize: 11,
    fontWeight: '700',
  },
  tagEditorBody: {
    marginTop: 10,
    gap: 8,
  },
  quickPresetWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  quickPresetChip: {
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
  },
  quickPresetText: {
    fontSize: 11.5,
    fontWeight: '600',
  },
  tagInput: {
    height: 36,
    borderRadius: 9,
    borderCurve: 'continuous',
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 10,
    fontSize: 13.5,
  },
  colorAndSaveRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 2,
  },
  colorDotsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
  },
  colorDotOuter: {
    width: 24,
    height: 24,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  colorDotInner: {
    width: 16,
    height: 16,
    borderRadius: 8,
  },
  saveActionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  clearTagBtn: {
    paddingHorizontal: 6,
    paddingVertical: 5,
  },
  saveTagBtn: {
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: radius.pill,
  },
  saveTagBtnText: {
    color: '#FFFFFF',
    fontSize: 12.5,
    fontWeight: '600',
  },
  bottomActionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginTop: 2,
  },
  primaryActionBtn: {
    flex: 1,
    height: 44,
    borderRadius: 13,
    borderCurve: 'continuous',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  primaryActionText: {
    color: '#FFFFFF',
    fontSize: 14.5,
    fontWeight: '600',
  },
  secondaryActionBtn: {
    height: 44,
    paddingHorizontal: 16,
    borderRadius: 13,
    borderCurve: 'continuous',
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
  },
  secondaryActionText: {
    fontSize: 14,
    fontWeight: '600',
  },
});
