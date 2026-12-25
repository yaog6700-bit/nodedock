import { LegendList } from '@legendapp/list/react-native';
import { useQueryClient } from '@tanstack/react-query';
import * as Haptics from 'expo-haptics';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import React, { useCallback, useState } from 'react';
import { Alert } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { setFollowing, type ConnectionKind } from '@/api/account';
import { accountKeys, useConnections } from '@/api/accountHooks';
import { MemberListRow } from '@/components/account/MemberListRow';
import { EmptyState } from '@/components/EmptyState';
import { SafeScreen } from '@/components/SafeScreen';
import { SegmentedChoice } from '@/components/SegmentedChoice';
import { getIosNativeFormScreenOptions } from '@/components/settings/SettingsRows';
import { usePullToRefresh } from '@/hooks/usePullToRefresh';
import { useAuth } from '@/store/AuthProvider';
import { useAppTheme } from '@/theme/ThemeProvider';
import type { MemberListItem } from '@/utils/accountParsers';
import { showActionMenu } from '@/utils/moderationActions';
import { toastError, toastSuccess } from '@/utils/toast';

/** 我的关注 / 粉丝（接口只返回当前登录账号的名单）。 */
export default function ConnectionsScreen() {
  const { colors } = useAppTheme();
  const { hasWebSession, accountKey } = useAuth();
  const insets = useSafeAreaInsets();
  const queryClient = useQueryClient();
  const params = useLocalSearchParams<{ kind?: string }>();
  const [kind, setKind] = useState<ConnectionKind>(params.kind === 'fans' ? 'fans' : 'follow');
  const [busyUid, setBusyUid] = useState<number | null>(null);
  const { data = [], error, isLoading, isRefetching, refetch } = useConnections(kind);
  const { refreshControl } = usePullToRefresh({ onRefresh: () => refetch() });

  const openMember = useCallback((member: MemberListItem) => {
    router.push({ pathname: '/member/[username]', params: { username: member.username } });
  }, []);

  const changeFollow = useCallback(
    async (member: MemberListItem, follow: boolean) => {
      setBusyUid(member.uid);
      try {
        await setFollowing(member.uid, follow);
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        toastSuccess(follow ? `已关注 @${member.username}` : `已取消关注 @${member.username}`);
        await Promise.all([
          queryClient.invalidateQueries({
            queryKey: accountKeys.connections(accountKey, 'follow'),
          }),
          queryClient.invalidateQueries({ queryKey: accountKeys.connections(accountKey, 'fans') }),
        ]);
      } catch (err) {
        toastError('操作失败', err instanceof Error ? err.message : undefined);
      } finally {
        setBusyUid(null);
      }
    },
    [accountKey, queryClient],
  );

  const confirmUnfollow = useCallback(
    (member: MemberListItem) => {
      Alert.alert('取消关注', `确定不再关注 @${member.username} 吗？`, [
        { text: '取消', style: 'cancel' },
        { text: '取消关注', style: 'destructive', onPress: () => void changeFollow(member, false) },
      ]);
    },
    [changeFollow],
  );

  const handleLongPress = useCallback(
    (member: MemberListItem) => {
      const following = kind === 'follow' || member.followed;
      showActionMenu(`@${member.username}`, undefined, [
        { label: '查看主页', onPress: () => openMember(member) },
        following
          ? { label: '取消关注', destructive: true, onPress: () => confirmUnfollow(member) }
          : { label: '关注', onPress: () => void changeFollow(member, true) },
      ]);
    },
    [changeFollow, confirmUnfollow, kind, openMember],
  );

  if (!hasWebSession) {
    return (
      <SafeScreen>
        <Stack.Screen options={getIosNativeFormScreenOptions('关注与粉丝', colors.isDark)} />
        <EmptyState
          icon="person-circle-outline"
          title="尚未登录 NodeSeek"
          description="登录后可以查看你的关注和粉丝。"
          actionLabel="登录 NodeSeek"
          onAction={() => router.push('/web-signin')}
        />
      </SafeScreen>
    );
  }

  return (
    <SafeScreen>
      <Stack.Screen
        options={getIosNativeFormScreenOptions(
          kind === 'follow' ? '我的关注' : '我的粉丝',
          colors.isDark,
        )}
      />
      <LegendList
        data={data}
        extraData={busyUid}
        keyExtractor={(item) => String(item.uid)}
        estimatedItemSize={72}
        recycleItems
        style={{ flex: 1, backgroundColor: colors.canvas }}
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={{ paddingBottom: insets.bottom + 24 }}
        refreshControl={refreshControl}
        ListHeaderComponent={
          <SegmentedChoice
            options={[
              { key: 'follow', label: '关注' },
              { key: 'fans', label: '粉丝' },
            ]}
            selectedKey={kind}
            onSelect={(key) => setKind(key as ConnectionKind)}
          />
        }
        renderItem={({ item }) => (
          <MemberListRow
            member={item}
            onPress={openMember}
            onLongPress={handleLongPress}
            action={
              kind === 'follow'
                ? { label: '已关注', onPress: confirmUnfollow, busy: busyUid === item.uid }
                : item.followed === false
                  ? {
                      label: '回关',
                      onPress: (m) => void changeFollow(m, true),
                      busy: busyUid === item.uid,
                    }
                  : undefined
            }
          />
        )}
        ListEmptyComponent={
          isLoading || isRefetching ? (
            <EmptyState loading align="top" title="正在加载…" />
          ) : error ? (
            <EmptyState
              align="top"
              icon="cloud-offline-outline"
              title="加载失败"
              description={error instanceof Error ? error.message : '请稍后重试'}
              actionLabel="重试"
              onAction={() => void refetch()}
            />
          ) : (
            <EmptyState
              align="top"
              icon="people-outline"
              title={kind === 'follow' ? '还没有关注任何人' : '还没有粉丝'}
            />
          )
        }
      />
    </SafeScreen>
  );
}
