import {
  Button,
  Form,
  HStack,
  Host,
  Section,
  Spacer,
  Text,
  TextField,
  useNativeState,
} from '@expo/ui/swift-ui';
import {
  autocorrectionDisabled,
  font,
  foregroundStyle,
  textInputAutocapitalization,
  tint,
} from '@expo/ui/swift-ui/modifiers';
import * as Clipboard from 'expo-clipboard';
import * as Haptics from 'expo-haptics';
import { router, Stack } from 'expo-router';
import React, { useCallback, useState } from 'react';
import { Alert, StyleSheet } from 'react-native';

import { WEB_USER_AGENT } from '@/api';
import { SafeScreen } from '@/components/SafeScreen';
import {
  getIosNativeFormScreenOptions,
  SettingsIcon,
  SettingsIconTitle,
  SettingsLinkRow,
  SettingsValueRow,
} from '@/components/settings/SettingsRows';
import { useAuth } from '@/store/AuthProvider';
import {
  NODEIMAGE_HOME_URL,
  normalizeNodeImageApiKey,
  useNodeImageConfig,
  validateNodeImageApiKey,
} from '@/store/NodeImageProvider';
import { useAppTheme } from '@/theme/ThemeProvider';
import {
  canPresentNativeNodeImageAuth,
  ensureCookieHeaderInWebView,
  presentNativeNodeImageAuth,
  syncWebViewCookies,
} from '@/utils/cookieBridge';
import { openExternalUrl } from '@/utils/externalLink';
import { toastError, toastSuccess } from '@/utils/toast';

