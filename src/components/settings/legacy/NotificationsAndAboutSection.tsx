import Ionicons from '@react-native-vector-icons/ionicons';
import Constants from 'expo-constants';
import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import { ActivityIndicator, Linking, Platform, Pressable, Switch, Text, View } from 'react-native';

import { QuietHoursTimePicker } from '@/components/QuietHoursTimePicker';
import { setQuietHoursSettings, useQuietHoursSettings } from '@/services/backgroundNotifications';
import { formatQuietRange } from '@/services/quietHours';
import { typography, type AppColors } from '@/theme/tokens';
import { DELETE_ACCOUNT_DISCLAIMER } from '@/utils/accountDeletion';
import { SUPPORT_EMAIL } from '@/utils/moderationActions';
import { toastError } from '@/utils/toast';

import { styles } from './styles';

export interface NotificationsAndAboutSectionProps {
  colors: AppColors;
  bgNotifyEnabled: boolean;
  togglingNotify: boolean;
  onToggleBgNotifications: (nextValue: boolean) => void;
  onSendTestNotification: () => void;
  cacheSizeLabel: string;
  onOpenStorage: () => void;
  moderationCount: number;
  appVersion: string;
  currentUpdateLabel: string | null;
  checkingUpdate: boolean;
  onCheckUpdate: () => void;
  isAuthenticated: boolean;
  onLogout: () => void;
  onDeleteAccount: () => void;
}

