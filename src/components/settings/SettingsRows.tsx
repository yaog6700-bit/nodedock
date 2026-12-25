import { Button, HStack, Image, Spacer, Text, VStack } from '@expo/ui/swift-ui';
import {
  background,
  font,
  foregroundStyle,
  frame,
  lineLimit,
  shapes,
} from '@expo/ui/swift-ui/modifiers';
import { isLiquidGlassAvailable } from 'expo-glass-effect';
import * as Haptics from 'expo-haptics';
import React from 'react';
import { Platform } from 'react-native';

/**
 * 为基于 SwiftUI `Form` 的 iOS 原生设置页生成系统级透明滚动边缘导航栏配置：
 * - iOS 26+：完全透明顶栏 + 系统原生 `scrollEdgeEffects` 渐进液态边缘模糊，列表内容直接从标题下方通透滑过；
 * - 旧版 iOS：`headerTransparent` + 系统 `systemChromeMaterial` 毛玻璃。
 */
export function getIosNativeFormScreenOptions(title: string, isDark: boolean) {
  if (Platform.OS !== 'ios') {
    return { title };
  }
  const hasLiquidGlass = isLiquidGlassAvailable();
  return {
    title,
    headerTransparent: true,
    headerStyle: { backgroundColor: 'transparent' },
    headerShadowVisible: false,
    ...(hasLiquidGlass
      ? { scrollEdgeEffects: { top: 'automatic' as const } }
      : {
          headerBlurEffect: isDark
            ? ('systemChromeMaterialDark' as const)
            : ('systemChromeMaterialLight' as const),
        }),
  };
}

export type SFSymbol = NonNullable<React.ComponentProps<typeof Image>['systemName']>;

/**
 * iOS 系统语义色（与 SwiftUI `.blue / .indigo / .green …` 一致），
 * 用于 1:1 复刻 Odysseus `ODSettingsIconRow` 的多彩圆角图标底色。
 */
export const IOS_SETTINGS_COLORS = {
  blue: '#007AFF',
  indigo: '#5856D6',
  purple: '#AF52DE',
  pink: '#FF2D55',
  red: '#FF3B30',
  orange: '#FF9500',
  yellow: '#FFCC00',
  green: '#34C759',
  mint: '#00C7BE',
  teal: '#30B0C7',
  cyan: '#32ADE6',
  brown: '#A2845E',
  gray: '#8E8E93',
} as const;

export type IOSSettingsColor = keyof typeof IOS_SETTINGS_COLORS;

function lightenHex(hex: string, amount: number): string {
  const clean = hex.replace('#', '');
  const num = parseInt(clean, 16);
  const r = (num >> 16) & 0xff;
  const g = (num >> 8) & 0xff;
  const b = num & 0xff;
  const mix = (c: number) => Math.round(c + (255 - c) * amount);
  return `#${[mix(r), mix(g), mix(b)].map((c) => c.toString(16).padStart(2, '0')).join('')}`;
}

/** 模拟 SwiftUI `Color.gradient`：自上而下由略亮到原色的柔和线性渐变 */
function swiftUIColorGradient(hex: string) {
  return {
    type: 'linearGradient' as const,
    colors: [lightenHex(hex, 0.18), hex],
    startPoint: { x: 0.5, y: 0 },
    endPoint: { x: 0.5, y: 1 },
  };
}

interface SettingsIconProps {
  systemName: SFSymbol;
  color: IOSSettingsColor;
}

/** Odysseus 同款：白色 SF Symbol + 渐变圆角方块（27pt / 圆角 8） */
export function SettingsIcon({ systemName, color }: SettingsIconProps) {
  return (
    <Image
      systemName={systemName}
      size={15}
      color="#FFFFFF"
      modifiers={[
        frame({ width: 27, height: 27 }),
        background(
          swiftUIColorGradient(IOS_SETTINGS_COLORS[color]),
          shapes.roundedRectangle({ cornerRadius: 8, roundedCornerStyle: 'continuous' }),
        ),
      ]}
    />
  );
}

interface SettingsIconTitleProps extends SettingsIconProps {
  title: string;
  subtitle?: string;
  destructive?: boolean;
}

/** 图标 + 标题（可选副标题），对应 Odysseus `ODSettingsIconRow` */
export function SettingsIconTitle({
  title,
  subtitle,
  systemName,
  color,
  destructive,
}: SettingsIconTitleProps) {
  const titleStyle = destructive
    ? foregroundStyle(IOS_SETTINGS_COLORS.red)
    : foregroundStyle({ type: 'hierarchical', style: 'primary' });

  return (
    <HStack spacing={12}>
      <SettingsIcon systemName={systemName} color={color} />
      {subtitle ? (
        <VStack alignment="leading" spacing={2}>
          <Text modifiers={[titleStyle]}>{title}</Text>
          <Text
            modifiers={[
              font({ textStyle: 'caption' }),
              foregroundStyle({ type: 'hierarchical', style: 'secondary' }),
              lineLimit(2),
            ]}
          >
            {subtitle}
          </Text>
        </VStack>
      ) : (
        <Text modifiers={[titleStyle]}>{title}</Text>
      )}
    </HStack>
  );
}

interface SettingsLinkRowProps extends SettingsIconTitleProps {
  value?: string;
  /** 外部链接样式：右侧显示 ↗ 而不是 › */
  external?: boolean;
  /** 隐藏右侧箭头（例如纯动作按钮） */
  hideChevron?: boolean;
  trailing?: React.ReactNode;
  onPress: () => void;
}

/** 可点击的导航行：图标 + 标题 + 右侧灰色值 + 系统 chevron，整行高亮可点 */
export function SettingsLinkRow({
  value,
  external,
  hideChevron,
  trailing,
  onPress,
  ...titleProps
}: SettingsLinkRowProps) {
  return (
    <Button
      onPress={() => {
        void Haptics.selectionAsync();
        onPress();
      }}
    >
      <HStack spacing={8}>
        <SettingsIconTitle {...titleProps} />
        <Spacer />
        {trailing}
        {value ? (
          <Text
            modifiers={[
              foregroundStyle({ type: 'hierarchical', style: 'secondary' }),
              lineLimit(1),
            ]}
          >
            {value}
          </Text>
        ) : null}
        {hideChevron ? null : (
          <Image
            systemName={external ? 'arrow.up.right' : 'chevron.right'}
            size={13}
            modifiers={[
              font({ size: 13, weight: 'semibold' }),
              foregroundStyle({ type: 'hierarchical', style: 'tertiary' }),
            ]}
          />
        )}
      </HStack>
    </Button>
  );
}

interface SettingsValueRowProps extends SettingsIconProps {
  title: string;
  value: string;
}

/** 只读键值行（如当前版本） */
export function SettingsValueRow({ title, value, systemName, color }: SettingsValueRowProps) {
  return (
    <HStack spacing={8}>
      <SettingsIconTitle title={title} systemName={systemName} color={color} />
      <Spacer />
      <Text
        modifiers={[foregroundStyle({ type: 'hierarchical', style: 'secondary' }), lineLimit(1)]}
      >
        {value}
      </Text>
    </HStack>
  );
}
