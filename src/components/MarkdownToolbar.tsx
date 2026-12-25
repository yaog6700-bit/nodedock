import Ionicons from '@react-native-vector-icons/ionicons';
import * as Haptics from 'expo-haptics';
import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Keyboard,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import type {
  MarkdownFormatAction,
  MarkdownToolbarProps,
} from '@/components/MarkdownToolbar.types';
import { useAppTheme } from '@/theme/ThemeProvider';
import { radius, spacing } from '@/theme/tokens';

export type { MarkdownFormatAction, MarkdownToolbarProps };

type ToolbarGroup = 'heading' | 'text' | 'code' | 'list';

interface GroupOptionItem {
  key: MarkdownFormatAction;
  label: string;
  badgeText?: string;
  icon?: React.ComponentProps<typeof Ionicons>['name'];
}

const GROUP_OPTIONS: Record<ToolbarGroup, readonly GroupOptionItem[]> = {
  heading: [
    { key: 'heading-1', label: '一级标题', badgeText: 'H1' },
    { key: 'heading-2', label: '二级标题', badgeText: 'H2' },
    { key: 'heading-3', label: '三级标题', badgeText: 'H3' },
  ],
  text: [
    { key: 'bold', label: '粗体', badgeText: 'B' },
    { key: 'italic', label: '斜体', badgeText: 'I' },
    { key: 'strikethrough', label: '删除线', badgeText: 'S' },
  ],
  code: [
    { key: 'code', label: '行内代码', icon: 'code-slash-outline' },
    { key: 'codeblock', label: '代码块', icon: 'terminal-outline' },
  ],
  list: [
    { key: 'unordered-list', label: '无序列表', icon: 'list-outline' },
    { key: 'ordered-list', label: '有序列表', badgeText: '1.' },
  ],
};

interface PrimaryToolbarItem {
  key: string;
  label?: string;
  icon?: React.ComponentProps<typeof Ionicons>['name'];
  accessibilityLabel: string;
  accessibilityHint?: string;
  onPress: () => void;
  onLongPress?: () => void;
  disabled?: boolean;
  loading?: boolean;
  accent?: boolean;
  group?: ToolbarGroup;
}

