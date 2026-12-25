import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import {
  DrawerContentScrollView,
  getDrawerStatusFromState,
  type DrawerContentComponentProps,
} from 'expo-router/drawer';
import React, { useEffect, useState } from 'react';
import { Alert, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useCurrentMember, useDailyCheckin, useDailyCheckinStatus, useMyBalance } from '@/api';
import { DrawerAccountHeader } from '@/components/drawer/DrawerAccountHeader';
import { DrawerBottomBar } from '@/components/drawer/DrawerBottomBar';
import { DrawerAccountSheet, DrawerAppearanceSheet } from '@/components/drawer/DrawerSheets';
import { QingboMenuRow } from '@/components/drawer/QingboMenuRow';
import { styles } from '@/components/drawer/styles';
import { openNativeSeekMailModal, useSeekMailEntry } from '@/hooks/useSeekMailEntry';
import { markDailyCheckinCompleted } from '@/services/autoCheckin';
import { triggerCheckinHolidayCelebration } from '@/services/holidayCelebration';
import { useAuth } from '@/store/AuthProvider';
import { useLuckyDrawRecords } from '@/store/luckyDrawsStore';
import { useReadLater } from '@/store/readLater';
import { useAppTheme } from '@/theme/ThemeProvider';
import { spacing } from '@/theme/tokens';
import { toastError, toastSuccess } from '@/utils/toast';
import { matchMemberForUsername } from '@/utils/memberProfilePolicy';
import { syncDailyCheckinWidget } from '@/widgets';

