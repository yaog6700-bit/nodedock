import {
  Button,
  ColorPicker,
  DatePicker,
  Form,
  HStack,
  Host,
  Image,
  Picker,
  RNHostView,
  Section,
  Spacer,
  Text,
  Toggle,
  VStack,
} from '@expo/ui/swift-ui';
import {
  background,
  datePickerStyle,
  font,
  foregroundStyle,
  frame,
  labelsHidden,
  lineLimit,
  padding,
  pickerStyle,
  shapes,
  tag,
  tint,
} from '@expo/ui/swift-ui/modifiers';
import { useQueryClient } from '@tanstack/react-query';
import * as Clipboard from 'expo-clipboard';
import Constants from 'expo-constants';
import * as Haptics from 'expo-haptics';
import { Image as ExpoImage } from 'expo-image';
import { router, Stack, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { ActionSheetIOS, Alert, Linking, Platform, StyleSheet } from 'react-native';

import { ENABLE_IMAGE_UPLOAD, useCurrentMember } from '@/api';
import { AvatarImage } from '@/components/AvatarImage';
import { getCurrentAppIconAsset } from '@/components/app-icon-picker';
import { minutesToTodayDate } from '@/components/QuietHoursTimePicker';
import { SafeScreen } from '@/components/SafeScreen';
import {
  getIosNativeFormScreenOptions,
  SettingsIcon,
  SettingsIconTitle,
  SettingsLinkRow,
} from '@/components/settings/SettingsRows';
import { useHasVisitedScreen } from '@/hooks/useHasVisitedScreen';
import {
  openNativeSeekMailModal,
  refreshSeekMailEntryState,
  useSeekMailEntry,
} from '@/hooks/useSeekMailEntry';
import { getCurrentUpdateLabel } from '@/services/appUpdates';
import { useAutoCheckinPreference } from '@/services/autoCheckin';
import {
  disableBackgroundNotifications,
  enableBackgroundNotifications,
  getBackgroundNotificationsEnabled,
  sendTestLocalNotification,
  setQuietHoursSettings,
  useQuietHoursSettings,
} from '@/services/backgroundNotifications';
import { previewHolidayCelebration, stopHolidayCelebration } from '@/services/holidayCelebration';
import { formatQuietRange } from '@/services/quietHours';
import { useAuth } from '@/store/AuthProvider';
import { useKeywordAlertSettings } from '@/store/keywordAlerts';
import {
  setAutoMinimizeTabBar,
  setClientBadgeStamp,
  setClipboardLinkDetect,
  setHolidayEffects,
  setImageWifiOnly,
  setListSwipeActions,
  setShowPinnedTopics,
  setSilentChallengeVerify,
  useDevicePrefs,
} from '@/store/devicePrefs';
import { useImageService } from '@/store/ImageServiceProvider';
import { useModeration } from '@/store/ModerationProvider';
import { useNodeImageConfig } from '@/store/NodeImageProvider';
import {
  useAppTheme,
  type ContentImageMode,
  type ExternalLinkMode,
  type FontSizeMode,
  type ReplyDisplayMode,
  type ReplySortOrder,
  type ThemeMode,
  type ViewMode,
} from '@/theme/ThemeProvider';
import {
  ACCENT_COLOR_PRESETS,
  FONT_SIZE_SCALE,
  normalizeHexColor,
  type AccentColorValue,
} from '@/theme/tokens';
import {
  getNativeLaunchAnimationEnabled,
  getNativePrivacyLockState,
  isLaunchAnimationSupported,
  isPrivacyLockSupported,
  setNativeBlurInAppSwitcher,
  setNativeLaunchAnimationEnabled,
  setNativePrivacyLockGracePeriod,
  toggleNativePrivacyLock,
  type PrivacyLockGracePeriod,
} from '@/utils/cookieBridge';
import {
  confirmDeleteAccount,
  DELETE_ACCOUNT_DISCLAIMER,
  eraseLocalAccount,
} from '@/utils/accountDeletion';
import { SHORTCUT_LINKS } from '@/utils/deepLinks';
import { HOLIDAY_PREVIEW_OPTIONS } from '@/utils/holidayEffects';
import { matchMemberForUsername } from '@/utils/memberProfilePolicy';
import { SUPPORT_EMAIL } from '@/utils/moderationActions';
import { formatBytes, inspectAppStorage } from '@/utils/storageCache';
import { SUPPORTS_TAB_BAR_MINIMIZE } from '@/utils/tabBarScrollSync';
import { toastError, toastSuccess } from '@/utils/toast';

const AUTH_MODE_LABEL = {
  web: 'NodeSeek 网页会话',
  guest: '游客模式',
} as const;

const THEME_OPTIONS: { key: ThemeMode; label: string }[] = [
  { key: 'system', label: '跟随系统' },
  { key: 'light', label: '浅色' },
  { key: 'dark', label: '深色' },
];

const VIEW_MODE_OPTIONS: { key: ViewMode; label: string }[] = [
  { key: 'card', label: '卡片视图' },
  { key: 'classic', label: '经典紧凑' },
];

const REPLY_MODE_OPTIONS: { key: ReplyDisplayMode; label: string }[] = [
  { key: 'flat', label: '平铺' },
  { key: 'quote', label: '引用' },
  { key: 'thread', label: '树状' },
];

const REPLY_SORT_OPTIONS: { key: ReplySortOrder; label: string }[] = [
  { key: 'default', label: '默认（正序）' },
  { key: 'latest', label: '最新（倒序）' },
];

const CONTENT_IMAGE_MODE_OPTIONS: { key: ContentImageMode; label: string }[] = [
  { key: 'compact', label: '限高缩略' },
  { key: 'full', label: '等比铺满' },
  { key: 'none', label: '无图省流' },
];

const LINK_MODE_OPTIONS: { key: ExternalLinkMode; label: string }[] = [
  { key: 'in_app', label: '内置浏览器' },
  { key: 'external', label: '外置浏览器' },
];

const FONT_SIZE_OPTIONS: { key: FontSizeMode; label: string }[] = [
  { key: 'small', label: '小' },
  { key: 'standard', label: '标准' },
  { key: 'large', label: '大' },
  { key: 'xlarge', label: '特大' },
];

const GRACE_OPTIONS: { key: PrivacyLockGracePeriod; label: string }[] = [
  { key: 'immediate', label: '立即' },
  { key: 'after1Minute', label: '1 分钟后' },
  { key: 'after5Minutes', label: '5 分钟后' },
];

const CUSTOM_ACCENT_KEY = '__custom__';

export function NativeSettingsScreen({ title = '设置' }: { title?: string } = {}) {
  const {
    colors,
    themeMode,
    setThemeMode,
    viewMode,
    setViewMode,
    showTopicPreview,
    setShowTopicPreview,
    replyDisplayMode,
    setReplyDisplayMode,
    replySortOrder,
    setReplySortOrder,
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
  const { isAuthenticated, webSessionExpired, authMode, webSession, logout } = useAuth();
  const { hasVisited } = useHasVisitedScreen();
  const {
    imageWifiOnly,
    clipboardLinkDetect,
    listSwipeActions,
    showPinnedTopics,
    silentChallengeVerify,
    autoMinimizeTabBar,
    clientBadgeStamp,
    holidayEffects,
  } = useDevicePrefs();
  const { clearAllModeration, resetEula } = useModeration();
  const { data: rawMember } = useCurrentMember({ enabled: hasVisited });
  const member = matchMemberForUsername(rawMember, webSession?.username);
  const displayUsername = member?.username ?? webSession?.username ?? '已登录';
  const displayAvatar = member?.avatar ?? webSession?.avatar;
  const {
    enabled: imageServiceEnabled,
    useCustomServer: imageServiceCustom,
    urlTemplate: imageServiceUrl,
    hasBuiltInService: imageServiceHasBuiltIn,
  } = useImageService();
  const { isConfigured: nodeImageConfigured } = useNodeImageConfig();
  const { blockedUsers, hiddenTopics } = useModeration();
  const moderationCount = blockedUsers.length + hiddenTopics.length;
  const appVersion = Constants.expoConfig?.version ?? '1.0.8';
  const appStoreId =
    (Constants.expoConfig?.extra as { appStoreId?: string } | undefined)?.appStoreId ||
    '6846087574';
  const currentUpdateLabel = getCurrentUpdateLabel();
  const queryClient = useQueryClient();
  const { settings: quietHours } = useQuietHoursSettings();

  const {
    enabled: autoCheckinEnabled,
    randomMode: autoCheckinRandomMode,
    setEnabled: setAutoCheckinEnabled,
    setRandomMode: setAutoCheckinRandomMode,
  } = useAutoCheckinPreference();

  const [cacheSizeLabel, setCacheSizeLabel] = useState('计算中...');
  const [currentAppIcon, setCurrentAppIcon] = useState(() => getCurrentAppIconAsset());
  const [bgNotifyEnabled, setBgNotifyEnabled] = useState(false);
  const keywordAlerts = useKeywordAlertSettings();
  const [togglingNotify, setTogglingNotify] = useState(false);

  const privacySupported = isPrivacyLockSupported();
  const launchAnimSupported = isLaunchAnimationSupported();
  const seekMail = useSeekMailEntry();
  const [launchAnimEnabled, setLaunchAnimEnabled] = useState(true);
  const [privacyLockEnabled, setPrivacyLockEnabled] = useState(false);
  const [privacyGracePeriod, setPrivacyGracePeriod] = useState<PrivacyLockGracePeriod>('immediate');
  const [blurInAppSwitcher, setBlurInAppSwitcher] = useState(false);
  const [biometryTitle, setBiometryTitle] = useState('面容 ID');
  const [togglingPrivacyLock, setTogglingPrivacyLock] = useState(false);

  useFocusEffect(
    useCallback(() => {
      setCacheSizeLabel(formatBytes(inspectAppStorage(queryClient).clearableBytes));
      setCurrentAppIcon(getCurrentAppIconAsset());
      void getBackgroundNotificationsEnabled().then(setBgNotifyEnabled);
      if (launchAnimSupported) {
        void getNativeLaunchAnimationEnabled().then(setLaunchAnimEnabled);
      }
      if (seekMail.supported) {
        void refreshSeekMailEntryState();
      }
    }, [launchAnimSupported, queryClient, seekMail.supported]),
  );

  useFocusEffect(
    useCallback(() => {
      if (!privacySupported) return;
      let active = true;
      void getNativePrivacyLockState().then((state) => {
        if (!active) return;
        setPrivacyLockEnabled(state.enabled);
        setPrivacyGracePeriod(state.gracePeriod);
        setBlurInAppSwitcher(state.blurInAppSwitcher);
        if (state.biometryTitle) setBiometryTitle(state.biometryTitle);
      });
      return () => {
        active = false;
      };
    }, [privacySupported]),
  );

  // MARK: Handlers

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

  const handleToggleBgNotifications = async (nextValue: boolean) => {
    if (togglingNotify) return;
    setTogglingNotify(true);
    setBgNotifyEnabled(nextValue);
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
              { text: '前往系统设置', onPress: () => void Linking.openSettings() },
            ],
          );
          return;
        }
        toastSuccess(
          result.backgroundAvailable ? '已开启后台消息通知' : '已开启本地通知（系统后台刷新受限）',
        );
      } else {
        await disableBackgroundNotifications();
        toastSuccess('已关闭后台消息通知');
      }
    } finally {
      setTogglingNotify(false);
    }
  };

  const handleSendTestNotification = async () => {
    try {
      await sendTestLocalNotification();
      toastSuccess('已发送示例通知');
    } catch (err) {
      toastError(err instanceof Error ? err.message : '发送示例通知失败');
    }
  };

  const handleTogglePrivacyLock = async (wantEnable: boolean) => {
    if (togglingPrivacyLock) return;
    setTogglingPrivacyLock(true);
    setPrivacyLockEnabled(wantEnable);
    try {
      const result = await toggleNativePrivacyLock(wantEnable);
      setPrivacyLockEnabled(result.state.enabled);
      setPrivacyGracePeriod(result.state.gracePeriod);
      setBlurInAppSwitcher(result.state.blurInAppSwitcher);
      if (result.state.biometryTitle) setBiometryTitle(result.state.biometryTitle);
    } finally {
      setTogglingPrivacyLock(false);
    }
  };

  const handleSelectGracePeriod = async (nextPeriod: PrivacyLockGracePeriod) => {
    setPrivacyGracePeriod(nextPeriod);
    const state = await setNativePrivacyLockGracePeriod(nextPeriod);
    setPrivacyGracePeriod(state.gracePeriod);
  };

  const handleToggleBlurSwitcher = async (nextVal: boolean) => {
    setBlurInAppSwitcher(nextVal);
    const state = await setNativeBlurInAppSwitcher(nextVal);
    setBlurInAppSwitcher(state.blurInAppSwitcher);
  };

  const isPresetAccent = ACCENT_COLOR_PRESETS.some((p) => p.key === accentColor);
  const accentSelection = isPresetAccent ? accentColor : CUSTOM_ACCENT_KEY;
  const previewFontScale = FONT_SIZE_SCALE[fontSizeMode];

  const imageServiceLabel = !imageServiceEnabled
    ? '纯文字'
    : !imageServiceCustom
      ? imageServiceHasBuiltIn
        ? '默认服务'
        : '智能封面'
      : imageServiceUrl
        ? '自定义'
        : '未配置';

  const selectionHaptic = () => void Haptics.selectionAsync();

  return (
    <SafeScreen>
      <Stack.Screen options={getIosNativeFormScreenOptions(title, colors.isDark)} />
      <Host style={styles.host} colorScheme={colors.isDark ? 'dark' : 'light'}>
        <Form modifiers={[tint(colors.brand)]}>
          {/* MARK: 账号 */}
          <Section title="账号">
            {isAuthenticated ? (
              <Button
                onPress={() => {
                  selectionHaptic();
                  router.push('/profile');
                }}
              >
                <HStack spacing={12}>
                  <RNHostView matchContents>
                    <AvatarImage
                      uri={displayAvatar}
                      style={[styles.avatar, { backgroundColor: colors.surface2 }]}
                      iconSize={22}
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
                      modifiers={[
                        font({ textStyle: 'subheadline' }),
                        foregroundStyle({ type: 'hierarchical', style: 'secondary' }),
                      ]}
                    >
                      {`个人主页 · ${AUTH_MODE_LABEL[authMode]}`}
                    </Text>
                  </VStack>
                  <Spacer />
                  <Image
                    systemName="chevron.right"
                    size={13}
                    modifiers={[
                      font({ size: 13, weight: 'semibold' }),
                      foregroundStyle({ type: 'hierarchical', style: 'tertiary' }),
                    ]}
                  />
                </HStack>
              </Button>
            ) : (
              <SettingsLinkRow
                title="登录 NodeSeek"
                subtitle="登录后可回复、发帖、签到与接收通知"
                systemName="person.crop.circle.badge.plus"
                color="blue"
                onPress={() => router.push('/web-signin')}
              />
            )}
            {isAuthenticated && webSessionExpired ? (
              <SettingsLinkRow
                title="网页登录态已过期"
                subtitle="点击重新登录以恢复签到、发帖与互动"
                systemName="exclamationmark.triangle.fill"
                color="orange"
                value="重新登录"
                onPress={() => router.push('/web-signin')}
              />
            ) : null}
          </Section>

          {/* MARK: 外观 */}
          <Section title="外观">
            <Picker
              label={
                <SettingsIconTitle
                  title="主题模式"
                  systemName="circle.lefthalf.filled"
                  color="indigo"
                />
              }
              selection={themeMode}
              onSelectionChange={(next: string) => {
                selectionHaptic();
                setThemeMode(next as ThemeMode);
              }}
              modifiers={[pickerStyle('menu')]}
            >
              {THEME_OPTIONS.map((opt) => (
                <Text key={opt.key} modifiers={[tag(opt.key)]}>
                  {opt.label}
                </Text>
              ))}
            </Picker>

            <Picker
              label={
                <SettingsIconTitle title="主题色" systemName="paintpalette.fill" color="pink" />
              }
              selection={accentSelection}
              onSelectionChange={(next: string) => {
                if (next === CUSTOM_ACCENT_KEY) return;
                selectionHaptic();
                setAccentColor(next as AccentColorValue);
              }}
              modifiers={[pickerStyle('menu')]}
            >
              {ACCENT_COLOR_PRESETS.map((preset) => (
                <Text key={preset.key} modifiers={[tag(preset.key)]}>
                  {preset.label}
                </Text>
              ))}
              {!isPresetAccent ? (
                <Text key={CUSTOM_ACCENT_KEY} modifiers={[tag(CUSTOM_ACCENT_KEY)]}>
                  自定义
                </Text>
              ) : null}
            </Picker>

            <HStack spacing={8}>
              <SettingsIconTitle
                title="自定义颜色"
                systemName="eyedropper.halffull"
                color="purple"
              />
              <Spacer />
              <ColorPicker
                selection={colors.brand}
                supportsOpacity={false}
                onSelectionChange={(value) => {
                  const normalized = normalizeHexColor(value);
                  if (normalized) setAccentColor(normalized);
                }}
                modifiers={[labelsHidden()]}
              />
            </HStack>

            <Picker
              label={
                <SettingsIconTitle title="文字大小" systemName="textformat.size" color="blue" />
              }
              selection={fontSizeMode}
              onSelectionChange={(next: string) => {
                selectionHaptic();
                setFontSizeMode(next as FontSizeMode);
              }}
              modifiers={[pickerStyle('menu')]}
            >
              {FONT_SIZE_OPTIONS.map((opt) => (
                <Text key={opt.key} modifiers={[tag(opt.key)]}>
                  {opt.label}
                </Text>
              ))}
            </Picker>

            <SettingsLinkRow
              title="应用图标"
              systemName="app.badge.fill"
              color="orange"
              trailing={
                <RNHostView matchContents>
                  <ExpoImage
                    source={currentAppIcon.source}
                    style={[styles.appIconPreview, { borderColor: colors.divider }]}
                    contentFit="cover"
                  />
                </RNHostView>
              }
              onPress={() => router.push('/app-icon')}
            />

            {launchAnimSupported ? (
              <Toggle
                isOn={launchAnimEnabled}
                onIsOnChange={(next) => {
                  selectionHaptic();
                  setLaunchAnimEnabled(next);
                  void setNativeLaunchAnimationEnabled(next);
                }}
              >
                <SettingsIconTitle
                  title="启动过渡动画"
                  subtitle="打开应用时展示多彩粒子星环动效"
                  systemName="sparkles"
                  color="purple"
                />
              </Toggle>
            ) : null}

            <Toggle
              isOn={holidayEffects}
              onIsOnChange={(next) => {
                selectionHaptic();
                setHolidayEffects(next);
                if (!next) {
                  stopHolidayCelebration();
                }
              }}
            >
              <SettingsIconTitle
                title="节日氛围彩蛋"
                subtitle="圣诞、跨年元旦、除夕春节打开应用与签到时飘落节日粒子"
                systemName="snowflake"
                color="cyan"
              />
            </Toggle>

            {holidayEffects && Platform.OS === 'ios' ? (
              <SettingsLinkRow
                title="预览节日特效"
                subtitle="随时体验圣诞瑞雪、跨年彩雨与新春红包"
                systemName="wand.and.stars"
                color="pink"
                onPress={() => {
                  selectionHaptic();
                  const options = [...HOLIDAY_PREVIEW_OPTIONS.map((o) => o.label), '取消'];
                  ActionSheetIOS.showActionSheetWithOptions(
                    {
                      title: '选择要预览的节日氛围特效',
                      options,
                      cancelButtonIndex: options.length - 1,
                    },
                    (buttonIndex) => {
                      const chosen = HOLIDAY_PREVIEW_OPTIONS[buttonIndex];
                      if (chosen) {
                        previewHolidayCelebration(chosen.key);
                      }
                    },
                  );
                }}
              />
            ) : null}

            {SUPPORTS_TAB_BAR_MINIMIZE ? (
              <Toggle
                isOn={autoMinimizeTabBar}
                onIsOnChange={(next) => {
                  selectionHaptic();
                  setAutoMinimizeTabBar(next);
                }}
              >
                <SettingsIconTitle
                  title="滚动时自动收起底部栏"
                  subtitle="向下浏览时收起底部导航栏，关闭后始终常驻展开"
                  systemName="rectangle.bottomthird.inset.filled"
                  color="teal"
                />
              </Toggle>
            ) : null}
          </Section>

          {/* MARK: 阅读 */}
          <Section title="阅读">
            <Picker
              label={
                <SettingsIconTitle
                  title="列表样式"
                  systemName="list.bullet.rectangle.fill"
                  color="teal"
                />
              }
              selection={viewMode}
              onSelectionChange={(next: string) => {
                selectionHaptic();
                setViewMode(next as ViewMode);
              }}
              modifiers={[pickerStyle('menu')]}
            >
              {VIEW_MODE_OPTIONS.map((opt) => (
                <Text key={opt.key} modifiers={[tag(opt.key)]}>
                  {opt.label}
                </Text>
              ))}
            </Picker>

            <Toggle
              isOn={showTopicPreview}
              onIsOnChange={(next) => {
                selectionHaptic();
                setShowTopicPreview(next);
              }}
            >
              <SettingsIconTitle
                title="列表显示摘要"
                subtitle="在主题列表中展示正文前两行摘要预览"
                systemName="text.alignleft"
                color="cyan"
              />
            </Toggle>

            <Toggle
              isOn={showHotTopics}
              onIsOnChange={(next) => {
                selectionHaptic();
                setShowHotTopics(next);
              }}
            >
              <SettingsIconTitle title="显示今日热议" systemName="flame.fill" color="orange" />
            </Toggle>

            <Picker
              label={<SettingsIconTitle title="正文图片" systemName="photo.fill" color="mint" />}
              selection={contentImageMode}
              onSelectionChange={(next: string) => {
                selectionHaptic();
                setContentImageMode(next as ContentImageMode);
              }}
              modifiers={[pickerStyle('menu')]}
            >
              {CONTENT_IMAGE_MODE_OPTIONS.map((opt) => (
                <Text key={opt.key} modifiers={[tag(opt.key)]}>
                  {opt.label}
                </Text>
              ))}
            </Picker>

            {contentImageMode !== 'none' ? (
              <Toggle
                isOn={imageWifiOnly}
                onIsOnChange={(next) => {
                  selectionHaptic();
                  setImageWifiOnly(next);
                }}
              >
                <SettingsIconTitle
                  title="仅 Wi-Fi 自动加载图片"
                  subtitle={imageWifiOnly ? '蜂窝网络下显示占位，可点「仍然加载」' : undefined}
                  systemName="wifi"
                  color="blue"
                />
              </Toggle>
            ) : null}

            <Toggle
              isOn={clipboardLinkDetect}
              onIsOnChange={(next) => {
                selectionHaptic();
                setClipboardLinkDetect(next);
              }}
            >
              <SettingsIconTitle
                title="识别剪贴板中的帖子链接"
                subtitle="回到 App 时提示打开复制的 NodeSeek 帖子"
                systemName="doc.on.clipboard.fill"
                color="indigo"
              />
            </Toggle>

            <Toggle
              isOn={listSwipeActions}
              onIsOnChange={(next) => {
                selectionHaptic();
                setListSwipeActions(next);
              }}
            >
              <SettingsIconTitle
                title="首页卡片左滑操作"
                subtitle="关闭时左右滑动切换板块（长按帖子可弹出快捷菜单）；开启后接管首页横滑"
                systemName="hand.draw.fill"
                color="orange"
              />
            </Toggle>

            <Toggle
              isOn={showPinnedTopics}
              onIsOnChange={(next) => {
                selectionHaptic();
                setShowPinnedTopics(next);
              }}
            >
              <SettingsIconTitle
                title="显示置顶帖"
                subtitle="关闭后，首页各标签和节点列表不再显示置顶帖"
                systemName="pin.fill"
                color="pink"
              />
            </Toggle>

            <Toggle
              isOn={clientBadgeStamp}
              onIsOnChange={(next) => {
                selectionHaptic();
                setClientBadgeStamp(next);
              }}
            >
              <SettingsIconTitle
                title="NodeDock 客户端专属徽章"
                subtitle="发帖与回复时附带网页端不可见的隐形标识，仅在 NodeDock 客户端内向同好展示徽章"
                systemName="safari.fill"
                color="cyan"
              />
            </Toggle>

            <Picker
              label={
                <SettingsIconTitle
                  title="回复样式"
                  systemName="bubble.left.and.bubble.right.fill"
                  color="green"
                />
              }
              selection={replyDisplayMode}
              onSelectionChange={(next: string) => {
                selectionHaptic();
                setReplyDisplayMode(next as ReplyDisplayMode);
              }}
              modifiers={[pickerStyle('menu')]}
            >
              {REPLY_MODE_OPTIONS.map((opt) => (
                <Text key={opt.key} modifiers={[tag(opt.key)]}>
                  {opt.label}
                </Text>
              ))}
            </Picker>

            <Picker
              label={
                <SettingsIconTitle
                  title="回复排序"
                  systemName="arrow.up.arrow.down.circle.fill"
                  color="indigo"
                />
              }
              selection={replySortOrder}
              onSelectionChange={(next: string) => {
                selectionHaptic();
                setReplySortOrder(next as ReplySortOrder);
              }}
              modifiers={[pickerStyle('menu')]}
            >
              {REPLY_SORT_OPTIONS.map((opt) => (
                <Text key={opt.key} modifiers={[tag(opt.key)]}>
                  {opt.label}
                </Text>
              ))}
            </Picker>

            <Picker
              label={
                <SettingsIconTitle title="外链打开方式" systemName="safari.fill" color="cyan" />
              }
              selection={externalLinkMode}
              onSelectionChange={(next: string) => {
                selectionHaptic();
                setExternalLinkMode(next as ExternalLinkMode);
              }}
              modifiers={[pickerStyle('menu')]}
            >
              {LINK_MODE_OPTIONS.map((opt) => (
                <Text key={opt.key} modifiers={[tag(opt.key)]}>
                  {opt.label}
                </Text>
              ))}
            </Picker>
          </Section>

          {/* MARK: 排版实时预览 */}
          <Section title="排版实时预览">
            <VStack alignment="leading" spacing={10} modifiers={[padding({ vertical: 4 })]}>
              <VStack
                alignment="leading"
                spacing={6}
                modifiers={
                  viewMode === 'card'
                    ? [
                        padding({ all: 12 }),
                        background(
                          colors.surface2,
                          shapes.roundedRectangle({
                            cornerRadius: 12,
                            roundedCornerStyle: 'continuous',
                          }),
                        ),
                      ]
                    : [padding({ vertical: 2 })]
                }
              >
                <HStack spacing={6}>
                  <Text
                    modifiers={[
                      font({ size: Math.round(13 * previewFontScale), weight: 'medium' }),
                      foregroundStyle({ type: 'hierarchical', style: 'secondary' }),
                    ]}
                  >
                    nodedock • 5 分钟前
                  </Text>
                  <Spacer />
                  <Text
                    modifiers={[
                      font({ size: Math.round(11 * previewFontScale), weight: 'medium' }),
                      foregroundStyle({ type: 'hierarchical', style: 'secondary' }),
                      padding({ horizontal: 7, vertical: 2 }),
                      background(
                        colors.canvas,
                        shapes.roundedRectangle({
                          cornerRadius: 6,
                          roundedCornerStyle: 'continuous',
                        }),
                      ),
                    ]}
                  >
                    日常
                  </Text>
                </HStack>

                <Text
                  modifiers={[
                    font({ size: Math.round(16 * previewFontScale), weight: 'semibold' }),
                    foregroundStyle({ type: 'hierarchical', style: 'primary' }),
                    lineLimit(2),
                  ]}
                >
                  使用 NodeDock 浏览 NodeSeek 主机与极客技术社区
                </Text>

                {showTopicPreview ? (
                  <Text
                    modifiers={[
                      font({ size: Math.round(14 * previewFontScale) }),
                      foregroundStyle({ type: 'hierarchical', style: 'secondary' }),
                      lineLimit(2),
                    ]}
                  >
                    支持实时预览卡片或经典紧凑列表、主题摘要开关、正文图片模式与文字大小。
                  </Text>
                ) : null}

                <HStack spacing={5}>
                  <Image
                    systemName="bubble.left"
                    size={12}
                    modifiers={[foregroundStyle({ type: 'hierarchical', style: 'tertiary' })]}
                  />
                  <Text
                    modifiers={[
                      font({ size: Math.round(12 * previewFontScale) }),
                      foregroundStyle({ type: 'hierarchical', style: 'secondary' }),
                    ]}
                  >
                    24 回复
                  </Text>
                </HStack>
              </VStack>

              {contentImageMode === 'none' ? (
                <HStack
                  spacing={8}
                  modifiers={[
                    frame({ maxWidth: 9999 }),
                    padding({ vertical: 10, horizontal: 12 }),
                    background(
                      colors.surface2,
                      shapes.roundedRectangle({
                        cornerRadius: 10,
                        roundedCornerStyle: 'continuous',
                      }),
                    ),
                  ]}
                >
                  <Image
                    systemName="eye.slash"
                    size={14}
                    modifiers={[foregroundStyle({ type: 'hierarchical', style: 'secondary' })]}
                  />
                  <Text
                    modifiers={[
                      font({ size: Math.round(12 * previewFontScale) }),
                      foregroundStyle({ type: 'hierarchical', style: 'secondary' }),
                    ]}
                  >
                    无图省流模式：点击占位框才按需加载正文图片
                  </Text>
                </HStack>
              ) : (
                <HStack>
                  {contentImageMode === 'compact' ? <Spacer /> : null}
                  <VStack
                    spacing={5}
                    modifiers={[
                      contentImageMode === 'full'
                        ? frame({ maxWidth: 9999, minHeight: 108, maxHeight: 108 })
                        : frame({ width: 156, height: 96 }),
                      background(
                        colors.surface2,
                        shapes.roundedRectangle({
                          cornerRadius: 10,
                          roundedCornerStyle: 'continuous',
                        }),
                      ),
                    ]}
                  >
                    <Image
                      systemName="photo"
                      size={20}
                      modifiers={[foregroundStyle({ type: 'hierarchical', style: 'tertiary' })]}
                    />
                    <Text
                      modifiers={[
                        font({ size: Math.round(12 * previewFontScale) }),
                        foregroundStyle({ type: 'hierarchical', style: 'secondary' }),
                      ]}
                    >
                      {contentImageMode === 'full' ? '等比铺满正文宽度' : '限高缩略预览'}
                    </Text>
                  </VStack>
                  {contentImageMode === 'compact' ? <Spacer /> : null}
                </HStack>
              )}
            </VStack>
          </Section>

          {/* MARK: 签到 */}
          <Section
            title="每日签到"
            footer={
              <Text>
                {isAuthenticated
                  ? '按北京时间每日 00:00 后在打开应用或返回前台时自动领取鸡腿，已签到时不打扰。'
                  : '自动领取每日鸡腿奖励，需先登录 NodeSeek 账号。'}
              </Text>
            }
          >
            <Toggle
              isOn={autoCheckinEnabled}
              onIsOnChange={(next) => {
                selectionHaptic();
                void setAutoCheckinEnabled(next);
              }}
            >
              <SettingsIconTitle
                title="自动签到"
                systemName="calendar.badge.checkmark"
                color="green"
              />
            </Toggle>
            <Toggle
              isOn={autoCheckinRandomMode}
              onIsOnChange={(next) => {
                selectionHaptic();
                void setAutoCheckinRandomMode(next);
              }}
            >
              <SettingsIconTitle
                title="随机试试手气"
                subtitle={autoCheckinRandomMode ? '随机抽取每日鸡腿奖励' : '固定领取保底 5 个鸡腿'}
                systemName="dice.fill"
                color="orange"
              />
            </Toggle>
          </Section>

          {/* MARK: 网络 */}
          <Section
            title="网络"
            footer={
              <Text>
                遇到 Cloudflare
                安全验证时，先在后台打开一次验证页自动通过，成功后重试刚才的请求。每小时最多尝试 3
                次，失败仍会提示你手动验证。
              </Text>
            }
          >
            <Toggle
              isOn={silentChallengeVerify}
              onIsOnChange={(next) => {
                selectionHaptic();
                setSilentChallengeVerify(next);
              }}
            >
              <SettingsIconTitle
                title="后台自动完成安全验证"
                systemName="checkmark.shield.fill"
                color="teal"
              />
            </Toggle>
          </Section>

          {/* MARK: 快捷指令 */}
          <Section
            title="快捷指令"
            footer={
              <Text>
                点一下复制链接。在「快捷指令」App 新建快捷指令，添加「打开 URL」操作并粘贴，即可用
                Siri 或主屏幕图标直达。
              </Text>
            }
          >
            {SHORTCUT_LINKS.map((link) => (
              <SettingsLinkRow
                key={link.url}
                title={link.title}
                systemName="link"
                color="indigo"
                value={link.url.replace('nodedock://', '')}
                hideChevron
                onPress={() => {
                  selectionHaptic();
                  void Clipboard.setStringAsync(link.url).then(() =>
                    toastSuccess('已复制', { message: link.description }),
                  );
                }}
              />
            ))}
          </Section>

          {/* MARK: 扩展服务 */}
          <Section title="扩展服务">
            <SettingsLinkRow
              title="抽奖助手"
              subtitle="开奖本地通知提醒、中奖查询与抽奖链接生成"
              systemName="gift.fill"
              color="pink"
              onPress={() => router.push('/lucky-assistant')}
            />
            <SettingsLinkRow
              title="生图服务"
              systemName="sparkles"
              color="purple"
              value={imageServiceLabel}
              onPress={() => router.push('/image-service')}
            />
            {ENABLE_IMAGE_UPLOAD ? (
              <SettingsLinkRow
                title="NodeImage 图床"
                systemName="photo.on.rectangle.angled"
                color="mint"
                value={nodeImageConfigured ? '已授权' : '未配置'}
                onPress={() => router.push('/nodeimage-config')}
              />
            ) : null}
            {seekMail.supported ? (
              <SettingsLinkRow
                title="NodeSeek 邮箱"
                systemName="envelope.fill"
                color="blue"
                value={seekMail.settingsValue}
                onPress={() => {
                  selectionHaptic();
                  void openNativeSeekMailModal(colors.isDark);
                }}
              />
            ) : null}
          </Section>

          {/* MARK: 隐私 */}
          {privacySupported ? (
            <Section
              title="隐私与安全"
              footer={
                <Text>
                  {privacyLockEnabled
                    ? `冷启动或按所选时间从后台返回时需验证${biometryTitle}或锁屏密码，切到多任务界面时自动模糊遮挡。`
                    : '仅开启「多任务模糊防窥」时无需解锁，但在多任务卡片中会遮盖屏幕内容。'}
                </Text>
              }
            >
              <Toggle
                isOn={privacyLockEnabled}
                onIsOnChange={(next) => void handleTogglePrivacyLock(next)}
              >
                <SettingsIconTitle
                  title={`${biometryTitle}隐私锁`}
                  systemName={biometryTitle.includes('指纹') ? 'touchid' : 'faceid'}
                  color="green"
                />
              </Toggle>
              {privacyLockEnabled ? (
                <Picker
                  label={<SettingsIconTitle title="自动锁定" systemName="lock.fill" color="blue" />}
                  selection={privacyGracePeriod}
                  onSelectionChange={(next: string) => {
                    selectionHaptic();
                    void handleSelectGracePeriod(next as PrivacyLockGracePeriod);
                  }}
                  modifiers={[pickerStyle('menu')]}
                >
                  {GRACE_OPTIONS.map((opt) => (
                    <Text key={opt.key} modifiers={[tag(opt.key)]}>
                      {opt.label}
                    </Text>
                  ))}
                </Picker>
              ) : (
                <Toggle
                  isOn={blurInAppSwitcher}
                  onIsOnChange={(next) => {
                    selectionHaptic();
                    void handleToggleBlurSwitcher(next);
                  }}
                >
                  <SettingsIconTitle
                    title="多任务模糊防窥"
                    systemName="eye.slash.fill"
                    color="indigo"
                  />
                </Toggle>
              )}
              <SettingsLinkRow
                title="屏蔽管理"
                systemName="hand.raised.fill"
                color="red"
                value={moderationCount > 0 ? `${moderationCount} 项` : '无'}
                onPress={() => router.push('/moderation')}
              />
            </Section>
          ) : (
            <Section title="隐私与安全">
              <SettingsLinkRow
                title="屏蔽管理"
                systemName="hand.raised.fill"
                color="red"
                value={moderationCount > 0 ? `${moderationCount} 项` : '无'}
                onPress={() => router.push('/moderation')}
              />
            </Section>
          )}

          {/* MARK: 通知 */}
          <Section
            title="通知"
            footer={
              <Text>
                {bgNotifyEnabled &&
                quietHours.enabled &&
                quietHours.startMinutes !== quietHours.endMinutes
                  ? `免打扰时段（${formatQuietRange(quietHours.startMinutes, quietHours.endMinutes)}）内所有通知静音不弹窗，仍保留桌面未读角标。`
                  : '由系统在后台定时检查新消息并推送本地通知，同步桌面角标，账号凭证仅保存在本机。'}
              </Text>
            }
          >
            <Toggle
              isOn={bgNotifyEnabled}
              onIsOnChange={(next) => void handleToggleBgNotifications(next)}
            >
              <SettingsIconTitle title="后台消息通知" systemName="bell.badge.fill" color="red" />
            </Toggle>
            <SettingsLinkRow
              title="关键词提醒"
              systemName="bell.and.waves.left.and.right.fill"
              color="orange"
              value={
                keywordAlerts.enabled && keywordAlerts.keywords.length > 0
                  ? `${keywordAlerts.keywords.length} 个关键词`
                  : '关'
              }
              onPress={() => router.push('/keyword-alerts')}
            />
            {bgNotifyEnabled ? (
              <Toggle
                isOn={quietHours.enabled}
                onIsOnChange={(next) => {
                  selectionHaptic();
                  void setQuietHoursSettings({ enabled: next });
                }}
              >
                <SettingsIconTitle
                  title="免打扰时段"
                  subtitle={
                    quietHours.enabled
                      ? formatQuietRange(quietHours.startMinutes, quietHours.endMinutes)
                      : '指定时段内静音不弹窗'
                  }
                  systemName="moon.fill"
                  color="indigo"
                />
              </Toggle>
            ) : null}
            {bgNotifyEnabled && quietHours.enabled ? (
              <>
                <HStack spacing={8}>
                  <SettingsIconTitle title="开始时间" systemName="clock.fill" color="blue" />
                  <Spacer />
                  <DatePicker
                    displayedComponents={['hourAndMinute']}
                    selection={minutesToTodayDate(quietHours.startMinutes)}
                    onDateChange={(date) => {
                      const next = date.getHours() * 60 + date.getMinutes();
                      if (next !== quietHours.startMinutes) {
                        selectionHaptic();
                        void setQuietHoursSettings({ startMinutes: next });
                      }
                    }}
                    modifiers={[datePickerStyle('compact'), labelsHidden()]}
                  />
                </HStack>
                <HStack spacing={8}>
                  <SettingsIconTitle
                    title="结束时间"
                    subtitle={quietHours.startMinutes > quietHours.endMinutes ? '次日' : undefined}
                    systemName="sunrise.fill"
                    color="orange"
                  />
                  <Spacer />
                  <DatePicker
                    displayedComponents={['hourAndMinute']}
                    selection={minutesToTodayDate(quietHours.endMinutes)}
                    onDateChange={(date) => {
                      const next = date.getHours() * 60 + date.getMinutes();
                      if (next !== quietHours.endMinutes) {
                        selectionHaptic();
                        void setQuietHoursSettings({ endMinutes: next });
                      }
                    }}
                    modifiers={[datePickerStyle('compact'), labelsHidden()]}
                  />
                </HStack>
              </>
            ) : null}
            {__DEV__ && bgNotifyEnabled ? (
              <SettingsLinkRow
                title="发送示例通知"
                systemName="paperplane.fill"
                color="blue"
                hideChevron
                onPress={() => void handleSendTestNotification()}
              />
            ) : null}
          </Section>

          {/* MARK: 存储 */}
          <Section title="存储">
            <SettingsLinkRow
              title="清理缓存"
              systemName="internaldrive.fill"
              color="gray"
              value={cacheSizeLabel}
              onPress={() => router.push('/storage')}
            />
          </Section>

          {/* MARK: 关于 */}
          <Section
            title="关于"
            footer={
              <Text>
                联系 {SUPPORT_EMAIL}。开发者会在 24
                小时内移除违规内容，并处理发布该内容的用户。NodeDock 是独立的非官方第三方 NodeSeek
                社区客户端，与 NodeSeek 官方无隶属关系；基于开源项目 lusfern/v2pal (MIT)
                构建与致谢。
              </Text>
            }
          >
            <SettingsLinkRow
              title="隐私政策"
              systemName="hand.raised.square.fill"
              color="indigo"
              onPress={() => router.push({ pathname: '/legal', params: { tab: 'privacy' } })}
            />
            <SettingsLinkRow
              title="反馈与支持"
              systemName="bubble.left.and.exclamationmark.bubble.right.fill"
              color="blue"
              onPress={() => router.push('/feedback')}
            />
            <SettingsLinkRow
              title="关于与鸣谢"
              systemName="info.circle.fill"
              color="teal"
              value={`v${appVersion}${currentUpdateLabel ? ` (${currentUpdateLabel})` : ''}`}
              onPress={() => router.push('/about')}
            />
            <SettingsLinkRow
              title="举报不良内容"
              systemName="envelope.fill"
              color="red"
              external
              onPress={() =>
                void Linking.openURL(`mailto:${SUPPORT_EMAIL}?subject=NodeDock%20举报不良内容`)
              }
            />
            <SettingsLinkRow
              title="给 NodeDock 评分"
              systemName="star.fill"
              color="yellow"
              value="App Store"
              external
              onPress={() => {
                const itmsUrl = `itms-apps://apps.apple.com/app/id${appStoreId}?action=write-review`;
                const webUrl = `https://apps.apple.com/app/nodedock/id${appStoreId}?action=write-review`;
                void Linking.openURL(itmsUrl).catch(() =>
                  Linking.openURL(webUrl).catch(() => toastError('无法打开 App Store')),
                );
              }}
            />
            <SettingsLinkRow
              title="用户协议与社区规范"
              systemName="doc.text.fill"
              color="gray"
              onPress={() => router.push({ pathname: '/legal', params: { tab: 'terms' } })}
            />
          </Section>

          {/* MARK: 退出登录 */}
          <Section footer={<Text>{DELETE_ACCOUNT_DISCLAIMER}</Text>}>
            <Button
              role="destructive"
              onPress={() =>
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
                )
              }
            >
              <HStack spacing={12}>
                <SettingsIcon systemName="trash.fill" color="red" />
                <Text modifiers={[foregroundStyle('#FF3B30')]}>删除账号</Text>
              </HStack>
            </Button>
          </Section>
          {isAuthenticated ? (
            <Section>
              <Button role="destructive" onPress={handleLogout}>
                <HStack spacing={12}>
                  <SettingsIcon systemName="rectangle.portrait.and.arrow.right" color="red" />
                  <Text modifiers={[foregroundStyle('#FF3B30')]}>退出登录</Text>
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
  avatar: {
    width: 48,
    height: 48,
    borderRadius: 24,
  },
  appIconPreview: {
    width: 28,
    height: 28,
    borderRadius: 7,
    borderWidth: StyleSheet.hairlineWidth,
  },
});
