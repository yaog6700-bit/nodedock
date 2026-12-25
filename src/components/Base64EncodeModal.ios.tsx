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
  lineLimit,
  navigationBarTitleDisplayMode,
  navigationTitle,
  presentationDetents,
  presentationDragIndicator,
  textInputAutocapitalization,
  textSelection,
  tint,
} from '@expo/ui/swift-ui/modifiers';
import * as Haptics from 'expo-haptics';
import React, { useMemo, useState } from 'react';
import { StyleSheet } from 'react-native';

import { useAppTheme } from '@/theme/ThemeProvider';
import { encodeTextToBase64 } from '@/utils/base64';

export { encodeTextToBase64 };

interface Base64EncodeModalProps {
  visible: boolean;
  onClose: () => void;
  onConfirm: (encoded: string) => void;
}

function Base64EncodeSheetBody({
  brandColor,
  onClose,
  onConfirm,
}: {
  brandColor: string;
  onClose: () => void;
  onConfirm: (encoded: string) => void;
}) {
  const [rawText, setRawText] = useState('');

  const encodedPreview = useMemo(() => {
    if (!rawText) return '';
    try {
      return encodeTextToBase64(rawText);
    } catch {
      return '';
    }
  }, [rawText]);

  const handleConfirm = () => {
    if (!encodedPreview) return;
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    onConfirm(encodedPreview);
    onClose();
  };

  return (
    <NavigationStack
      modifiers={[
        presentationDetents(['medium', 'large']),
        presentationDragIndicator('visible'),
        tint(brandColor),
      ]}
    >
      <Toolbar>
        <Form modifiers={[navigationTitle('Base64 编码'), navigationBarTitleDisplayMode('inline')]}>
          <Section
            title="原始文字"
            footer={
              <Text
                modifiers={[
                  font({ textStyle: 'footnote' }),
                  foregroundStyle({ type: 'hierarchical', style: 'secondary' }),
                ]}
              >
                输入微信号、邮箱或链接等需要保护的信息，编码后将自动填入编辑框。
              </Text>
            }
          >
            <TextField
              placeholder="请输入需要编码的原始文字..."
              axis="vertical"
              autoFocus
              onTextChange={setRawText}
              modifiers={[
                lineLimit({ min: 3, max: 6 }),
                autocorrectionDisabled(true),
                textInputAutocapitalization('never'),
              ]}
            />
          </Section>

          {encodedPreview ? (
            <Section title="Base64 结果预览">
              <Text
                modifiers={[
                  font({ design: 'monospaced', textStyle: 'callout' }),
                  foregroundStyle({ type: 'hierarchical', style: 'primary' }),
                  textSelection(true),
                ]}
              >
                {encodedPreview}
              </Text>
            </Section>
          ) : null}
        </Form>

        <Toolbar.Content>
          <ToolbarItem placement="cancellationAction">
            <Button label="取消" onPress={onClose} />
          </ToolbarItem>
          <ToolbarItem placement="confirmationAction">
            <Button
              label="编码并填入"
              onPress={handleConfirm}
              modifiers={[disabled(!encodedPreview)]}
            />
          </ToolbarItem>
        </Toolbar.Content>
      </Toolbar>
    </NavigationStack>
  );
}

export function Base64EncodeModal({ visible, onClose, onConfirm }: Base64EncodeModalProps) {
  const { colors } = useAppTheme();

  if (!visible) return null;

  return (
    <Host style={styles.sheetHost} colorScheme={colors.isDark ? 'dark' : 'light'}>
      <BottomSheet
        isPresented={visible}
        onIsPresentedChange={(open) => {
          if (!open) onClose();
        }}
      >
        <Base64EncodeSheetBody brandColor={colors.brand} onClose={onClose} onConfirm={onConfirm} />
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
