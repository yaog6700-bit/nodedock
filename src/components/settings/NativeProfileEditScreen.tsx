import {
  Button,
  ContentUnavailableView,
  Form,
  HStack,
  Host,
  Image as SwiftImage,
  RNHostView,
  Section,
  Spacer,
  Text,
  TextField,
  useNativeState,
  VStack,
} from '@expo/ui/swift-ui';
import { disabled, font, foregroundStyle, lineLimit, tint } from '@expo/ui/swift-ui/modifiers';
import { useQueryClient } from '@tanstack/react-query';
import * as Haptics from 'expo-haptics';
import { Image } from 'expo-image';
import * as ImagePicker from 'expo-image-picker';
import { router, Stack } from 'expo-router';
import React, { useEffect, useState } from 'react';
import { StyleSheet } from 'react-native';

import { useCurrentMember, type Member } from '@/api';
import {
  fetchMemberProfileDetail,
  memberAvatarUrl,
  saveIntroduction,
  uploadAvatar,
} from '@/api/account';
type MemberProfileDetail = Awaited<ReturnType<typeof fetchMemberProfileDetail>>;
import { accountKeys, useMyProfileDetail } from '@/api/accountHooks';
import { queryKeys } from '@/api/queryKeys';
import { AvatarImage } from '@/components/AvatarImage';
import { EmptyState } from '@/components/EmptyState';
import { SafeScreen } from '@/components/SafeScreen';
import { getIosNativeFormScreenOptions, SettingsIcon } from '@/components/settings/SettingsRows';
import { useAuth } from '@/store/AuthProvider';
import { useAppTheme } from '@/theme/ThemeProvider';
import { nativeCommitUploadedAvatar } from '@/utils/cookieBridge';
import { clearResolvedAvatarCache } from '@/utils/nodeseekImage';
import { toastError, toastSuccess } from '@/utils/toast';

const BIO_MAX = 100;

interface Draft {
  bio: string;
  signature: string;
  readme: string;
}

export function NativeProfileEditScreen() {
  const { colors } = useAppTheme();
  const { hasWebSession, webSession, accountKey } = useAuth();
  const { data: currentMember } = useCurrentMember();
  const uid = webSession?.uid || currentMember?.id;
  const { data: detail, error, isLoading, refetch } = useMyProfileDetail(uid);

  const screenOptions = {
    ...getIosNativeFormScreenOptions('编辑资料', colors.isDark),
    headerBackButtonDisplayMode: 'minimal' as const,
  };

  if (!hasWebSession || !uid) {
    return (
      <SafeScreen>
        <Stack.Screen options={screenOptions} />
        <Host
          style={styles.host}
          colorScheme={colors.isDark ? 'dark' : 'light'}
          modifiers={[tint(colors.brand)]}
        >
          <Form>
            <Section>
              <ContentUnavailableView
                title="尚未登录 NodeSeek"
                systemImage="person.crop.circle.badge.exclamationmark"
                description="登录后可修改头像、简介、论坛签名与个人主页介绍。"
              />
              <Button onPress={() => router.push('/web-signin')}>
                <HStack spacing={12}>
                  <SettingsIcon systemName="person.badge.key.fill" color="blue" />
                  <Text modifiers={[foregroundStyle(colors.brand)]}>去登录 NodeSeek</Text>
                </HStack>
              </Button>
            </Section>
          </Form>
        </Host>
      </SafeScreen>
    );
  }

  if (error && !detail) {
    return (
      <SafeScreen>
        <Stack.Screen options={screenOptions} />
        <Host
          style={styles.host}
          colorScheme={colors.isDark ? 'dark' : 'light'}
          modifiers={[tint(colors.brand)]}
        >
          <Form>
            <Section>
              <ContentUnavailableView
                title="读取资料失败"
                systemImage="icloud.slash"
                description={error instanceof Error ? error.message : '请稍后重试'}
              />
              <Button onPress={() => void refetch()}>
                <HStack spacing={12}>
                  <SettingsIcon systemName="arrow.clockwise" color="blue" />
                  <Text modifiers={[foregroundStyle(colors.brand)]}>重新加载</Text>
                </HStack>
              </Button>
            </Section>
          </Form>
        </Host>
      </SafeScreen>
    );
  }

  if (isLoading || !detail) {
    return (
      <SafeScreen>
        <Stack.Screen options={screenOptions} />
        <EmptyState loading title="正在读取资料…" />
      </SafeScreen>
    );
  }

  return (
    <NativeProfileEditLoadedForm
      uid={uid}
      detail={detail}
      accountKey={accountKey}
      screenOptions={screenOptions}
    />
  );
}