export function AppDrawerContent(props: DrawerContentComponentProps) {
  const { colors, themeMode, setThemeMode, viewMode, setViewMode, accentColor, setAccentColor } =
    useAppTheme();
  const { isAuthenticated, hasWebSession, webSessionExpired, webSession, accountKey, logout } =
    useAuth();
  const isDrawerOpen = getDrawerStatusFromState(props.state, 'closed') === 'open';
  const { data: rawMember } = useCurrentMember({ enabled: isDrawerOpen });
  const member = matchMemberForUsername(rawMember, webSession?.username);
  const { data: myBalance } = useMyBalance();
  const { data: checkinStatus, refetch: refetchCheckinStatus } =
    useDailyCheckinStatus(isDrawerOpen);
  const checkinMutation = useDailyCheckin();
  const [isRechecking, setIsRechecking] = useState(false);

  const [showAccountSheet, setShowAccountSheet] = useState(false);
  const [showAppearanceSheet, setShowAppearanceSheet] = useState(false);

  const insets = useSafeAreaInsets();

  const isCheckedIn = Boolean(hasWebSession && checkinStatus?.checkedIn);
  const isCheckinBusy = checkinMutation.isPending || isRechecking;

  const displayUsername = member?.username ?? webSession?.username ?? '未登录账号';
  const displayAvatar = member?.avatar ?? webSession?.avatar;
  const displayUid = member?.id ?? webSession?.uid;
  const displayBio = member?.bio?.trim() || undefined;
  const displayRank = myBalance?.rank ?? member?.rank ?? webSession?.rank;
  const displayCoin = myBalance?.coin ?? myBalance?.bronze ?? member?.coin ?? webSession?.coin;
  const displayStardust =
    myBalance?.stardust ?? myBalance?.gold ?? member?.stardust ?? webSession?.stardust;
  const unreadNotifications = isAuthenticated ? (myBalance?.unreadNotifications ?? 0) : 0;
  const readLaterCount = useReadLater().items.length;
  const luckyWaitingCount = useLuckyDrawRecords().filter((r) => r.status === 'waiting').length;
  const seekMail = useSeekMailEntry(isDrawerOpen);

  useEffect(() => {
    if (!hasWebSession || !checkinStatus) return;
    syncDailyCheckinWidget({
      status: checkinStatus.checkedIn ? 'checked_in' : 'not_checked_in',
      streakDays: checkinStatus.streakDays,
      balance: myBalance,
      username: webSession?.username,
      avatarUrl: displayAvatar,
    });
  }, [hasWebSession, checkinStatus, myBalance, webSession?.username, displayAvatar]);

  const closeAndRun = (action: () => void) => {
    props.navigation.closeDrawer();
    setTimeout(action, 90);
  };

  const performCheckin = async () => {
    try {
      const result = await checkinMutation.mutateAsync();
      if (accountKey && accountKey !== 'guest' && result.checkedIn) {
        await markDailyCheckinCompleted(accountKey, {
          alreadyCheckedIn: result.alreadyCheckedIn,
        });
      }
      syncDailyCheckinWidget({
        status: result.checkedIn ? 'checked_in' : 'not_checked_in',
        streakDays: result.streakDays,
        amount: result.amount > 0 ? result.amount : undefined,
        balance: result.balance ?? myBalance,
        username: webSession?.username,
        avatarUrl: displayAvatar,
      });

      if (result.alreadyCheckedIn) {
        const holiday = triggerCheckinHolidayCelebration();
        toastSuccess(holiday ? `${holiday.welcomeTitle} · 今日已签到` : '今日已签到', {
          message: result.streakDays ? `已连续登录 ${result.streakDays} 天` : '今日登录奖励已领取',
          iosIcon: 'checkmark.circle.fill',
        });
        return;
      }

      const parts: string[] = [];
      if (result.amount > 0) {
        parts.push(`已领取 ${result.amount} 个鸡腿`);
      }
      if (result.streakDays) {
        parts.push(`已连续登录 ${result.streakDays} 天`);
      }
      const holiday = triggerCheckinHolidayCelebration();
      toastSuccess(holiday ? holiday.checkinTitle : '签到成功', {
        message: parts.length > 0 ? parts.join(' · ') : '今日登录奖励已领取',
        iosIcon: 'checkmark.circle.fill',
      });
    } catch (err) {
      toastError('签到失败', err instanceof Error ? err.message : '请稍后重试');
    }
  };

  const handleCheckin = async () => {
    if (isCheckinBusy) return;
    void Haptics.selectionAsync();

    if (!hasWebSession || webSessionExpired) {
      Alert.alert(
        webSessionExpired ? '网页登录已过期' : '需要登录',
        webSessionExpired
          ? '当前 NodeSeek 登录会话已失效，是否前往重新登录以继续签到？'
          : '每日签到需要先登录 NodeSeek 账号，是否前往完成登录？',
        [
          { text: '取消', style: 'cancel' },
          {
            text: webSessionExpired ? '重新登录' : '前往登录',
            onPress: () => closeAndRun(() => router.push('/web-signin')),
          },
        ],
      );
      return;
    }

    if (isCheckedIn) {
      setIsRechecking(true);
      try {
        const refreshed = await refetchCheckinStatus();
        if (refreshed.data && !refreshed.data.checkedIn) {
          setIsRechecking(false);
          await performCheckin();
          return;
        }
        const streakDays = refreshed.data?.streakDays ?? checkinStatus?.streakDays;
        toastSuccess('今日已签到', {
          message: streakDays ? `已连续登录 ${streakDays} 天` : '今日登录奖励已领取',
          iosIcon: 'checkmark.circle.fill',
        });
      } finally {
        setIsRechecking(false);
      }
      return;
    }

    await performCheckin();
  };

  const handleLogout = () => {
    Alert.alert('退出登录', '确定要退出当前账号并清除本地登录态与缓存吗？', [
      { text: '取消', style: 'cancel' },
      {
        text: '退出登录',
        style: 'destructive',
        onPress: () => {
          setShowAccountSheet(false);
          props.navigation.closeDrawer();
          setTimeout(() => {
            void (async () => {
              await logout();
              toastSuccess('已退出登录');
            })();
          }, 140);
        },
      },
    ]);
  };

  const handleSwitchAccount = () => {
    Alert.alert(
      '切换 NodeSeek 账号',
      `切换账号将先退出当前账号「${displayUsername}」并清理会话 Cookie，再打开新账号登录页，确定继续吗？`,
      [
        { text: '取消', style: 'cancel' },
        {
          text: '切换账号',
          style: 'destructive',
          onPress: () => {
            setShowAccountSheet(false);
            props.navigation.closeDrawer();
            setTimeout(() => {
              void (async () => {
                await logout();
                router.push({ pathname: '/web-signin', params: { mode: 'switch' } });
              })();
            }, 140);
          },
        },
      ],
    );
  };

  const handleOpenProfileOrSignin = () => {
    void Haptics.selectionAsync();
    if (isAuthenticated) {
      closeAndRun(() => router.push('/profile'));
    } else {
      closeAndRun(() => router.push('/web-signin'));
    }
  };

  return (
    <View style={[styles.root, { backgroundColor: colors.card }]}>
      <DrawerContentScrollView
        {...props}
        showsVerticalScrollIndicator={false}
        contentContainerStyle={[
          styles.scrollContent,
          { paddingTop: Math.max(insets.top, spacing.lg) + 6 },
        ]}
      >
        <DrawerAccountHeader
          colors={colors}
          isAuthenticated={isAuthenticated}
          webSessionExpired={webSessionExpired}
          displayUsername={displayUsername}
          displayAvatar={displayAvatar}
          displayUid={displayUid}
          displayBio={displayBio}
          displayRank={displayRank}
          displayCoin={displayCoin}
          displayStardust={displayStardust}
          isCheckedIn={isCheckedIn}
          isCheckinBusy={isCheckinBusy}
          onOpenProfileOrSignin={handleOpenProfileOrSignin}
          onOpenAccountSheet={() => setShowAccountSheet(true)}
          onCheckin={() => void handleCheckin()}
          onGuestSignin={() => closeAndRun(() => router.push('/web-signin'))}
        />

        <View style={[styles.insetDivider, { backgroundColor: colors.divider }]} />

        {/* 2. Main Qingbo / X Navigation Menu Rows (`19.5pt bold` + `21pt` crisp outline icons) */}
        <View style={styles.xMenuContainer}>
          {isAuthenticated ? (
            <QingboMenuRow
              icon="person-outline"
              title="个人资料"
              onPress={handleOpenProfileOrSignin}
            />
          ) : null}
          <QingboMenuRow
            icon="list-outline"
            title="首页版块"
            onPress={() => closeAndRun(() => router.push('/edit-tabs'))}
          />
          {isAuthenticated ? (
            <QingboMenuRow
              icon="notifications-outline"
              title="消息提醒"
              badge={
                unreadNotifications > 0
                  ? unreadNotifications > 99
                    ? '99+'
                    : String(unreadNotifications)
                  : undefined
              }
              onPress={() => closeAndRun(() => router.navigate('/notifications'))}
            />
          ) : null}
          <QingboMenuRow
            icon="grid-outline"
            title="全部节点"
            onPress={() => closeAndRun(() => router.navigate('/nodes'))}
          />
          <QingboMenuRow
            icon="time-outline"
            title="浏览历史"
            onPress={() => closeAndRun(() => router.push('/history'))}
          />
          <QingboMenuRow
            icon="bookmark-outline"
            title="稍后阅读"
            badge={readLaterCount > 0 ? String(readLaterCount) : undefined}
            onPress={() => closeAndRun(() => router.push('/read-later'))}
          />
          <QingboMenuRow
            icon="eye-off-outline"
            title="内容屏蔽"
            onPress={() => closeAndRun(() => router.push('/moderation'))}
          />
          <QingboMenuRow
            icon="gift-outline"
            title="抽奖助手"
            badge={luckyWaitingCount > 0 ? String(luckyWaitingCount) : undefined}
            onPress={() => closeAndRun(() => router.push('/lucky-assistant'))}
          />
          {seekMail.supported ? (
            <QingboMenuRow
              icon="mail-outline"
              title="NodeSeek 邮箱"
              badge={seekMail.drawerBadge}
              onPress={() => closeAndRun(() => void openNativeSeekMailModal(colors.isDark))}
            />
          ) : null}
        </View>

        <View style={[styles.insetDivider, { backgroundColor: colors.divider }]} />

        <View style={styles.xMenuContainer}>
          <QingboMenuRow
            icon="settings-outline"
            title="设置"
            onPress={() => closeAndRun(() => router.navigate('/me'))}
          />
        </View>
      </DrawerContentScrollView>

      <DrawerBottomBar
        colors={colors}
        bottomInset={insets.bottom}
        viewMode={viewMode}
        onSelectViewMode={setViewMode}
        onOpenAppearanceSheet={() => setShowAppearanceSheet(true)}
      />

      <DrawerAccountSheet
        visible={showAccountSheet}
        colors={colors}
        bottomInset={insets.bottom}
        isAuthenticated={isAuthenticated}
        displayAvatar={displayAvatar}
        displayUsername={displayUsername}
        displayRank={displayRank}
        displayCoin={displayCoin}
        onClose={() => setShowAccountSheet(false)}
        onOpenProfile={() => {
          setShowAccountSheet(false);
          closeAndRun(() => router.push('/profile'));
        }}
        onOpenSignin={() => {
          setShowAccountSheet(false);
          closeAndRun(() => router.push('/web-signin'));
        }}
        onSwitchAccount={handleSwitchAccount}
        onLogout={handleLogout}
      />

      <DrawerAppearanceSheet
        visible={showAppearanceSheet}
        colors={colors}
        bottomInset={insets.bottom}
        viewMode={viewMode}
        themeMode={themeMode}
        accentColor={accentColor}
        onClose={() => setShowAppearanceSheet(false)}
        onSelectViewMode={setViewMode}
        onSelectThemeMode={setThemeMode}
        onSelectAccentColor={setAccentColor}
      />
    </View>
  );
}
