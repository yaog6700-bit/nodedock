import Ionicons from '@react-native-vector-icons/ionicons';
import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import { Pressable, Switch, Text, View } from 'react-native';

import { ENABLE_IMAGE_UPLOAD } from '@/api';
import { openNativeSeekMailModal, useSeekMailEntry } from '@/hooks/useSeekMailEntry';
import { typography, type AppColors } from '@/theme/tokens';

import { styles } from './styles';

export interface ServicesAndCheckinSectionProps {
  colors: AppColors;
  imageServiceEnabled: boolean;
  imageServiceCustom: boolean;
  imageServiceUrl: string;
  imageServiceHasBuiltIn: boolean;
  nodeImageConfigured: boolean;
  hasWebSession: boolean;
  autoCheckinEnabled: boolean;
  autoCheckinRandomMode: boolean;
  onToggleAutoCheckin: (nextValue: boolean) => void;
  onToggleAutoCheckinRandom: (nextValue: boolean) => void;
}

export function ServicesAndCheckinSection({
  colors,
  imageServiceEnabled,
  imageServiceCustom,
  imageServiceUrl,
  imageServiceHasBuiltIn,
  nodeImageConfigured,
  hasWebSession,
  autoCheckinEnabled,
  autoCheckinRandomMode,
  onToggleAutoCheckin,
  onToggleAutoCheckinRandom,
}: ServicesAndCheckinSectionProps) {
  const seekMail = useSeekMailEntry();

  return (
    <>
      {/* Image Service */}
      <Text
        style={[typography.sectionHeader, styles.sectionTitle, { color: colors.textSecondary }]}
      >
        扩展服务
      </Text>
      <View style={[styles.card, { backgroundColor: colors.card }]}>
        <Pressable
          onPress={() => {
            void Haptics.selectionAsync();
            router.push('/image-service');
          }}
          style={({ pressed }) => [styles.actionRow, { opacity: pressed ? 0.6 : 1 }]}
        >
          <Ionicons name="sparkles-outline" size={18} color={colors.textSecondary} />
          <Text style={[typography.body, { color: colors.textPrimary, flex: 1 }]}>生图服务</Text>
          <Text style={[typography.metadata, { color: colors.textSecondary }]}>
            {!imageServiceEnabled
              ? '纯文字模式'
              : !imageServiceCustom
                ? imageServiceHasBuiltIn
                  ? '默认服务'
                  : '智能封面'
                : imageServiceUrl
                  ? '自定义'
                  : '自定义 · 未配置'}
          </Text>
          <Ionicons name="chevron-forward" size={16} color={colors.textTertiary} />
        </Pressable>

        {ENABLE_IMAGE_UPLOAD ? (
          <>
            <View style={[styles.divider, { backgroundColor: colors.divider }]} />

            <Pressable
              onPress={() => {
                void Haptics.selectionAsync();
                router.push('/nodeimage-config');
              }}
              style={({ pressed }) => [styles.actionRow, { opacity: pressed ? 0.6 : 1 }]}
            >
              <Ionicons name="cloud-upload-outline" size={18} color={colors.textSecondary} />
              <Text style={[typography.body, { color: colors.textPrimary, flex: 1 }]}>
                NodeImage 图床
              </Text>
              <Text style={[typography.metadata, { color: colors.textSecondary }]}>
                {nodeImageConfigured ? '已授权' : '未配置'}
              </Text>
              <Ionicons name="chevron-forward" size={16} color={colors.textTertiary} />
            </Pressable>
          </>
        ) : null}

        {seekMail.supported ? (
          <>
            <View style={[styles.divider, { backgroundColor: colors.divider }]} />

            <Pressable
              onPress={() => {
                void Haptics.selectionAsync();
                void openNativeSeekMailModal(colors.isDark);
              }}
              style={({ pressed }) => [styles.actionRow, { opacity: pressed ? 0.6 : 1 }]}
            >
              <Ionicons name="mail-outline" size={18} color={colors.textSecondary} />
              <Text style={[typography.body, { color: colors.textPrimary, flex: 1 }]}>
                NodeSeek 邮箱
              </Text>
              <Text style={[typography.metadata, { color: colors.textSecondary }]}>
                {seekMail.settingsValue}
              </Text>
              <Ionicons name="chevron-forward" size={16} color={colors.textTertiary} />
            </Pressable>
          </>
        ) : null}
      </View>

      {/* Auto Check-in */}
      <Text
        style={[typography.sectionHeader, styles.sectionTitle, { color: colors.textSecondary }]}
      >
        每日签到
      </Text>
      <View style={[styles.card, { backgroundColor: colors.card }]}>
        <View style={styles.actionRow}>
          <Ionicons name="calendar-outline" size={18} color={colors.textSecondary} />
          <Text style={[typography.body, { color: colors.textPrimary, flex: 1 }]}>自动签到</Text>
          <Switch
            value={autoCheckinEnabled}
            onValueChange={onToggleAutoCheckin}
            trackColor={{ false: colors.surface2, true: colors.brand }}
            ios_backgroundColor={colors.surface2}
          />
        </View>
        <View style={[styles.divider, { backgroundColor: colors.divider }]} />
        <View style={styles.actionRow}>
          <Ionicons name="dice-outline" size={18} color={colors.textSecondary} />
          <View style={{ flex: 1, gap: 2 }}>
            <Text style={[typography.body, { color: colors.textPrimary }]}>随机试试手气</Text>
            <Text style={[typography.metadata, { color: colors.textTertiary }]}>
              {autoCheckinRandomMode ? '当前：随机抽取每日鸡腿奖励' : '当前：固定领取保底 5 个鸡腿'}
            </Text>
          </View>
          <Switch
            value={autoCheckinRandomMode}
            onValueChange={onToggleAutoCheckinRandom}
            trackColor={{ false: colors.surface2, true: colors.brand }}
            ios_backgroundColor={colors.surface2}
          />
        </View>
        <Text style={[typography.metadata, { color: colors.textTertiary }]}>
          {hasWebSession
            ? '按北京时间每日 00:00 后在打开应用或返回前台时自动领取鸡腿奖励，已签到时不打扰。'
            : '按北京时间每日 00:00 后自动领取鸡腿奖励，需先登录 NodeSeek 账号。'}
        </Text>
      </View>
    </>
  );
}