export function MarkdownToolbar({
  onAction,
  onUploadImage,
  isUploadingImage = false,
  showUploadImage = false,
  onToggleStickerPanel,
  stickerPanelOpen = false,
  onOpenBase64,
  onUndo,
  onRedo,
  canUndo,
  canRedo,
  onDismissKeyboard,
}: MarkdownToolbarProps) {
  const { colors } = useAppTheme();
  const insets = useSafeAreaInsets();
  const [keyboardVisible, setKeyboardVisible] = useState(false);
  const [activeGroup, setActiveGroup] = useState<ToolbarGroup | null>(null);

  useEffect(() => {
    const showEvent = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvent = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';
    const showSub = Keyboard.addListener(showEvent, () => setKeyboardVisible(true));
    const hideSub = Keyboard.addListener(hideEvent, () => setKeyboardVisible(false));
    return () => {
      showSub.remove();
      hideSub.remove();
    };
  }, []);

  const toggleGroup = (group: ToolbarGroup) => {
    setActiveGroup((prev) => (prev === group ? null : group));
  };

  const runDirect = (fn: () => void) => {
    setActiveGroup(null);
    fn();
  };

  const primaryItems: PrimaryToolbarItem[] = [
    ...(showUploadImage && onUploadImage
      ? [
          {
            key: 'image',
            icon: 'image-outline' as const,
            accessibilityLabel: '上传图片',
            onPress: () => runDirect(onUploadImage),
            disabled: isUploadingImage,
            loading: isUploadingImage,
            accent: true,
          },
        ]
      : []),
    ...(onToggleStickerPanel
      ? [
          {
            key: 'sticker',
            icon: (stickerPanelOpen ? 'keypad-outline' : 'happy-outline') as React.ComponentProps<
              typeof Ionicons
            >['name'],
            accessibilityLabel: stickerPanelOpen ? '切换键盘' : '插入表情',
            onPress: () => runDirect(onToggleStickerPanel),
            accent: true,
          },
        ]
      : []),
    {
      key: 'heading-group',
      label: 'H',
      accessibilityLabel: '标题级别',
      onPress: () => toggleGroup('heading'),
      group: 'heading',
    },
    {
      key: 'list-group',
      icon: 'list-outline',
      accessibilityLabel: '无序与有序列表',
      onPress: () => toggleGroup('list'),
      group: 'list',
    },
    {
      key: 'text-group',
      label: 'Aa',
      accessibilityLabel: '粗体、斜体与删除线',
      onPress: () => toggleGroup('text'),
      group: 'text',
    },
    {
      key: 'code-group',
      icon: 'code-slash-outline',
      accessibilityLabel: '行内代码与代码块',
      onPress: () => toggleGroup('code'),
      group: 'code',
    },
    {
      key: 'quote',
      label: '“ ”',
      accessibilityLabel: '引用',
      onPress: () => runDirect(() => onAction('quote')),
    },
    {
      key: 'divider',
      icon: 'remove-outline',
      accessibilityLabel: '插入分割线',
      onPress: () => runDirect(() => onAction('divider')),
    },
    {
      key: 'link',
      icon: 'link-outline',
      accessibilityLabel: '插入链接',
      onPress: () => runDirect(() => onAction('link')),
    },
    {
      key: 'base64',
      label: 'B64',
      accessibilityLabel: 'Base64 编码插入',
      onPress: () => runDirect(onOpenBase64),
      accent: true,
    },
    {
      key: 'undo',
      icon: 'arrow-undo-outline',
      accessibilityLabel: '撤销',
      accessibilityHint: '长按可重做',
      onPress: () => runDirect(onUndo),
      onLongPress: canRedo
        ? () => {
            void Haptics.selectionAsync();
            runDirect(onRedo);
          }
        : undefined,
      disabled: !canUndo && !canRedo,
    },
  ];

  const groupOptions = activeGroup ? GROUP_OPTIONS[activeGroup] : null;
  const bottomSafeInset = Math.max(insets.bottom, spacing.xs);

  return (
    <View
      style={[
        styles.toolbarShell,
        {
          backgroundColor: colors.card,
          borderTopColor: colors.divider,
          paddingBottom: keyboardVisible ? spacing.xs : bottomSafeInset,
        },
      ]}
    >
      {groupOptions ? (
        <View style={[styles.groupRow, { borderBottomColor: colors.divider }]}>
          {groupOptions.map((option) => (
            <Pressable
              key={option.key}
              accessibilityRole="button"
              accessibilityLabel={option.label}
              onPress={() => {
                void Haptics.selectionAsync();
                setActiveGroup(null);
                onAction(option.key);
              }}
              style={({ pressed }) => [
                styles.groupOptionBtn,
                {
                  backgroundColor: colors.surface2,
                  opacity: pressed ? 0.68 : 1,
                },
              ]}
            >
              {option.icon ? (
                <Ionicons name={option.icon} size={15} color={colors.textPrimary} />
              ) : (
                <Text
                  style={[
                    styles.groupBadgeText,
                    option.key === 'bold' && styles.boldLabel,
                    option.key === 'italic' && styles.italicLabel,
                    option.key === 'strikethrough' && styles.strikeLabel,
                    { color: colors.textPrimary },
                  ]}
                  allowFontScaling={false}
                >
                  {option.badgeText}
                </Text>
              )}
              <Text
                style={[styles.groupOptionLabel, { color: colors.textPrimary }]}
                allowFontScaling={false}
              >
                {option.label}
              </Text>
            </Pressable>
          ))}
        </View>
      ) : null}

      <View style={styles.toolbarInner}>
        <View style={styles.toolbarPrimaryRow}>
          {primaryItems.map((item) => {
            const isGroupActive = Boolean(item.group && activeGroup === item.group);
            const tintColor = isGroupActive || item.accent ? colors.brand : colors.textPrimary;
            return (
              <Pressable
                key={item.key}
                disabled={item.disabled}
                accessibilityRole="button"
                accessibilityLabel={item.accessibilityLabel}
                accessibilityHint={item.accessibilityHint}
                accessibilityState={item.group ? { expanded: isGroupActive } : undefined}
                onPress={() => {
                  void Haptics.selectionAsync();
                  item.onPress();
                }}
                onLongPress={item.onLongPress}
                style={({ pressed }) => [
                  styles.toolBtn,
                  isGroupActive && { backgroundColor: `${colors.brand}16` },
                  {
                    opacity: item.disabled ? 0.35 : pressed ? 0.65 : 1,
                  },
                  pressed && !isGroupActive && { backgroundColor: colors.surface2 },
                ]}
              >
                {item.loading ? (
                  <ActivityIndicator size="small" color={colors.brand} />
                ) : item.icon ? (
                  <Ionicons name={item.icon} size={17} color={tintColor} />
                ) : (
                  <Text
                    style={[
                      styles.toolBtnLabel,
                      item.key === 'heading-group' && styles.boldLabel,
                      item.key === 'base64' && styles.base64Label,
                      { color: tintColor },
                    ]}
                    allowFontScaling={false}
                  >
                    {item.label}
                  </Text>
                )}

                {item.group ? (
                  <View
                    style={[
                      styles.groupDot,
                      {
                        backgroundColor: isGroupActive ? colors.brand : colors.textTertiary,
                      },
                    ]}
                  />
                ) : null}
              </Pressable>
            );
          })}
        </View>

        {keyboardVisible ? (
          <View style={[styles.dismissWrap, { borderLeftColor: colors.divider }]}>
            <Pressable
              hitSlop={6}
              accessibilityRole="button"
              accessibilityLabel="收起键盘"
              onPress={() => {
                void Haptics.selectionAsync();
                setActiveGroup(null);
                onDismissKeyboard();
              }}
              style={({ pressed }) => [
                styles.dismissBtn,
                {
                  backgroundColor: colors.surface2,
                  opacity: pressed ? 0.65 : 1,
                },
              ]}
            >
              <Ionicons name="chevron-down" size={16} color={colors.textSecondary} />
            </Pressable>
          </View>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  toolbarShell: {
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  groupRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: spacing.sm,
    paddingVertical: 6,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  groupOptionBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    height: 32,
    borderRadius: radius.md,
  },
  groupBadgeText: {
    fontSize: 13,
    fontWeight: '700',
  },
  groupOptionLabel: {
    fontSize: 13,
    fontWeight: '600',
  },
  toolbarInner: {
    flexDirection: 'row',
    alignItems: 'center',
    height: 44,
  },
  toolbarPrimaryRow: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing.xs,
  },
  toolBtn: {
    flex: 1,
    position: 'relative',
    height: 36,
    borderRadius: radius.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  toolBtnLabel: {
    fontSize: 14,
    fontWeight: '600',
  },
  boldLabel: {
    fontWeight: '800',
  },
  base64Label: {
    fontSize: 11,
    fontWeight: '700',
    fontFamily: Platform.select({ ios: 'Menlo', default: 'monospace' }),
  },
  italicLabel: {
    fontStyle: 'italic',
    fontFamily: Platform.select({ ios: 'Georgia', default: 'serif' }),
  },
  strikeLabel: {
    textDecorationLine: 'line-through',
  },
  groupDot: {
    position: 'absolute',
    right: 5,
    bottom: 5,
    width: 4,
    height: 4,
    borderRadius: 2,
  },
  dismissWrap: {
    paddingLeft: 4,
    paddingRight: 6,
    borderLeftWidth: StyleSheet.hairlineWidth,
    justifyContent: 'center',
  },
  dismissBtn: {
    width: 30,
    height: 32,
    borderRadius: radius.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
