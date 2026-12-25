import { ColorPicker as SwiftUIColorPicker, Host as SwiftUIHost } from '@expo/ui/swift-ui';
import Ionicons from '@react-native-vector-icons/ionicons';
import * as Haptics from 'expo-haptics';
import { Image, type ImageProps } from 'expo-image';
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Alert, Platform, Pressable, Switch, Text, TextInput, View } from 'react-native';

import { NativeSegmentedControl } from '@/components/NativeSegmentedControl';
import { ReadingPreview } from '@/components/ReadingPreview';
import {
  setClipboardLinkDetect,
  setImageWifiOnly,
  setListSwipeActions,
  setSilentChallengeVerify,
  useDevicePrefs,
} from '@/store/devicePrefs';
import type {
  ContentImageMode,
  ExternalLinkMode,
  FontSizeMode,
  ReplyDisplayMode,
  ThemeMode,
  ViewMode,
} from '@/theme/ThemeProvider';
import {
  ACCENT_COLOR_PRESETS,
  normalizeHexColor,
  typography,
  type AccentColorValue,
  type AppColors,
  type AppTypography,
} from '@/theme/tokens';
import {
  getNativeLaunchAnimationEnabled,
  isLaunchAnimationSupported,
  setNativeLaunchAnimationEnabled,
} from '@/utils/cookieBridge';

import { styles } from './styles';

export interface AppearanceSectionProps {
  colors: AppColors;
  scaledTypography: AppTypography;
  themeMode: ThemeMode;
  setThemeMode: (mode: ThemeMode) => void;
  viewMode: ViewMode;
  setViewMode: (mode: ViewMode) => void;
  showTopicPreview: boolean;
  setShowTopicPreview: (enabled: boolean) => void;
  replyDisplayMode: ReplyDisplayMode;
  setReplyDisplayMode: (mode: ReplyDisplayMode) => void;
  fontSizeMode: FontSizeMode;
  setFontSizeMode: (mode: FontSizeMode) => void;
  accentColor: AccentColorValue;
  setAccentColor: (value: AccentColorValue) => void;
  externalLinkMode: ExternalLinkMode;
  setExternalLinkMode: (mode: ExternalLinkMode) => void;
  showHotTopics: boolean;
  setShowHotTopics: (enabled: boolean) => void;
  contentImageMode: ContentImageMode;
  setContentImageMode: (mode: ContentImageMode) => void;
  currentAppIconSource: ImageProps['source'];
}

