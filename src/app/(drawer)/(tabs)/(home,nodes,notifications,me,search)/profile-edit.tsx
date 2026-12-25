import { useQueryClient } from '@tanstack/react-query';
import * as Haptics from 'expo-haptics';
import { Image } from 'expo-image';
import * as ImagePicker from 'expo-image-picker';
import { router, Stack } from 'expo-router';
import React, { useState } from 'react';
import {
  ActivityIndicator,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';

import { useCurrentMember, type Member } from '@/api';
import { memberAvatarUrl, saveIntroduction, uploadAvatar } from '@/api/account';
import { accountKeys, useMyProfileDetail } from '@/api/accountHooks';
import { queryKeys } from '@/api/queryKeys';
import { AvatarImage } from '@/components/AvatarImage';
import { EmptyState } from '@/components/EmptyState';
import { SafeScreen } from '@/components/SafeScreen';
import { NativeProfileEditScreen } from '@/components/settings/NativeProfileEditScreen';
import { useAuth } from '@/store/AuthProvider';
import { useAppTheme } from '@/theme/ThemeProvider';
import { radius, spacing } from '@/theme/tokens';
import { nativeCommitUploadedAvatar } from '@/utils/cookieBridge';
import { clearResolvedAvatarCache } from '@/utils/nodeseekImage';
import { toastError, toastSuccess } from '@/utils/toast';

interface Draft {
  bio: string;
  signature: string;
  readme: string;
}

const BIO_MAX = 100;

/** 编辑资料：简介、签名、个人介绍（Readme）和头像。 */
export default function ProfileEditScreen() {
  if (Platform.OS === 'ios') {
    return <NativeProfileEditScreen />;
  }
  return <LegacyProfileEditScreen />;
}

function LegacyProfileEditScreen() {
  const { colors } = useAppTheme();
  const { hasWebSession, webSession, accountKey, updateSessionAvatar } = useAuth();
  const { data: currentMember } = useCurrentMember();
  const uid = webSession?.uid || currentMember?.id;
  const queryClient = useQueryClient();
  const { data: detail, error, isLoading, refetch } = useMyProfileDetail(uid);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [avatarVersion, setAvatarVersion] = useState(0);

  if (detail && draft === null) {
    setDraft({ bio: detail.bio, signature: detail.signature, readme: detail.readme });
  }

  const dirty =
    Boolean(detail && draft) &&
    (draft?.bio !== detail?.bio ||
      draft?.signature !== detail?.signature ||
      draft?.readme !== detail?.readme);

  const handleSave = async () => {
    if (!draft || !dirty || saving) return;
    setSaving(true);
    try {
      await saveIntroduction({
        bio: draft.bio.trim(),
        signature: draft.signature,
        readme: draft.readme,
      });
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      toastSuccess('资料已保存');
      await queryClient.invalidateQueries({ queryKey: accountKeys.profile(accountKey, uid ?? 0) });
      void queryClient.invalidateQueries({ queryKey: queryKeys.me() });
      router.back();
    } catch (err) {
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      toastError('保存失败', err instanceof Error ? err.message : undefined);
    } finally {
      setSaving(false);
    }
  };

  const handlePickAvatar = async () => {
    if (uploading) return;
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      allowsEditing: true,
      aspect: [1, 1],
      quality: 0.9,
    });
    const asset = result.canceled ? undefined : result.assets[0];
    if (!asset) return;
    setUploading(true);
    try {
      await uploadAvatar(asset.uri, asset.mimeType ?? 'image/png');
      await Promise.allSettled([
        Image.clearMemoryCache(),
        Image.clearDiskCache(),
        clearResolvedAvatarCache(),
      ]);
      const stamp = Date.now();
      setAvatarVersion(stamp);
      if (uid) {
        const username = webSession?.username || currentMember?.username || '';
        await nativeCommitUploadedAvatar(username, uid, asset.uri);
        await clearResolvedAvatarCache();
        const refreshedAvatar = `${memberAvatarUrl(uid)}?v=${stamp}`;
        queryClient.setQueryData<Member | undefined>(queryKeys.me(), (prev) =>
          prev ? { ...prev, avatar: refreshedAvatar } : prev,
        );
        await updateSessionAvatar(refreshedAvatar);
      }
      void queryClient.invalidateQueries({ queryKey: queryKeys.me() });
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      toastSuccess('头像已更新');
    } catch (err) {
      toastError('头像上传失败', err instanceof Error ? err.message : undefined);
    } finally {
      setUploading(false);
    }
  };

  if (!hasWebSession || !uid) {
    return (
      <SafeScreen>
        <Stack.Screen options={{ title: '编辑资料' }} />
        <EmptyState
          icon="person-circle-outline"
          title="尚未登录 NodeSeek"
          description="登录后可以修改个人资料。"
          actionLabel="登录 NodeSeek"
          onAction={() => router.push('/web-signin')}
        />
      </SafeScreen>
    );
  }

  if (error && !detail) {
    return (
      <SafeScreen>
        <Stack.Screen options={{ title: '编辑资料' }} />
        <EmptyState
          icon="cloud-offline-outline"
          title="读取资料失败"
          description={error instanceof Error ? error.message : '请稍后重试'}
          actionLabel="重试"
          onAction={() => void refetch()}
        />
      </SafeScreen>
    );
  }

  const inputStyle = [
    styles.input,
    { color: colors.textPrimary, backgroundColor: colors.card, borderColor: colors.divider },
  ];

  return (
    <SafeScreen>
      <Stack.Screen options={{ title: '编辑资料' }} />
      {Platform.OS === 'ios' ? (
        <Stack.Toolbar placement="right">
          <Stack.Toolbar.Button
            icon="checkmark"
            disabled={!dirty || saving}
            onPress={() => void handleSave()}
          >
            保存
          </Stack.Toolbar.Button>
        </Stack.Toolbar>
      ) : null}
      {isLoading || !draft ? (
        <EmptyState loading title="正在读取资料…" />
      ) : (
        <ScrollView
          style={{ backgroundColor: colors.canvas }}
          contentInsetAdjustmentBehavior="automatic"
          keyboardDismissMode="interactive"
          contentContainerStyle={styles.content}
        >
          <Pressable
            onPress={() => void handlePickAvatar()}
            style={styles.avatarWrap}
            accessibilityRole="button"
            accessibilityLabel="更换头像"
          >
            <AvatarImage
              key={avatarVersion}
              uri={`${memberAvatarUrl(uid)}${avatarVersion ? `?v=${avatarVersion}` : ''}`}
              style={[styles.avatar, { backgroundColor: colors.surface2 }]}
              iconSize={32}
            />
            {uploading ? (
              <ActivityIndicator color={colors.brand} />
            ) : (
              <Text style={[styles.link, { color: colors.link }]}>更换头像</Text>
            )}
          </Pressable>

          <Field label="简介" hint={`${draft.bio.length}/${BIO_MAX}`}>
            <TextInput
              value={draft.bio}
              onChangeText={(bio) => setDraft({ ...draft, bio: bio.slice(0, BIO_MAX) })}
              placeholder="一句话介绍自己"
              placeholderTextColor={colors.textTertiary}
              style={inputStyle}
              returnKeyType="done"
            />
          </Field>
          <Field label="签名" hint="支持 Markdown，显示在回复下方">
            <TextInput
              value={draft.signature}
              onChangeText={(signature) => setDraft({ ...draft, signature })}
              multiline
              placeholder="签名"
              placeholderTextColor={colors.textTertiary}
              style={[inputStyle, styles.multiline]}
            />
          </Field>
          <Field label="个人介绍" hint="支持 Markdown，显示在个人主页">
            <TextInput
              value={draft.readme}
              onChangeText={(readme) => setDraft({ ...draft, readme })}
              multiline
              placeholder="个人介绍（Readme）"
              placeholderTextColor={colors.textTertiary}
              style={[inputStyle, styles.multiline, styles.readme]}
            />
          </Field>

          {Platform.OS !== 'ios' ? (
            <Pressable
              onPress={() => void handleSave()}
              disabled={!dirty || saving}
              style={[styles.saveBtn, { backgroundColor: dirty ? colors.brand : colors.surface2 }]}
            >
              {saving ? (
                <ActivityIndicator color="#fff" />
              ) : (
                <Text style={[styles.saveText, { color: dirty ? '#fff' : colors.textTertiary }]}>
                  保存
                </Text>
              )}
            </Pressable>
          ) : null}
        </ScrollView>
      )}
    </SafeScreen>
  );
}

