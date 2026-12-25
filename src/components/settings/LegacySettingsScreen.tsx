import Ionicons from '@react-native-vector-icons/ionicons';
import { useQueryClient } from '@tanstack/react-query';
import Constants from 'expo-constants';
import * as Haptics from 'expo-haptics';
import { router, Stack, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { Alert, Linking, Pressable, ScrollView, Text, View } from 'react-native';

import { useCurrentMember } from '@/api';
import { AvatarImage } from '@/components/AvatarImage';
import { getCurrentAppIconAsset } from '@/components/app-icon-picker';
import { SafeScreen } from '@/components/SafeScreen';
import { AppearanceSection } from '@/components/settings/legacy/AppearanceSection';
import { useHasVisitedScreen } from '@/hooks/useHasVisitedScreen';
import { NotificationsAndAboutSection } from '@/components/settings/legacy/NotificationsAndAboutSection';
import { PrivacyLockSection } from '@/components/settings/legacy/PrivacyLockSection';
import { ServicesAndCheckinSection } from '@/components/settings/legacy/ServicesAndCheckinSection';
import { AUTH_MODE_LABEL, styles } from '@/components/settings/legacy/styles';
import {
  checkAndFetchOtaUpdate,
  getCurrentUpdateLabel,
  reloadToApplyUpdate,
} from '@/services/appUpdates';
import { useAutoCheckinPreference } from '@/services/autoCheckin';
import {
  disableBackgroundNotifications,
  enableBackgroundNotifications,
  getBackgroundNotificationsEnabled,
  sendTestLocalNotification,
} from '@/services/backgroundNotifications';
import { useAuth } from '@/store/AuthProvider';
import { useImageService } from '@/store/ImageServiceProvider';
import { useModeration } from '@/store/ModerationProvider';
import { useNodeImageConfig } from '@/store/NodeImageProvider';
import { useAppTheme } from '@/theme/ThemeProvider';
import { typography } from '@/theme/tokens';
import { confirmDeleteAccount, eraseLocalAccount } from '@/utils/accountDeletion';
import { matchMemberForUsername } from '@/utils/memberProfilePolicy';
import { formatBytes, inspectAppStorage } from '@/utils/storageCache';
import { toastError, toastSuccess } from '@/utils/toast';

export function LegacySettingsScreen() {
  const {
    colors,
    typography: scaledTypography,
    themeMode,
    setThemeMode,
    viewMode,
    setViewMode,
    showTopicPreview,
    setShowTopicPreview,
    replyDisplayMode,
    setReplyDisplayMode,
    fontSizeMode,
    setFontSizeMode,
    accentColor,
    setAccentColor,
    externalLinkMode,
    setExternalLinkMode,
    showHotTopics,
    setShowHotTopics,
    contentImageMode,
    setContentImageMode,
  } = useAppTheme();
  const { isAuthenticated, hasWebSession, webSessionExpired, authMode, webSession, logout } =
    useAuth();
  const { hasVisited } = useHasVisitedScreen();
  const { data: rawMember } = useCurrentMember({ enabled: hasVisited });
  const member = matchMemberForUsername(rawMember, webSession?.username);
  const {
    enabled: imageServiceEnabled,
    useCustomServer: imageServiceCustom,
    urlTemplate: imageServiceUrl,
    hasBuiltInService: imageServiceHasBuiltIn,
  } = useImageService();
  const { isConfigured: nodeImageConfigured } = useNodeImageConfig();
  const { blockedUsers, hiddenTopics, clearAllModeration, resetEula } = useModeration();
  const moderationCount = blockedUsers.length + hiddenTopics.length;
  const appVersion = Constants.expoConfig?.version ?? '1.0.8';
  const queryClient = useQueryClient();

  const handleLogout = () => {
    Alert.alert('退出登录', '确定要退出当前账号并清除本地登录态与缓存吗？', [
      { text: '取消', style: 'cancel' },
      {
        text: '退出登录',
        style: 'destructive',
        onPress: async () => {
          await logout();
          toastSuccess('已退出登录');
        },
      },
    ]);
  };

  const handleDeleteAccount = () => {
    confirmDeleteAccount(
      async () => {
        await eraseLocalAccount({
          logout,
          queryClient,
          clearModeration: clearAllModeration,
          resetEula,
          deferResetEula: true,
        });
      },
      () => {
        void resetEula();
      },
    );
  };

  const handleOpenSignin = () => {
    void Haptics.selectionAsync();
    router.push('/web-signin');
  };

  const [cacheSizeLabel, setCacheSizeLabel] = useState<string>('计算中...');
  const [currentAppIcon, setCurrentAppIcon] = useState(() => getCurrentAppIconAsset());
  const {
    enabled: autoCheckinEnabled,
    randomMode: autoCheckinRandomMode,
    setEnabled: setAutoCheckinEnabled,
    setRandomMode: setAutoCheckinRandomMode,
  } = useAutoCheckinPreference();
  const [bgNotifyEnabled, setBgNotifyEnabled] = useState(false);
  const [togglingNotify, setTogglingNotify] = useState(false);
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const currentUpdateLabel = getCurrentUpdateLabel();

  useFocusEffect(
    useCallback(() => {
      setCacheSizeLabel(formatBytes(inspectAppStorage(queryClient).clearableBytes));
      setCurrentAppIcon(getCurrentAppIconAsset());
      void getBackgroundNotificationsEnabled().then(setBgNotifyEnabled);
    }, [queryClient]),
  );

  const handleToggleAutoCheckin = async (nextValue: boolean) => {
    void Haptics.selectionAsync();
    await setAutoCheckinEnabled(nextValue);
  };

  const handleToggleAutoCheckinRandom = async (nextValue: boolean) => {
    void Haptics.selectionAsync();
    await setAutoCheckinRandomMode(nextValue);
  };

  const handleToggleBgNotifications = async (nextValue: boolean) => {
    if (togglingNotify) return;
    setTogglingNotify(true);
    try {
      if (nextValue) {
        const result = await enableBackgroundNotifications();
        if (!result.granted) {
          setBgNotifyEnabled(false);
          Alert.alert(
            '未开启系统通知权限',
            '请在系统设置中允许 NodeDock 发送通知后再开启此功能。',
            [
              { text: '取消', style: 'cancel' },
              {
                text: '前往系统设置',
                onPress: () => void Linking.openSettings(),
              },
            ],
          );
          return;
        }
        setBgNotifyEnabled(true);
        toastSuccess(
          result.backgroundAvailable ? '已开启后台消息通知' : '已开启本地通知（系统后台刷新受限）',
        );
      } else {
        await disableBackgroundNotifications();
        setBgNotifyEnabled(false);
        toastSuccess('已关闭后台消息通知');
      }
    } finally {
      setTogglingNotify(false);
    }
  };

  const handleSendTestNotification = async () => {
    void Haptics.selectionAsync();
    try {
      await sendTestLocalNotification();
      toastSuccess('已发送示例通知');
    } catch (err) {
      toastError(err instanceof Error ? err.message : '发送示例通知失败');
    }
  };

  const handleCheckUpdate = async () => {
    if (checkingUpdate) return;
    void Haptics.selectionAsync();
    setCheckingUpdate(true);
    try {
      const outcome = await checkAndFetchOtaUpdate();
      if (outcome.status === 'downloaded') {
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        Alert.alert('发现新版本', '最新更新已下载完成，是否立即重启应用生效？', [
          { text: '稍后重启', style: 'cancel' },
          {
            text: '立即重启',
            onPress: () => void reloadToApplyUpdate(),
          },
        ]);
      } else if (outcome.status === 'up_to_date') {
        toastSuccess('当前已是最新版本');
      } else {
        Alert.alert('暂无法检查更新', outcome.reason);
      }
    } catch (err) {
      toastError(err instanceof Error ? err.message : '检查更新失败，请稍后重试');
    } finally {
      setCheckingUpdate(false);
    }
  };

  const handleOpenStorage = () => {
    void Haptics.selectionAsync();
    router.push('/storage');
  };

  return (
    <SafeScreen>
      <Stack.Screen options={{ title: '设置' }} />
      <ScrollView
        style={styles.container}
        contentContainerStyle={styles.content}
        contentInsetAdjustmentBehavior="automatic"
        keyboardShouldPersistTaps="handled"
      >
        {/* Account / Login Section */}
        <Text
          style={[typography.sectionHeader, styles.sectionTitle, { color: colors.textSecondary }]}
        >
          账号与登录
        </Text>
        <View style={[styles.card, { backgroundColor: colors.card }]}>
          {isAuthenticated ? (
            <View style={styles.loggedInWrap}>
              <View style={styles.userRow}>
                <AvatarImage
                  uri={member?.avatar}
                  style={[styles.avatar, { backgroundColor: colors.surface2 }]}
                  iconSize={22}
                />
                <View style={styles.userMeta}>
                  <Text style={[typography.navTitle, { color: colors.textPrimary }]}>
                    {member?.username ?? '已登录'}
                  </Text>
                  <Text style={[typography.metadata, { color: colors.brand }]}>
                    {AUTH_MODE_LABEL[authMode]}
                  </Text>
                </View>
              </View>
              {webSessionExpired ? (
                <Pressable
                  onPress={handleOpenSignin}
                  accessibilityRole="button"
                  accessibilityLabel="网页登录态已过期，点击重新登录"
                  style={({ pressed }) => [
                    styles.webPromptBanner,
                    {
                      backgroundColor: `${colors.alert}12`,
                      borderColor: `${colors.alert}38`,
                      opacity: pressed ? 0.78 : 1,
                    },
                  ]}
                >
                  <View style={[styles.webPromptIcon, { backgroundColor: `${colors.alert}1F` }]}>
                    <Ionicons name="alert-circle-outline" size={16} color={colors.alert} />
                  </View>
                  <View style={styles.webPromptText}>
                    <Text
                      style={[styles.webPromptTitle, { color: colors.textPrimary }]}
                      numberOfLines={1}
                      allowFontScaling={false}
                    >
                      网页登录态已过期
                    </Text>
                    <Text
                      style={[styles.webPromptSubtitle, { color: colors.textSecondary }]}
                      numberOfLines={1}
                      allowFontScaling={false}
                    >
                      签到、发帖、回复等操作需要重新登录会话
                    </Text>
                  </View>
                  <View style={[styles.webPromptCta, { backgroundColor: colors.alert }]}>
                    <Text style={styles.webPromptCtaText} allowFontScaling={false}>
                      重新登录
                    </Text>
                  </View>
                </Pressable>
              ) : null}
            </View>
          ) : (
            <View style={styles.loginForm}>
              <Pressable
                onPress={handleOpenSignin}
                style={({ pressed }) => [
                  styles.webLoginBtn,
                  {
                    backgroundColor: pressed ? colors.brandPressed : colors.brand,
                  },
                ]}
              >
                <Ionicons name="log-in-outline" size={18} color="#FFFFFF" />
                <Text style={[typography.button, { color: '#FFFFFF' }]}>登录 NodeSeek</Text>
              </Pressable>
            </View>
          )}
        </View>

        <AppearanceSection
          colors={colors}
          scaledTypography={scaledTypography}
          themeMode={themeMode}
          setThemeMode={setThemeMode}
          viewMode={viewMode}
          setViewMode={setViewMode}
          showTopicPreview={showTopicPreview}
          setShowTopicPreview={setShowTopicPreview}
          replyDisplayMode={replyDisplayMode}
          setReplyDisplayMode={setReplyDisplayMode}
          fontSizeMode={fontSizeMode}
          setFontSizeMode={setFontSizeMode}
          accentColor={accentColor}
          setAccentColor={setAccentColor}
          externalLinkMode={externalLinkMode}
          setExternalLinkMode={setExternalLinkMode}
          showHotTopics={showHotTopics}
          setShowHotTopics={setShowHotTopics}
          contentImageMode={contentImageMode}
          setContentImageMode={setContentImageMode}
          currentAppIconSource={currentAppIcon.source}
        />

        <ServicesAndCheckinSection
          colors={colors}
          imageServiceEnabled={imageServiceEnabled}
          imageServiceCustom={imageServiceCustom}
          imageServiceUrl={imageServiceUrl}
          imageServiceHasBuiltIn={imageServiceHasBuiltIn}
          nodeImageConfigured={nodeImageConfigured}
          hasWebSession={hasWebSession}
          autoCheckinEnabled={autoCheckinEnabled}
          autoCheckinRandomMode={autoCheckinRandomMode}
          onToggleAutoCheckin={(val) => void handleToggleAutoCheckin(val)}
          onToggleAutoCheckinRandom={(val) => void handleToggleAutoCheckinRandom(val)}
        />

        <PrivacyLockSection colors={colors} />

        <NotificationsAndAboutSection
          colors={colors}
          bgNotifyEnabled={bgNotifyEnabled}
          togglingNotify={togglingNotify}
          onToggleBgNotifications={(val) => void handleToggleBgNotifications(val)}
          onSendTestNotification={() => void handleSendTestNotification()}
          cacheSizeLabel={cacheSizeLabel}
          onOpenStorage={handleOpenStorage}
          moderationCount={moderationCount}
          appVersion={appVersion}
          currentUpdateLabel={currentUpdateLabel}
          checkingUpdate={checkingUpdate}
          onCheckUpdate={() => void handleCheckUpdate()}
          isAuthenticated={isAuthenticated}
          onLogout={handleLogout}
          onDeleteAccount={handleDeleteAccount}
        />
      </ScrollView>
    </SafeScreen>
  );
}