export function AppearanceSection({
  colors,
  scaledTypography,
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
  currentAppIconSource,
}: AppearanceSectionProps) {
  const [hexInput, setHexInput] = useState(colors.brand);

  useEffect(() => {
    setHexInput(colors.brand.toUpperCase());
  }, [colors.brand]);

  const parsedHexPreview = normalizeHexColor(hexInput);

  const handleApplyHexColor = () => {
    const normalized = normalizeHexColor(hexInput);
    if (!normalized) {
      Alert.alert('颜色格式无效', '请输入 6 位十六进制颜色代码，例如 #2E8B57');
      return;
    }
    void Haptics.selectionAsync();
    setAccentColor(normalized);
  };

  const handleNativeColorPick = (value: string) => {
    const normalized = normalizeHexColor(value);
    if (normalized) {
      setAccentColor(normalized);
    }
  };

  return (
    <>
      <Text
        style={[typography.sectionHeader, styles.sectionTitle, { color: colors.textSecondary }]}
      >
        外观与阅读
      </Text>
      <View style={[styles.card, { backgroundColor: colors.card }]}>
        <Text style={[typography.metadata, { color: colors.textSecondary }]}>主题模式</Text>
        <View style={styles.optionRow}>
          {(
            [
              { key: 'system', label: '跟随系统' },
              { key: 'light', label: '浅色' },
              { key: 'dark', label: '深色' },
            ] as { key: ThemeMode; label: string }[]
          ).map((opt) => {
            const active = themeMode === opt.key;
            return (
              <Pressable
                key={opt.key}
                onPress={() => {
                  void Haptics.selectionAsync();
                  setThemeMode(opt.key);
                }}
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

        <View style={[styles.divider, { backgroundColor: colors.divider }]} />

        <Text style={[typography.metadata, { color: colors.textSecondary }]}>主题色</Text>
        <View style={styles.accentRow}>
          {ACCENT_COLOR_PRESETS.map((preset) => {
            const active = accentColor === preset.key;
            const swatch = colors.isDark ? preset.dark : preset.light;
            return (
              <Pressable
                key={preset.key}
                onPress={() => {
                  void Haptics.selectionAsync();
                  setAccentColor(preset.key);
                }}
                accessibilityRole="radio"
                accessibilityLabel={preset.label}
                accessibilityState={{ selected: active }}
                style={({ pressed }) => ({ opacity: pressed ? 0.7 : 1 })}
              >
                <View style={[styles.accentRing, { borderColor: active ? swatch : 'transparent' }]}>
                  <View style={[styles.accentCircle, { backgroundColor: swatch }]}>
                    {active ? <Ionicons name="checkmark" size={14} color="#FFFFFF" /> : null}
                  </View>
                </View>
              </Pressable>
            );
          })}

          {Platform.OS === 'ios' ? (
            <SwiftUIHost matchContents colorScheme={colors.isDark ? 'dark' : 'light'}>
              <SwiftUIColorPicker
                selection={colors.brand}
                supportsOpacity={false}
                onSelectionChange={handleNativeColorPick}
              />
            </SwiftUIHost>
          ) : null}
        </View>

        <View style={styles.hexRow}>
          <View
            style={[
              styles.hexInputWrap,
              {
                backgroundColor: colors.surface2,
                borderColor: colors.divider,
              },
            ]}
          >
            <View
              style={[
                styles.hexDot,
                {
                  backgroundColor: parsedHexPreview ?? colors.brand,
                  borderColor: colors.divider,
                },
              ]}
            />
            <TextInput
              value={hexInput}
              onChangeText={setHexInput}
              placeholder="#FF4500"
              placeholderTextColor={colors.textTertiary}
              autoCapitalize="characters"
              autoCorrect={false}
              maxLength={7}
              returnKeyType="done"
              onSubmitEditing={handleApplyHexColor}
              style={[styles.hexInput, { color: colors.textPrimary }]}
            />
          </View>
          <Pressable
            onPress={handleApplyHexColor}
            disabled={!parsedHexPreview || parsedHexPreview === colors.brand.toUpperCase()}
            style={({ pressed }) => [
              styles.hexApplyBtn,
              {
                backgroundColor:
                  parsedHexPreview && parsedHexPreview !== colors.brand.toUpperCase()
                    ? pressed
                      ? colors.brandPressed
                      : colors.brand
                    : colors.surface2,
              },
            ]}
          >
            <Text
              style={[
                typography.nodePill,
                {
                  color:
                    parsedHexPreview && parsedHexPreview !== colors.brand.toUpperCase()
                      ? '#FFFFFF'
                      : colors.textTertiary,
                },
              ]}
            >
              应用
            </Text>
          </Pressable>
        </View>

        <View style={[styles.divider, { backgroundColor: colors.divider }]} />

        <Text style={[typography.metadata, { color: colors.textSecondary }]}>列表样式</Text>
        <View style={styles.optionRow}>
          {(
            [
              { key: 'card', label: '卡片视图' },
              { key: 'classic', label: '经典紧凑' },
            ] as { key: ViewMode; label: string }[]
          ).map((opt) => {
            const active = viewMode === opt.key;
            return (
              <Pressable
                key={opt.key}
                onPress={() => {
                  void Haptics.selectionAsync();
                  setViewMode(opt.key);
                }}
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
        <View style={[styles.divider, { backgroundColor: colors.divider }]} />

        <Text style={[typography.metadata, { color: colors.textSecondary }]}>列表内容</Text>
        <View style={styles.optionRow}>
          {(
            [
              { key: true, label: '标题与摘要' },
              { key: false, label: '仅标题' },
            ] as { key: boolean; label: string }[]
          ).map((opt) => {
            const active = showTopicPreview === opt.key;
            return (
              <Pressable
                key={opt.label}
                accessibilityRole="button"
                accessibilityLabel={`列表内容，${opt.label}`}
                accessibilityState={{ selected: active }}
                onPress={() => {
                  void Haptics.selectionAsync();
                  setShowTopicPreview(opt.key);
                }}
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
        <View style={[styles.divider, { backgroundColor: colors.divider }]} />

        <Text style={[typography.metadata, { color: colors.textSecondary }]}>今日热议</Text>
        <View style={styles.optionRow}>
          {(
            [
              { key: true, label: '显示' },
              { key: false, label: '隐藏' },
            ] as { key: boolean; label: string }[]
          ).map((opt) => {
            const active = showHotTopics === opt.key;
            return (
              <Pressable
                key={opt.label}
                accessibilityRole="button"
                accessibilityLabel={`今日热议，${opt.label}`}
                accessibilityState={{ selected: active }}
                onPress={() => {
                  void Haptics.selectionAsync();
                  setShowHotTopics(opt.key);
                }}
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
        <View style={[styles.divider, { backgroundColor: colors.divider }]} />

        <Text style={[typography.metadata, { color: colors.textSecondary }]}>正文图片</Text>
        <View style={styles.optionRow}>
          {(
            [
              { key: 'compact', label: '限高缩略' },
              { key: 'full', label: '等比铺满' },
              { key: 'none', label: '无图省流' },
            ] as { key: ContentImageMode; label: string }[]
          ).map((opt) => {
            const active = contentImageMode === opt.key;
            return (
              <Pressable
                key={opt.key}
                accessibilityRole="button"
                accessibilityLabel={`正文图片，${opt.label}`}
                accessibilityState={{ selected: active }}
                onPress={() => {
                  void Haptics.selectionAsync();
                  setContentImageMode(opt.key);
                }}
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
        <View style={[styles.divider, { backgroundColor: colors.divider }]} />

        <DevicePrefSwitches colors={colors} />
        <View style={[styles.divider, { backgroundColor: colors.divider }]} />

        <Text style={[typography.metadata, { color: colors.textSecondary }]}>回复样式</Text>
        <NativeSegmentedControl
          accessibilityLabel="回复样式"
          value={replyDisplayMode}
          onChange={(next: ReplyDisplayMode) => setReplyDisplayMode(next)}
          options={[
            { key: 'flat', label: '平铺' },
            { key: 'quote', label: '引用' },
            { key: 'thread', label: '树状' },
          ]}
        />
        <View style={[styles.divider, { backgroundColor: colors.divider }]} />

        <Text style={[typography.metadata, { color: colors.textSecondary }]}>外链打开方式</Text>
        <View style={styles.optionRow}>
          {(
            [
              { key: 'in_app', label: '内置浏览器' },
              { key: 'external', label: '外置浏览器' },
            ] as { key: ExternalLinkMode; label: string }[]
          ).map((opt) => {
            const active = externalLinkMode === opt.key;
            return (
              <Pressable
                key={opt.key}
                onPress={() => {
                  void Haptics.selectionAsync();
                  setExternalLinkMode(opt.key);
                }}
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
        <View style={[styles.divider, { backgroundColor: colors.divider }]} />

        <Text style={[typography.metadata, { color: colors.textSecondary }]}>文字大小</Text>
        <View style={styles.optionRow}>
          {(
            [
              { key: 'small', label: '小' },
              { key: 'standard', label: '标准' },
              { key: 'large', label: '大' },
              { key: 'xlarge', label: '特大' },
            ] as { key: FontSizeMode; label: string }[]
          ).map((opt) => {
            const active = fontSizeMode === opt.key;
            return (
              <Pressable
                key={opt.key}
                onPress={() => {
                  void Haptics.selectionAsync();
                  setFontSizeMode(opt.key);
                }}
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
        <ReadingPreview
          viewMode={viewMode}
          showTopicPreview={showTopicPreview}
          contentImageMode={contentImageMode}
          fontSizeMode={fontSizeMode}
        />

        <View style={[styles.divider, { backgroundColor: colors.divider }]} />

        <Pressable
          onPress={() => {
            void Haptics.selectionAsync();
            router.push('/app-icon');
          }}
          style={({ pressed }) => [styles.actionRow, { opacity: pressed ? 0.6 : 1 }]}
        >
          <Ionicons name="apps-outline" size={18} color={colors.textSecondary} />
          <Text style={[typography.body, { color: colors.textPrimary, flex: 1 }]}>应用图标</Text>
          <Image
            source={currentAppIconSource}
            style={[styles.appIconPreview, { borderColor: colors.divider }]}
            contentFit="cover"
          />
          <Ionicons name="chevron-forward" size={16} color={colors.textTertiary} />
        </Pressable>
      </View>
    </>
  );
}

function DevicePrefSwitches({ colors }: { colors: AppColors }) {
  const { imageWifiOnly, clipboardLinkDetect, listSwipeActions, silentChallengeVerify } =
    useDevicePrefs();
  const launchAnimSupported = isLaunchAnimationSupported();
  const [launchAnimEnabled, setLaunchAnimEnabled] = useState(true);

  useEffect(() => {
    if (!launchAnimSupported) return;
    let active = true;
    void getNativeLaunchAnimationEnabled().then((val) => {
      if (active) setLaunchAnimEnabled(val);
    });
    return () => {
      active = false;
    };
  }, [launchAnimSupported]);

  const rows = [
    ...(launchAnimSupported
      ? [
          {
            key: 'launchAnim',
            title: '启动过渡动画',
            value: launchAnimEnabled,
            onChange: (next: boolean) => {
              setLaunchAnimEnabled(next);
              void setNativeLaunchAnimationEnabled(next);
            },
          },
        ]
      : []),
    {
      key: 'wifi',
      title: '仅 Wi-Fi 自动加载图片',
      value: imageWifiOnly,
      onChange: setImageWifiOnly,
    },
    {
      key: 'clipboard',
      title: '识别剪贴板中的帖子链接',
      value: clipboardLinkDetect,
      onChange: setClipboardLinkDetect,
    },
    {
      key: 'swipe',
      title: '首页卡片左滑操作',
      value: listSwipeActions,
      onChange: setListSwipeActions,
    },
    {
      key: 'silent',
      title: '后台自动完成安全验证',
      value: silentChallengeVerify,
      onChange: setSilentChallengeVerify,
    },
  ];
  return (
    <>
      {rows.map((row) => (
        <View
          key={row.key}
          style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}
        >
          <Text style={[typography.metadata, { color: colors.textSecondary, flex: 1 }]}>
            {row.title}
          </Text>
          <Switch
            accessibilityLabel={row.title}
            value={row.value}
            onValueChange={(next) => {
              void Haptics.selectionAsync();
              row.onChange(next);
            }}
            trackColor={{ true: colors.brand }}
          />
        </View>
      ))}
    </>
  );
}