export function NativeNodeImageConfigScreen() {
  const { colors } = useAppTheme();
  const { hasWebSession, webSession } = useAuth();
  const { apiKey, isConfigured, setApiKey, clearApiKey } = useNodeImageConfig();

  const [draftKey, setDraftKey] = useState(apiKey);
  const nativeKey = useNativeState(apiKey);

  const validation = validateNodeImageApiKey(draftKey);
  const hasUnsavedChanges = validation.normalized !== apiKey;

  const applyExtractedKey = useCallback(
    async (rawKey: string) => {
      const normalized = normalizeNodeImageApiKey(rawKey);
      if (!normalized || normalized.length < 8 || /\s/.test(normalized)) return;
      await setApiKey(normalized);
      nativeKey.set(normalized);
      setDraftKey(normalized);
      toastSuccess('NodeImage 已授权', {
        message: '已自动获取并保存 API Key',
        iosIcon: 'checkmark.seal.fill',
      });
    },
    [nativeKey, setApiKey],
  );

  const startNativeAuth = async () => {
    await ensureCookieHeaderInWebView('nodeseek.com', webSession?.cookie);
    await syncWebViewCookies('nodeseek.com');

    if (canPresentNativeNodeImageAuth()) {
      try {
        const extractedKey = await presentNativeNodeImageAuth(WEB_USER_AGENT, webSession?.cookie);
        if (extractedKey && extractedKey.trim()) {
          await applyExtractedKey(extractedKey);
        }
      } catch (err) {
        toastError(err instanceof Error ? err.message : '打开授权页失败');
      }
      return;
    }

    void openExternalUrl(NODEIMAGE_HOME_URL);
  };

  const handleOpenOneClickAuth = async () => {
    void Haptics.selectionAsync();
    if (!hasWebSession) {
      Alert.alert(
        '建议先登录 NodeSeek',
        'NodeImage 使用你的 NodeSeek 账号联合登录授权。是否先前往登录 NodeSeek？',
        [
          { text: '直接打开 NodeImage', onPress: () => void startNativeAuth() },
          { text: '先去登录', onPress: () => router.push('/web-signin') },
        ],
      );
      return;
    }
    await startNativeAuth();
  };

  const handlePaste = async () => {
    void Haptics.selectionAsync();
    try {
      const text = (await Clipboard.getStringAsync()).trim();
      if (!text) {
        toastError('剪贴板为空');
        return;
      }
      const norm = normalizeNodeImageApiKey(text);
      nativeKey.set(norm);
      setDraftKey(norm);
    } catch {
      toastError('读取剪贴板失败');
    }
  };

  const handleSave = async () => {
    const check = validateNodeImageApiKey(draftKey);
    if (!check.valid) {
      Alert.alert('API Key 格式无效', check.error ?? '请检查输入内容');
      return;
    }
    await setApiKey(check.normalized);
    toastSuccess(check.normalized ? 'NodeImage API Key 已保存' : '已清除 NodeImage API Key');
    if (check.normalized && router.canGoBack()) {
      router.back();
    }
  };

  const handleClear = () => {
    Alert.alert('清除 API Key', '确定清除已保存的 NodeImage API Key 吗？', [
      { text: '取消', style: 'cancel' },
      {
        text: '清除',
        style: 'destructive',
        onPress: async () => {
          await clearApiKey();
          nativeKey.set('');
          setDraftKey('');
          toastSuccess('已清除 NodeImage API Key', { iosIcon: 'trash' });
        },
      },
    ]);
  };

  return (
    <SafeScreen>
      <Stack.Screen options={getIosNativeFormScreenOptions('NodeImage 图床', colors.isDark)} />
      <Stack.Toolbar placement="left">
        <Stack.Toolbar.Button onPress={() => router.back()}>关闭</Stack.Toolbar.Button>
      </Stack.Toolbar>
      <Stack.Toolbar placement="right">
        <Stack.Toolbar.Button
          variant="done"
          disabled={!validation.valid || (!hasUnsavedChanges && isConfigured)}
          onPress={() => void handleSave()}
        >
          保存
        </Stack.Toolbar.Button>
      </Stack.Toolbar>

      <Host style={styles.host} colorScheme={colors.isDark ? 'dark' : 'light'}>
        <Form modifiers={[tint(colors.brand)]}>
          <Section
            title="一键联动授权（推荐）"
            footer={
              <Text
                modifiers={[
                  font({ textStyle: 'footnote' }),
                  foregroundStyle({ type: 'hierarchical', style: 'secondary' }),
                ]}
              >
                复用当前已登录的 NodeSeek 账号联合登录 NodeImage 官方配套图床，自动获取并保存专属
                X-API-Key。
              </Text>
            }
          >
            <SettingsValueRow
              title="授权状态"
              systemName={isConfigured ? 'checkmark.seal.fill' : 'exclamationmark.circle.fill'}
              color={isConfigured ? 'green' : 'orange'}
              value={isConfigured ? '已绑定 API Key' : '未配置'}
            />

            <Button onPress={() => void handleOpenOneClickAuth()}>
              <HStack spacing={12}>
                <SettingsIconTitle
                  title={isConfigured ? '重新授权获取 API Key' : '使用 NodeSeek 账号一键授权'}
                  systemName="bolt.fill"
                  color="orange"
                />
                <Spacer />
              </HStack>
            </Button>
          </Section>

          <Section
            title="X-API-Key 手动配置"
            footer={
              <Text
                modifiers={[
                  font({ textStyle: 'footnote' }),
                  foregroundStyle(
                    !validation.valid && validation.error
                      ? '#FF3B30'
                      : { type: 'hierarchical', style: 'secondary' },
                  ),
                ]}
              >
                {!validation.valid && validation.error
                  ? validation.error
                  : 'API Key 仅加密保存在你的设备钥匙串中。发帖或回复选图时将直传 api.nodeimage.com 并自动生成 Markdown 图片链接。'}
              </Text>
            }
          >
            <TextField
              text={nativeKey}
              placeholder="粘贴 NodeImage X-API-Key"
              onTextChange={setDraftKey}
              modifiers={[
                font({ design: 'monospaced', textStyle: 'callout' }),
                autocorrectionDisabled(true),
                textInputAutocapitalization('never'),
              ]}
            />

            <Button onPress={() => void handlePaste()}>
              <HStack spacing={12}>
                <SettingsIcon systemName="doc.on.clipboard.fill" color="blue" />
                <Text modifiers={[foregroundStyle(colors.brand)]}>从剪贴板粘贴 API Key</Text>
                <Spacer />
              </HStack>
            </Button>

            {isConfigured ? (
              <Button role="destructive" onPress={handleClear}>
                <HStack spacing={12}>
                  <SettingsIcon systemName="trash.fill" color="red" />
                  <Text modifiers={[foregroundStyle('#FF3B30')]}>清除已保存的 API Key</Text>
                  <Spacer />
                </HStack>
              </Button>
            ) : null}
          </Section>

          <Section title="网页版管理">
            <SettingsLinkRow
              title="打开 NodeImage 官网"
              subtitle="管理已上传图片或查看 API Key"
              systemName="safari.fill"
              color="cyan"
              external
              onPress={() => void openExternalUrl(NODEIMAGE_HOME_URL)}
            />
          </Section>
        </Form>
      </Host>
    </SafeScreen>
  );
}

const styles = StyleSheet.create({
  host: {
    flex: 1,
  },
});
