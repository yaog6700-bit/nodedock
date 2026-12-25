import Ionicons from '@react-native-vector-icons/ionicons';
import * as Haptics from 'expo-haptics';
import { Image } from 'expo-image';
import { router, Stack } from 'expo-router';
import { SymbolView, type SFSymbol } from 'expo-symbols';
import React, { useEffect, useState } from 'react';
import { BackHandler, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import Animated, {
  cancelAnimation,
  Easing,
  FadeInDown,
  interpolate,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withSequence,
  withTiming,
  ZoomIn,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { getCurrentAppIconAsset } from '@/components/app-icon-picker';
import { useModeration } from '@/store/ModerationProvider';
import { useAppTheme } from '@/theme/ThemeProvider';
import { radius } from '@/theme/tokens';
import { SUPPORT_EMAIL } from '@/utils/moderationActions';

interface WelcomeFeatureItem {
  key: string;
  sfSymbol: SFSymbol;
  ionicon: React.ComponentProps<typeof Ionicons>['name'];
  tint: string;
  title: string;
  description: string;
}

const FEATURES: readonly WelcomeFeatureItem[] = [
  {
    key: 'client',
    sfSymbol: 'sparkles',
    ionicon: 'sparkles',
    tint: '#007AFF',
    title: '纯粹原生社区体验',
    description:
      'NodeDock 是独立的第三方 NodeSeek 客户端。社区帖子与回复均由用户发布，不代表本应用立场。',
  },
  {
    key: 'zero-tolerance',
    sfSymbol: 'hand.raised.fill',
    ionicon: 'hand-left',
    tint: '#FF9500',
    title: '零容忍内容规范与一键屏蔽',
    description:
      '严禁违法、色情、骚扰、仇恨言论与垃圾广告。你可随时举报或屏蔽不当内容与用户，立即从信息流隐藏。',
  },
  {
    key: 'response',
    sfSymbol: 'checkmark.shield.fill',
    ionicon: 'shield-checkmark',
    tint: '#34C759',
    title: '24 小时举报核查响应',
    description: `收到举报后，开发者（${SUPPORT_EMAIL}）将在 24 小时内核查移除违规内容并处理违规发布者。`,
  },
];

export default function WelcomeAgreementScreen() {
  const { colors, typography } = useAppTheme();
  const { eulaAccepted, acceptEula } = useModeration();
  const insets = useSafeAreaInsets();
  const reducedMotion = useReducedMotion();
  const [submitting, setSubmitting] = useState(false);
  const [appIcon] = useState(() => getCurrentAppIconAsset());

  const haloPulse = useSharedValue(0);

  useEffect(() => {
    if (reducedMotion) {
      haloPulse.set(0);
      return;
    }
    haloPulse.set(
      withRepeat(
        withSequence(
          withTiming(1, { duration: 2400, easing: Easing.inOut(Easing.quad) }),
          withTiming(0, { duration: 2400, easing: Easing.inOut(Easing.quad) }),
        ),
        -1,
        false,
      ),
    );
    return () => {
      cancelAnimation(haloPulse);
    };
  }, [haloPulse, reducedMotion]);

  useEffect(() => {
    if (Platform.OS !== 'android' || eulaAccepted) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => true);
    return () => sub.remove();
  }, [eulaAccepted]);

  const haloAnimatedStyle = useAnimatedStyle(() => ({
    opacity: interpolate(haloPulse.value, [0, 1], [0.22, 0.46]),
    transform: [{ scale: interpolate(haloPulse.value, [0, 1], [0.96, 1.14]) }],
  }));

  const handleOpenLegal = (tab: 'terms' | 'privacy') => {
    void Haptics.selectionAsync();
    router.push({ pathname: '/legal', params: { tab } });
  };

  const handleAccept = async () => {
    if (submitting) return;
    setSubmitting(true);
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    await acceptEula();
    if (router.canDismiss()) {
      router.dismiss();
    } else if (router.canGoBack()) {
      router.back();
    } else {
      router.replace('/');
    }
  };

  const sheetBg = colors.isDark ? colors.card : '#FFFFFF';

  return (
    <View style={[styles.root, { backgroundColor: sheetBg }]}>
      <Stack.Screen
        options={{
          title: '欢迎使用 NodeDock',
          headerShown: false,
          gestureEnabled: eulaAccepted,
        }}
      />

      <ScrollView
        style={styles.scroll}
        contentContainerStyle={[
          styles.scrollContent,
          { paddingTop: Platform.OS === 'ios' ? 42 : Math.max(insets.top, 24) + 20 },
        ]}
        showsVerticalScrollIndicator={false}
        bounces
      >
        {/* Hero App Icon with Breathing Brand Halo */}
        <Animated.View
          entering={
            reducedMotion ? undefined : ZoomIn.duration(420).springify().damping(17).stiffness(160)
          }
          style={styles.heroWrap}
        >
          <View style={styles.iconStage}>
            <Animated.View
              pointerEvents="none"
              style={[styles.iconHalo, { backgroundColor: colors.brand }, haloAnimatedStyle]}
            />
            <View
              style={[
                styles.iconShadowBox,
                {
                  shadowColor: colors.isDark ? '#000000' : colors.brand,
                  borderColor: colors.isDark ? 'rgba(255, 255, 255, 0.14)' : 'rgba(0, 0, 0, 0.08)',
                },
              ]}
            >
              <Image source={appIcon.source} style={styles.appIcon} contentFit="cover" />
            </View>
          </View>
        </Animated.View>

        {/* Apple-style Two-line Welcome Title */}
        <Animated.View
          entering={
            reducedMotion ? undefined : FadeInDown.delay(70).springify().damping(19).stiffness(155)
          }
          style={styles.titleBlock}
        >
          <Text style={[styles.welcomeEyebrow, { color: colors.textSecondary }]}>欢迎使用</Text>
          <Text style={[styles.brandHeading, { color: colors.brand }]}>NodeDock</Text>
          <Text style={[typography.body, styles.subtitle, { color: colors.textSecondary }]}>
            开始探索前，请确认以下社区使用规范
          </Text>
        </Animated.View>

        {/* Staggered Feature / Policy Rows */}
        <View style={styles.featureList}>
          {FEATURES.map((item, index) => {
            const tintColor = item.key === 'client' ? colors.brand : item.tint;
            return (
              <Animated.View
                key={item.key}
                entering={
                  reducedMotion
                    ? undefined
                    : FadeInDown.delay(150 + index * 85)
                        .springify()
                        .damping(19)
                        .stiffness(155)
                }
                style={styles.featureRow}
              >
                <View style={[styles.featureIconBadge, { backgroundColor: `${tintColor}1A` }]}>
                  {Platform.OS === 'ios' ? (
                    <SymbolView
                      name={item.sfSymbol}
                      size={22}
                      tintColor={tintColor}
                      weight="semibold"
                    />
                  ) : (
                    <Ionicons name={item.ionicon} size={22} color={tintColor} />
                  )}
                </View>
                <View style={styles.featureTextCol}>
                  <Text style={[styles.featureTitle, { color: colors.textPrimary }]}>
                    {item.title}
                  </Text>
                  <Text style={[styles.featureDesc, { color: colors.textSecondary }]}>
                    {item.description}
                  </Text>
                </View>
              </Animated.View>
            );
          })}
        </View>
      </ScrollView>

      {/* Bottom Pinned Legal Links + Primary CTA */}
      <Animated.View
        entering={
          reducedMotion ? undefined : FadeInDown.delay(410).springify().damping(20).stiffness(160)
        }
        style={[
          styles.footer,
          {
            backgroundColor: sheetBg,
            borderTopColor: colors.divider,
            paddingBottom: Math.max(insets.bottom, 20) + 4,
          },
        ]}
      >
        <View style={styles.legalNoticeWrap}>
          {Platform.OS === 'ios' ? (
            <SymbolView
              name="lock.shield.fill"
              size={18}
              tintColor={colors.brand}
              style={styles.privacySymbol}
            />
          ) : (
            <Ionicons name="lock-closed" size={16} color={colors.brand} />
          )}
          <Text style={[styles.legalCaption, { color: colors.textSecondary }]}>
            点击「同意并继续」即表示你已阅读并同意{' '}
            <Text
              onPress={() => handleOpenLegal('terms')}
              style={[styles.legalLink, { color: colors.brand }]}
            >
              《用户协议与社区规范》
            </Text>{' '}
            及{' '}
            <Text
              onPress={() => handleOpenLegal('privacy')}
              style={[styles.legalLink, { color: colors.brand }]}
            >
              《隐私政策》
            </Text>
            。你的登录凭证仅加密保存在本机设备中。
          </Text>
        </View>

        <Pressable
          onPress={() => void handleAccept()}
          disabled={submitting}
          accessibilityRole="button"
          accessibilityLabel="同意并继续"
          style={({ pressed }) => [
            styles.primaryButton,
            {
              backgroundColor: pressed ? colors.brandPressed : colors.brand,
              transform: [{ scale: pressed ? 0.985 : 1 }],
            },
          ]}
        >
          <Text style={styles.primaryButtonText} allowFontScaling={false}>
            同意并继续
          </Text>
        </Pressable>
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  scroll: {
    flex: 1,
  },
  scrollContent: {
    paddingHorizontal: 28,
    paddingBottom: 28,
  },
  heroWrap: {
    alignItems: 'center',
    marginBottom: 18,
  },
  iconStage: {
    width: 104,
    height: 104,
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconHalo: {
    position: 'absolute',
    width: 96,
    height: 96,
    borderRadius: 30,
    borderCurve: 'continuous',
  },
  iconShadowBox: {
    width: 78,
    height: 78,
    borderRadius: 20,
    borderCurve: 'continuous',
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
    shadowOpacity: 0.22,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 8 },
    elevation: 8,
  },
  appIcon: {
    width: '100%',
    height: '100%',
  },
  titleBlock: {
    alignItems: 'center',
    marginBottom: 32,
  },
  welcomeEyebrow: {
    fontSize: 22,
    fontWeight: '700',
    letterSpacing: -0.3,
    lineHeight: 28,
  },
  brandHeading: {
    fontSize: 34,
    fontWeight: '800',
    letterSpacing: -0.7,
    lineHeight: 41,
    marginTop: 1,
  },
  subtitle: {
    marginTop: 8,
    textAlign: 'center',
    fontSize: 15,
    lineHeight: 21,
  },
  featureList: {
    gap: 24,
  },
  featureRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 16,
  },
  featureIconBadge: {
    width: 44,
    height: 44,
    borderRadius: 13,
    borderCurve: 'continuous',
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 2,
    flexShrink: 0,
  },
  featureTextCol: {
    flex: 1,
    gap: 4,
  },
  featureTitle: {
    fontSize: 16,
    fontWeight: '700',
    lineHeight: 21,
    letterSpacing: -0.2,
  },
  featureDesc: {
    fontSize: 14,
    lineHeight: 20,
  },
  footer: {
    paddingHorizontal: 24,
    paddingTop: 14,
    borderTopWidth: StyleSheet.hairlineWidth,
    gap: 14,
  },
  legalNoticeWrap: {
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 6,
  },
  privacySymbol: {
    marginBottom: 1,
  },
  legalCaption: {
    fontSize: 12,
    lineHeight: 17.5,
    textAlign: 'center',
  },
  legalLink: {
    fontWeight: '600',
  },
  primaryButton: {
    height: 52,
    borderRadius: radius.card,
    borderCurve: 'continuous',
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryButtonText: {
    color: '#FFFFFF',
    fontSize: 17,
    fontWeight: '700',
    letterSpacing: 0.2,
  },
});
