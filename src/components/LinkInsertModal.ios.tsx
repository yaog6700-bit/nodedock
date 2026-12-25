import {
  BottomSheet,
  Button,
  Form,
  Host,
  NavigationStack,
  Section,
  Text,
  TextField,
  Toolbar,
  ToolbarItem,
} from '@expo/ui/swift-ui';
import {
  autocorrectionDisabled,
  disabled,
  font,
  foregroundStyle,
  keyboardType,
  navigationBarTitleDisplayMode,
  navigationTitle,
  presentationDetents,
  presentationDragIndicator,
  submitLabel,
  textInputAutocapitalization,
  tint,
} from '@expo/ui/swift-ui/modifiers';
import * as Haptics from 'expo-haptics';
import React, { useState } from 'react';
import { StyleSheet } from 'react-native';

import { useAppTheme } from '@/theme/ThemeProvider';

interface LinkInsertModalProps {
  visible: boolean;
  initialLabel?: string;
  onClose: () => void;
  onConfirm: (label: string, url: string) => void;
}

function LinkInsertSheetBody({
  initialLabel,
  brandColor,
  onClose,
  onConfirm,
}: {
  initialLabel: string;
  brandColor: string;
  onClose: () => void;
  onConfirm: (label: string, url: string) => void;
}) {
  const [label, setLabel] = useState(initialLabel);
  const [url, setUrl] = useState('');

  const trimmedUrl = url.trim();
  const canConfirm = trimmedUrl.length > 0;

  const handleConfirm = () => {
    if (!canConfirm) return;
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    const normalizedUrl =
      /^[a-zA-Z][a-zA-Z\d+\-.]*:/.test(trimmedUrl) || trimmedUrl.startsWith('/')
        ? trimmedUrl
        : `https://${trimmedUrl}`;
    onConfirm(label.trim(), normalizedUrl);
    onClose();
  };

  return (
    <NavigationStack
      modifiers={[
        presentationDetents([{ height: 320 }, 'medium']),
        presentationDragIndicator('visible'),
        tint(brandColor),
      ]}
    >
      <Toolbar>
        <Form modifiers={[navigationTitle('插入链接'), navigationBarTitleDisplayMode('inline')]}>
          <Section title="链接地址">
            <TextField
              placeholder="https://example.com"
              autoFocus
              onTextChange={setUrl}
              modifiers={[
                keyboardType('url'),
                autocorrectionDisabled(true),
                textInputAutocapitalization('never'),
                submitLabel('done'),
              ]}
            />
          </Section>

          <Section
            title="显示文本（可选）"
            footer={
              <Text
                modifiers={[
                  font({ textStyle: 'footnote' }),
                  foregroundStyle({ type: 'hierarchical', style: 'secondary' }),
                ]}
              >
                留空将直接使用链接地址作为文字，生成标准 Markdown 链接。
              </Text>
            }
          >
            <TextField
              placeholder={initialLabel || '留空则直接显示链接地址'}
              onTextChange={setLabel}
              modifiers={[autocorrectionDisabled(true), submitLabel('done')]}
            />
          </Section>
        </Form>

        <Toolbar.Content>
          <ToolbarItem placement="cancellationAction">
            <Button label="取消" onPress={onClose} />
          </ToolbarItem>
          <ToolbarItem placement="confirmationAction">
            <Button label="插入" onPress={handleConfirm} modifiers={[disabled(!canConfirm)]} />
          </ToolbarItem>
        </Toolbar.Content>
      </Toolbar>
    </NavigationStack>
  );
}

export function LinkInsertModal({
  visible,
  initialLabel = '',
  onClose,
  onConfirm,
}: LinkInsertModalProps) {
  const { colors } = useAppTheme();

  return (
    <Host style={styles.sheetHost} colorScheme={colors.isDark ? 'dark' : 'light'}>
      <BottomSheet
        isPresented={visible}
        onIsPresentedChange={(open) => {
          if (!open) onClose();
        }}
      >
        <LinkInsertSheetBody
          initialLabel={initialLabel}
          brandColor={colors.brand}
          onClose={onClose}
          onConfirm={onConfirm}
        />
      </BottomSheet>
    </Host>
  );
}

const styles = StyleSheet.create({
  sheetHost: {
    position: 'absolute',
    width: 0,
    height: 0,
  },
});