export function NotificationsAndAboutSection({
  colors,
  bgNotifyEnabled,
  togglingNotify,
  onToggleBgNotifications,
  onSendTestNotification,
  cacheSizeLabel,
  onOpenStorage,
  moderationCount,
  appVersion,
  currentUpdateLabel,
  checkingUpdate,
  onCheckUpdate,
  isAuthenticated,
  onLogout,
  onDeleteAccount,
}: NotificationsAndAboutSectionProps) {
  const { settings: quietHours } = useQuietHoursSettings();
  const appStoreId =
    (Constants.expoConfig?.extra as { appStoreId?: string } | undefined)?.appStoreId ||
    '6846087574';

  return (
    <>
      {Platform.OS !== 'web' ? (
        <>
          {/* Notifications */}
          <Text
            style={[typography.sectionHeader, styles.sectionTitle, { color: colors.textSecondary }]}
          >
            消息通知
          </Text>
          <View style={[styles.card, { backgroundColor: colors.card }]}>
            <View style={styles.actionRow}>
              <Ionicons name="notifications-outline" size={18} color={colors.textSecondary} />
              <Text style={[typography.body, { color: colors.textPrimary, flex: 1 }]}>
                后台消息通知
              </Text>
              <Switch
                value={bgNotifyEnabled}
                disabled={togglingNotify}
                onValueChange={onToggleBgNotifications}
                trackColor={{ false: colors.surface2, true: colors.brand }}
                ios_backgroundColor={colors.surface2}
              />
            </View>
            <Text style={[typography.metadata, { color: colors.textTertiary }]}>
              由系统在后台定时检查新消息并弹出本地通知，同步更新桌面角标，账号凭证仅保存在本机。
            </Text>
            {bgNotifyEnabled ? (
              <>
                <View style={[styles.divider, { backgroundColor: colors.divider }]} />
                <View style={styles.actionRow}>
                  <Ionicons name="moon-outline" size={18} color={colors.textSecondary} />
                  <View style={{ flex: 1, gap: 2 }}>
                    <Text style={[typography.body, { color: colors.textPrimary }]}>免打扰时段</Text>
                    <Text style={[typography.metadata, { color: colors.textTertiary }]}>
                      {!quietHours.enabled
                        ? '开启后在指定时段内静音不弹窗'
                        : quietHours.startMinutes === quietHours.endMinutes
                          ? '开始与结束时间相同，暂不生效'
                          : `${formatQuietRange(quietHours.startMinutes, quietHours.endMinutes)} 所有通知静音（仍保留角标）`}
                    </Text>
                  </View>
                  <Switch
                    value={quietHours.enabled}
                    onValueChange={(enabled) => {
                      void Haptics.selectionAsync();
                      void setQuietHoursSettings({ enabled });
                    }}
                    trackColor={{ false: colors.surface2, true: colors.brand }}
                    ios_backgroundColor={colors.surface2}
                  />
                </View>
                {quietHours.enabled ? (
                  <QuietHoursTimePicker
                    startMinutes={quietHours.startMinutes}
                    endMinutes={quietHours.endMinutes}
                    onChangeStart={(startMinutes) => void setQuietHoursSettings({ startMinutes })}
                    onChangeEnd={(endMinutes) => void setQuietHoursSettings({ endMinutes })}
                  />
                ) : null}
              </>
            ) : null}
            {__DEV__ && bgNotifyEnabled ? (
              <>
                <View style={[styles.divider, { backgroundColor: colors.divider }]} />
                <Pressable
                  onPress={onSendTestNotification}
                  style={({ pressed }) => [styles.actionRow, { opacity: pressed ? 0.6 : 1 }]}
                >
                  <Ionicons name="paper-plane-outline" size={18} color={colors.brand} />
                  <Text style={[typography.body, { color: colors.brand, flex: 1 }]}>
                    发送示例通知
                  </Text>
                  <Ionicons name="chevron-forward" size={16} color={colors.textTertiary} />
                </Pressable>
              </>
            ) : null}
          </View>
        </>
      ) : null}

      {/* Data & Cache */}
      <Text
        style={[typography.sectionHeader, styles.sectionTitle, { color: colors.textSecondary }]}
      >
        数据与缓存
      </Text>
      <View style={[styles.card, { backgroundColor: colors.card }]}>
        <Pressable
          onPress={onOpenStorage}
          style={({ pressed }) => [styles.actionRow, { opacity: pressed ? 0.6 : 1 }]}
        >
          <Ionicons name="trash-bin-outline" size={18} color={colors.textSecondary} />
          <Text style={[typography.body, { color: colors.textPrimary, flex: 1 }]}>清理缓存</Text>
          <Text style={[typography.metadata, { color: colors.textSecondary }]}>
            {cacheSizeLabel}
          </Text>
          <Ionicons name="chevron-forward" size={16} color={colors.textTertiary} />
        </Pressable>
      </View>

      {/* Safety & Legal */}
      <Text
        style={[typography.sectionHeader, styles.sectionTitle, { color: colors.textSecondary }]}
      >
        安全与关于
      </Text>
      <View style={[styles.card, { backgroundColor: colors.card }]}>
        <Pressable
          onPress={() => {
            void Haptics.selectionAsync();
            router.push('/moderation');
          }}
          style={({ pressed }) => [styles.actionRow, { opacity: pressed ? 0.6 : 1 }]}
        >
          <Ionicons name="shield-checkmark-outline" size={18} color={colors.textSecondary} />
          <Text style={[typography.body, { color: colors.textPrimary, flex: 1 }]}>屏蔽管理</Text>
          <Text style={[typography.metadata, { color: colors.textSecondary }]}>
            {moderationCount > 0 ? `${moderationCount} 项` : '无'}
          </Text>
          <Ionicons name="chevron-forward" size={16} color={colors.textTertiary} />
        </Pressable>

        <View style={[styles.divider, { backgroundColor: colors.divider }]} />

        <Pressable
          onPress={() => {
            void Haptics.selectionAsync();
            router.push({ pathname: '/legal', params: { tab: 'privacy' } });
          }}
          style={({ pressed }) => [styles.actionRow, { opacity: pressed ? 0.6 : 1 }]}
        >
          <Ionicons name="lock-closed-outline" size={18} color={colors.textSecondary} />
          <Text style={[typography.body, { color: colors.textPrimary, flex: 1 }]}>隐私政策</Text>
          <Ionicons name="chevron-forward" size={16} color={colors.textTertiary} />
        </Pressable>

        <View style={[styles.divider, { backgroundColor: colors.divider }]} />

        <Pressable
          onPress={() => {
            void Haptics.selectionAsync();
            router.push({ pathname: '/legal', params: { tab: 'terms' } });
          }}
          style={({ pressed }) => [styles.actionRow, { opacity: pressed ? 0.6 : 1 }]}
        >
          <Ionicons name="document-text-outline" size={18} color={colors.textSecondary} />
          <Text style={[typography.body, { color: colors.textPrimary, flex: 1 }]}>
            用户协议与社区规范
          </Text>
          <Ionicons name="chevron-forward" size={16} color={colors.textTertiary} />
        </Pressable>

        <View style={[styles.divider, { backgroundColor: colors.divider }]} />

        {Platform.OS === 'ios' ? (
          <>
            <Pressable
              onPress={() => {
                void Haptics.selectionAsync();
                const reviewUrl = `https://apps.apple.com/app/nodedock/id${appStoreId}?action=write-review`;
                void Linking.openURL(reviewUrl).catch(() => toastError('无法打开 App Store'));
              }}
              style={({ pressed }) => [styles.actionRow, { opacity: pressed ? 0.6 : 1 }]}
            >
              <Ionicons name="star-outline" size={18} color={colors.textSecondary} />
              <Text style={[typography.body, { color: colors.textPrimary, flex: 1 }]}>
                给 NodeDock 评分
              </Text>
              <Text style={[typography.metadata, { color: colors.textSecondary }]}>App Store</Text>
              <Ionicons name="open-outline" size={15} color={colors.textTertiary} />
            </Pressable>
            <View style={[styles.divider, { backgroundColor: colors.divider }]} />
          </>
        ) : null}

        <Pressable
          onPress={() => {
            void Haptics.selectionAsync();
            router.push('/about');
          }}
          style={({ pressed }) => [styles.actionRow, { opacity: pressed ? 0.6 : 1 }]}
        >
          <Ionicons name="information-circle-outline" size={18} color={colors.textSecondary} />
          <Text style={[typography.body, { color: colors.textPrimary, flex: 1 }]}>关于与鸣谢</Text>
          <Text style={[typography.metadata, { color: colors.textSecondary }]}>
            {`v${appVersion}`}
          </Text>
          <Ionicons name="chevron-forward" size={15} color={colors.textTertiary} />
        </Pressable>

        <View style={[styles.divider, { backgroundColor: colors.divider }]} />

        <Pressable
          onPress={() => {
            void Haptics.selectionAsync();
            void Linking.openURL(`mailto:${SUPPORT_EMAIL}?subject=NodeDock%20举报不良内容`);
          }}
          style={({ pressed }) => [styles.actionRow, { opacity: pressed ? 0.6 : 1 }]}
        >
          <Ionicons name="mail-outline" size={18} color={colors.textSecondary} />
          <Text style={[typography.body, { color: colors.textPrimary, flex: 1 }]}>
            举报不良内容
          </Text>
          <Ionicons name="open-outline" size={15} color={colors.textTertiary} />
        </Pressable>

        <View style={[styles.divider, { backgroundColor: colors.divider }]} />

        <Pressable
          onPress={() => {
            void Haptics.selectionAsync();
            router.push('/feedback');
          }}
          style={({ pressed }) => [styles.actionRow, { opacity: pressed ? 0.6 : 1 }]}
        >
          <Ionicons name="chatbox-ellipses-outline" size={18} color={colors.textSecondary} />
          <Text style={[typography.body, { color: colors.textPrimary, flex: 1 }]}>反馈与支持</Text>
          <Text style={[typography.metadata, { color: colors.textSecondary }]}>GitHub Issues</Text>
          <Ionicons name="chevron-forward" size={15} color={colors.textTertiary} />
        </Pressable>

        <View style={[styles.divider, { backgroundColor: colors.divider }]} />

        <View style={styles.kvRow}>
          <Text style={[typography.body, { color: colors.textPrimary }]}>当前版本</Text>
          <Text style={[typography.body, { color: colors.textSecondary }]}>
            v{appVersion}
            {currentUpdateLabel ? ` (${currentUpdateLabel})` : ''}
          </Text>
        </View>

        {Platform.OS === 'android' ? (
          <>
            <View style={[styles.divider, { backgroundColor: colors.divider }]} />
            <Pressable
              onPress={onCheckUpdate}
              disabled={checkingUpdate}
              style={({ pressed }) => [
                styles.actionRow,
                { opacity: pressed || checkingUpdate ? 0.6 : 1 },
              ]}
            >
              <Ionicons name="cloud-download-outline" size={18} color={colors.textSecondary} />
              <Text style={[typography.body, { color: colors.textPrimary, flex: 1 }]}>
                检查更新
              </Text>
              {checkingUpdate ? (
                <ActivityIndicator size="small" color={colors.brand} />
              ) : (
                <Ionicons name="chevron-forward" size={16} color={colors.textTertiary} />
              )}
            </Pressable>
          </>
        ) : null}
      </View>

      <Text style={[typography.metadata, styles.disclaimerText, { color: colors.textTertiary }]}>
        联系 {SUPPORT_EMAIL}。开发者会在 24 小时内移除违规内容，并处理发布该内容的用户。NodeDock
        是独立的非官方第三方 NodeSeek 社区客户端，与 NodeSeek 官方无隶属关系；基于开源项目
        lusfern/v2pal (MIT) 构建与致谢。
      </Text>

      <Pressable
        onPress={onDeleteAccount}
        style={({ pressed }) => [
          styles.bottomLogoutBtn,
          { backgroundColor: colors.card, opacity: pressed ? 0.7 : 1 },
        ]}
      >
        <Ionicons name="trash-outline" size={18} color={colors.alert} />
        <Text style={[typography.button, { color: colors.alert }]}>删除账号</Text>
      </Pressable>

      <Text style={[typography.metadata, styles.disclaimerText, { color: colors.textTertiary }]}>
        {DELETE_ACCOUNT_DISCLAIMER}
      </Text>

      {isAuthenticated ? (
        <Pressable
          onPress={onLogout}
          style={({ pressed }) => [
            styles.bottomLogoutBtn,
            {
              backgroundColor: colors.card,
              opacity: pressed ? 0.7 : 1,
            },
          ]}
        >
          <Ionicons name="log-out-outline" size={18} color={colors.alert} />
          <Text style={[typography.button, { color: colors.alert }]}>退出登录</Text>
        </Pressable>
      ) : null}
    </>
  );
}
