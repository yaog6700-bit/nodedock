import Ionicons from '@react-native-vector-icons/ionicons';
import * as Haptics from 'expo-haptics';
import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { Pressable, Switch, Text, View } from 'react-native';

import { typography, type AppColors } from '@/theme/tokens';
import {
  getNativePrivacyLockState,
  isPrivacyLockSupported,
  setNativeBlurInAppSwitcher,
  setNativePrivacyLockGracePeriod,
  toggleNativePrivacyLock,
  type PrivacyLockGracePeriod,
} from '@/utils/cookieBridge';

import { styles } from './styles';

export interface PrivacyLockSectionProps {
  colors: AppColors;
}

export function PrivacyLockSection({ colors }: PrivacyLockSectionProps) {
  const privacySupported = isPrivacyLockSupported();
  const [privacyLockEnabled, setPrivacyLockEnabled] = useState(false);
  const [privacyGracePeriod, setPrivacyGracePeriod] = useState<PrivacyLockGracePeriod>('immediate');
  const [blurInAppSwitcher, setBlurInAppSwitcher] = useState(false);
  const [biometryTitle, setBiometryTitle] = useState('面容 ID');
  const [togglingPrivacyLock, setTogglingPrivacyLock] = useState(false);

  useFocusEffect(
    useCallback(() => {
      if (!privacySupported) return;
      let active = true;
      void getNativePrivacyLockState().then((state) => {
        if (!active) return;
        setPrivacyLockEnabled(state.enabled);
        setPrivacyGracePeriod(state.gracePeriod);
        setBlurInAppSwitcher(state.blurInAppSwitcher);
        if (state.biometryTitle) {
          setBiometryTitle(state.biometryTitle);
        }
      });
      return () => {
        active = false;
      };
    }, [privacySupported]),
  );

  const handleTogglePrivacyLock = async (wantEnable: boolean) => {
    if (togglingPrivacyLock) return;
    setTogglingPrivacyLock(true);
    try {
      const result = await toggleNativePrivacyLock(wantEnable);
      setPrivacyLockEnabled(result.state.enabled);
      setPrivacyGracePeriod(result.state.gracePeriod);
      setBlurInAppSwitcher(result.state.blurInAppSwitcher);
      if (result.state.biometryTitle) {
        setBiometryTitle(result.state.biometryTitle);
      }
    } finally {
      setTogglingPrivacyLock(false);
    }
  };

  const handleSelectGracePeriod = async (nextPeriod: PrivacyLockGracePeriod) => {
    void Haptics.selectionAsync();
    setPrivacyGracePeriod(nextPeriod);
    const state = await setNativePrivacyLockGracePeriod(nextPeriod);
    setPrivacyGracePeriod(state.gracePeriod);
  };

  const handleToggleBlurSwitcher = async (nextVal: boolean) => {
    void Haptics.selectionAsync();
    setBlurInAppSwitcher(nextVal);
    const state = await setNativeBlurInAppSwitcher(nextVal);
    setBlurInAppSwitcher(state.blurInAppSwitcher);
  };

  if (!privacySupported) {
    return null;
  }

  return (
    <>
      {/* Privacy Lock & Multitasking Blur Shield (Ported 1:1 from Qingbo) */}
      <Text
        style={[typography.sectionHeader, styles.sectionTitle, { color: colors.textSecondary }]}
      >
        隐私锁与防窥保护
      </Text>
      <View style={[styles.card, { backgroundColor: colors.card }]}>
        <View style={styles.actionRow}>
          <Ionicons name="scan-outline" size={18} color={colors.textSecondary} />
          <Text style={[typography.body, { color: colors.textPrimary, flex: 1 }]}>
            {`${biometryTitle} / 锁屏密码隐私锁`}
          </Text>
          <Switch
            value={privacyLockEnabled}
            disabled={togglingPrivacyLock}
            onValueChange={(val) => void handleTogglePrivacyLock(val)}
            trackColor={{ false: colors.surface2, true: colors.brand }}
            ios_backgroundColor={colors.surface2}
          />
        </View>

        <View style={[styles.divider, { backgroundColor: colors.divider }]} />

        {privacyLockEnabled ? (
          <>
            <Text style={[typography.metadata, { color: colors.textSecondary }]}>自动锁定策略</Text>
            <View style={styles.optionRow}>
              {(
                [
                  { key: 'immediate', label: '立即锁定' },
                  { key: 'after1Minute', label: '1 分钟后' },
                  { key: 'after5Minutes', label: '5 分钟后' },
                ] as { key: PrivacyLockGracePeriod; label: string }[]
              ).map((opt) => {
                const active = privacyGracePeriod === opt.key;
                return (
                  <Pressable
                    key={opt.key}
                    onPress={() => void handleSelectGracePeriod(opt.key)}
                    style={[
                      styles.optionPill,
                      {
                        backgroundColor: active ? colors.brand : colors.surface2,
                      },
                    ]}
                  >
                    <Text
                      style={[
                        typography.nodePill,
                        styles.optionText,
                        { color: active ? '#FFFFFF' : colors.textPrimary },
                      ]}
                    >
                      {opt.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </>
        ) : (
          <View style={styles.actionRow}>
            <Ionicons name="eye-off-outline" size={18} color={colors.textSecondary} />
            <Text style={[typography.body, { color: colors.textPrimary, flex: 1 }]}>
              后台多任务切换卡片高斯模糊防窥
            </Text>
            <Switch
              value={blurInAppSwitcher}
              onValueChange={(val) => void handleToggleBlurSwitcher(val)}
              trackColor={{ false: colors.surface2, true: colors.brand }}
              ios_backgroundColor={colors.surface2}
            />
          </View>
        )}

        <Text style={[typography.metadata, { color: colors.textTertiary }]}>
          {privacyLockEnabled
            ? `开启隐私锁后，冷启动或按所选策略从后台返回时需验证${biometryTitle}或锁屏密码，且切至 iOS 多任务后台时自动叠加高斯模糊遮罩。`
            : '仅开启「后台多任务切换卡片高斯模糊防窥」时，无需每次解锁，但上滑进入 iOS 多任务卡片列表时会自动遮盖屏幕内容。'}
        </Text>
      </View>
    </>
  );
}