function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: React.ReactNode;
}) {
  const { colors } = useAppTheme();
  return (
    <View style={styles.field}>
      <View style={styles.fieldHeader}>
        <Text style={[styles.fieldLabel, { color: colors.textSecondary }]}>{label}</Text>
        {hint ? (
          <Text style={[styles.fieldHint, { color: colors.textTertiary }]}>{hint}</Text>
        ) : null}
      </View>
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  content: {
    padding: spacing.lg,
    gap: spacing.lg,
    paddingBottom: spacing.xxl,
  },
  avatarWrap: {
    alignItems: 'center',
    gap: spacing.sm,
  },
  avatar: {
    width: 84,
    height: 84,
    borderRadius: 42,
  },
  link: {
    fontSize: 14,
    fontWeight: '500',
  },
  field: {
    gap: 6,
  },
  fieldHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingHorizontal: 4,
  },
  fieldLabel: {
    fontSize: 13,
    fontWeight: '500',
  },
  fieldHint: {
    fontSize: 12,
  },
  input: {
    fontSize: 15.5,
    borderRadius: radius.md,
    borderCurve: 'continuous',
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: spacing.md,
    paddingVertical: 10,
  },
  multiline: {
    minHeight: 88,
    textAlignVertical: 'top',
  },
  readme: {
    minHeight: 180,
  },
  saveBtn: {
    height: 44,
    borderRadius: radius.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  saveText: {
    fontSize: 16,
    fontWeight: '600',
  },
});