function NativeProfileEditLoadedForm({
  uid,
  detail,
  accountKey,
  screenOptions,
}: {
  uid: number;
  detail: MemberProfileDetail;
  accountKey: string;
  screenOptions: ReturnType<typeof getIosNativeFormScreenOptions>;
}) {
  const { colors } = useAppTheme();
  const { webSession, updateSessionAvatar } = useAuth();
  const { data: currentMember } = useCurrentMember();
  const queryClient = useQueryClient();

  const [draft, setDraft] = useState<Draft>(() => ({
    bio: detail.bio,
    signature: detail.signature,
    readme: detail.readme,
  }));
  const bioNative = useNativeState(detail.bio);
  const sigNative = useNativeState(detail.signature);
  const readmeNative = useNativeState(detail.readme);

  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [avatarVersion, setAvatarVersion] = useState(0);

  useEffect(() => {
    setDraft({
      bio: detail.bio,
      signature: detail.signature,
      readme: detail.readme,
    });
    bioNative.set(detail.bio);
    sigNative.set(detail.signature);
    readmeNative.set(detail.readme);
  }, [bioNative, detail.bio, detail.readme, detail.signature, readmeNative, sigNative]);

  const dirty =
    draft.bio !== detail.bio ||
    draft.signature !== detail.signature ||
    draft.readme !== detail.readme;

  const displayUsername = webSession?.username || currentMember?.username || `UID #${uid}`;

  const handleSave = async () => {
    if (!dirty || saving) return;
    setSaving(true);
    try {
      await saveIntroduction({
        bio: draft.bio.trim().slice(0, BIO_MAX),
        signature: draft.signature,
        readme: draft.readme,
      });
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      toastSuccess('资料已保存');
      await queryClient.invalidateQueries({ queryKey: accountKeys.profile(accountKey, uid) });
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
    void Haptics.selectionAsync();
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
      const username = webSession?.username || currentMember?.username || '';
      await nativeCommitUploadedAvatar(username, uid, asset.uri);
      await clearResolvedAvatarCache();
      const refreshedAvatar = `${memberAvatarUrl(uid)}?v=${stamp}`;
      queryClient.setQueryData<Member | undefined>(queryKeys.me(), (prev) =>
        prev ? { ...prev, avatar: refreshedAvatar } : prev,
      );
      await updateSessionAvatar(refreshedAvatar);
      void queryClient.invalidateQueries({ queryKey: queryKeys.me() });
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      toastSuccess('头像已更新');
    } catch (err) {
      toastError('头像上传失败', err instanceof Error ? err.message : undefined);
    } finally {
      setUploading(false);
    }
  };

  return (
    <SafeScreen>
      <Stack.Screen options={screenOptions} />
      <Stack.Toolbar placement="right">
        <Stack.Toolbar.Button
          variant="done"
          disabled={!dirty || saving}
          onPress={() => void handleSave()}
        >
          {saving ? '保存中' : '保存'}
        </Stack.Toolbar.Button>
      </Stack.Toolbar>

      <Host
        style={styles.host}
        colorScheme={colors.isDark ? 'dark' : 'light'}
        modifiers={[tint(colors.brand)]}
      >
        <Form>
          <Section title="头像">
            <Button modifiers={[disabled(uploading)]} onPress={() => void handlePickAvatar()}>
              <HStack spacing={14}>
                <RNHostView matchContents>
                  <AvatarImage
                    key={avatarVersion}
                    uri={`${memberAvatarUrl(uid)}${avatarVersion ? `?v=${avatarVersion}` : ''}`}
                    style={[styles.avatar, { backgroundColor: colors.surface2 }]}
                    iconSize={26}
                  />
                </RNHostView>
                <VStack alignment="leading" spacing={3}>
                  <Text
                    modifiers={[
                      font({ textStyle: 'headline' }),
                      foregroundStyle({ type: 'hierarchical', style: 'primary' }),
                    ]}
                  >
                    {displayUsername}
                  </Text>
                  <Text
                    modifiers={[font({ textStyle: 'subheadline' }), foregroundStyle(colors.brand)]}
                  >
                    {uploading ? '正在上传并刷新缓存…' : '轻点更换个人头像'}
                  </Text>
                </VStack>
                <Spacer />
                <SwiftImage systemName="photo.badge.plus" size={17} color={colors.brand} />
              </HStack>
            </Button>
          </Section>

          <Section
            title="一句话简介"
            footer={
              <Text
                modifiers={[
                  font({ textStyle: 'footnote' }),
                  foregroundStyle({ type: 'hierarchical', style: 'secondary' }),
                ]}
              >
                {`${draft.bio.length}/${BIO_MAX} 字，显示在你的用户名下方。`}
              </Text>
            }
          >
            <TextField
              text={bioNative}
              maxLength={BIO_MAX}
              placeholder="一句话介绍自己"
              onTextChange={(bio) => setDraft((prev) => ({ ...prev, bio: bio.slice(0, BIO_MAX) }))}
            />
          </Section>

          <Section
            title="论坛签名"
            footer={
              <Text
                modifiers={[
                  font({ textStyle: 'footnote' }),
                  foregroundStyle({ type: 'hierarchical', style: 'secondary' }),
                ]}
              >
                支持 Markdown 语法，显示在你的帖子回复底部。
              </Text>
            }
          >
            <TextField
              text={sigNative}
              axis="vertical"
              placeholder="输入论坛签名（支持 Markdown）"
              onTextChange={(signature) => setDraft((prev) => ({ ...prev, signature }))}
              modifiers={[lineLimit({ min: 3, max: 6 })]}
            />
          </Section>

          <Section
            title="个人主页介绍（Readme）"
            footer={
              <Text
                modifiers={[
                  font({ textStyle: 'footnote' }),
                  foregroundStyle({ type: 'hierarchical', style: 'secondary' }),
                ]}
              >
                支持完整 Markdown 语法，展示在你的个人中心主页。
              </Text>
            }
          >
            <TextField
              text={readmeNative}
              axis="vertical"
              placeholder="输入个人介绍（Readme）"
              onTextChange={(readme) => setDraft((prev) => ({ ...prev, readme }))}
              modifiers={[lineLimit({ min: 6, max: 14 })]}
            />
          </Section>
        </Form>
      </Host>
    </SafeScreen>
  );
}

const styles = StyleSheet.create({
  host: {
    flex: 1,
  },
  avatar: {
    width: 56,
    height: 56,
    borderRadius: 28,
  },
});
