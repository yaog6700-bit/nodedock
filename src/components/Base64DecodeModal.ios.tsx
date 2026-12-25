import {
  BottomSheet,
  Button,
  Form,
  HStack,
  Host,
  Image,
  NavigationStack,
  Section,
  Spacer,
  Text,
  TextField,
  Toolbar,
  ToolbarItem,
  useNativeState,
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
import * as Clipboard from 'expo-clipboard';
import * as Haptics from 'expo-haptics';
import React, { useEffect, useMemo, useState } from 'react';
import { StyleSheet } from 'react-native';

import { openRichContentLink } from '@/components/rich-content/linkHandler';
import { SettingsIcon } from '@/components/settings/SettingsRows';
import { useAppTheme } from '@/theme/ThemeProvider';
import { canDecodeBase64Again, decodeBase64Text } from '@/utils/base64';
import { normalizeSafeExternalUrl } from '@/utils/externalLink';
import { toastError, toastSuccess } from '@/utils/toast';

type DecodeListener = (initialText: string) => void;

const decodeListeners = new Set<DecodeListener>();

export function openBase64Decode(initialText: string): void {
  for (const listener of decodeListeners) {
    listener(initialText);
  }
}

export function Base64DecodeHost() {
  const [state, setState] = useState<{ visible: boolean; initialText: string; sessionId: number }>({
    visible: false,
    initialText: '',
    sessionId: 0,
  });

  useEffect(() => {
    const listener: DecodeListener = (initialText) => {
      setState((prev) => ({
        visible: true,
        initialText,
        sessionId: prev.sessionId + 1,
      }));
    };
    decodeListeners.add(listener);
    return () => {
      decodeListeners.delete(listener);
    };
  }, []);

  return (
    <Base64DecodeModal
      sessionId={state.sessionId}
      visible={state.visible}
      initialText={state.initialText}
      onClose={() => setState((prev) => ({ ...prev, visible: false }))}
    />
  );
}

interface Base64DecodeModalProps {
  sessionId?: number;
  visible: boolean;
  initialText: string;
  onClose: () => void;
}

function Base64DecodeSheetBody({
  initialText,
  brandColor,
  onClose,
}: {
  initialText: string;
  brandColor: string;
  onClose: () => void;
}) {
  const [rawText, setRawText] = useState(initialText);
  const nativeText = useNativeState(initialText);

  const result = useMemo(() => decodeBase64Text(rawText), [rawText]);
  const safeUrl = useMemo(
    () => (result.ok ? normalizeSafeExternalUrl(result.decoded) : null),
    [result],
  );
  const canDecodeAgain = useMemo(
    () => (result.ok ? canDecodeBase64Again(result.decoded) : false),
    [result],
  );

  const handleDecodeAgain = () => {
    if (!result.ok) return;
    void Haptics.selectionAsync();
    const next = result.decoded.trim();
    nativeText.set(next);
    setRawText(next);
  };

  const handleOpenLink = () => {
    if (!safeUrl) return;
    onClose();
    setTimeout(() => {
      openRichContentLink(safeUrl);
    }, 260);
  };

  const handleCopy = async () => {
    if (!result.ok) return;
    try {
      await Clipboard.setStringAsync(result.decoded);
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      toastSuccess('已复制解码结果', {
        iosIcon: 'doc.on.doc.fill',
        iosIconColor: brandColor,
      });
      onClose();
    } catch {
      toastError('复制失败', '请长按结果文本手动复制');
    }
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
        <Form modifiers={[navigationTitle('Base64 解码'), navigationBarTitleDisplayMode('inline')]}>
          <Section title="Base64 字符串">
            <TextField
              text={nativeText}
              placeholder="请输入或粘贴 Base64 字符串..."
              axis="vertical"
              onTextChange={setRawText}
              modifiers={[
                lineLimit({ min: 2, max: 5 }),
                font({ design: 'monospaced', textStyle: 'callout' }),
                autocorrectionDisabled(true),
                textInputAutocapitalization('never'),
              ]}
            />
          </Section>

          {result.ok ? (
            <Section title="解码结果">
              <Text
                modifiers={[
                  font({ textStyle: 'body' }),
                  foregroundStyle({ type: 'hierarchical', style: 'primary' }),
                  textSelection(true),
                ]}
              >
                {result.decoded}
              </Text>

              {canDecodeAgain ? (
                <Button onPress={handleDecodeAgain}>
                  <HStack spacing={12}>
                    <SettingsIcon systemName="arrow.trianglehead.2.clockwise" color="orange" />
                    <Text modifiers={[foregroundStyle(brandColor)]}>再次套娃解码</Text>
                    <Spacer />
                  </HStack>
                </Button>
              ) : null}

              {safeUrl ? (
                <Button onPress={handleOpenLink}>
                  <HStack spacing={12}>
                    <SettingsIcon systemName="safari.fill" color="blue" />
                    <Text modifiers={[foregroundStyle({ type: 'hierarchical', style: 'primary' })]}>
                      打开解码出的链接
                    </Text>
                    <Spacer />
                    <Image
                      systemName="arrow.up.forward"
                      size={13}
                      modifiers={[foregroundStyle({ type: 'hierarchical', style: 'tertiary' })]}
                    />
                  </HStack>
                </Button>
              ) : null}
            </Section>
          ) : rawText.trim().length > 0 ? (
            <Section title="无法解码">
              <Text modifiers={[font({ textStyle: 'subheadline' }), foregroundStyle('#FF3B30')]}>
                {result.error}
              </Text>
            </Section>
          ) : null}
        </Form>

        <Toolbar.Content>
          <ToolbarItem placement="cancellationAction">
            <Button label="关闭" onPress={onClose} />
          </ToolbarItem>
          <ToolbarItem placement="confirmationAction">
            <Button
              label="复制结果"
              onPress={() => void handleCopy()}
              modifiers={[disabled(!result.ok)]}
            />
          </ToolbarItem>
        </Toolbar.Content>
      </Toolbar>
    </NavigationStack>
  );
}

export function Base64DecodeModal({
  sessionId = 0,
  visible,
  initialText,
  onClose,
}: Base64DecodeModalProps) {
  const { colors } = useAppTheme();

  return (
    <Host style={styles.sheetHost} colorScheme={colors.isDark ? 'dark' : 'light'}>
      <BottomSheet
        isPresented={visible}
        onIsPresentedChange={(open) => {
          if (!open) onClose();
        }}
      >
        <Base64DecodeSheetBody
          key={sessionId}
          initialText={initialText}
          brandColor={colors.brand}
          onClose={onClose}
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
