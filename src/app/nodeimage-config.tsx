import Ionicons from '@react-native-vector-icons/ionicons';
import * as Clipboard from 'expo-clipboard';
import * as Haptics from 'expo-haptics';
import { router, Stack } from 'expo-router';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { WebView, type WebViewMessageEvent } from 'react-native-webview';
import type { ShouldStartLoadRequest } from 'react-native-webview/lib/WebViewTypes';

import { WEB_USER_AGENT } from '@/api';
import { SafeScreen } from '@/components/SafeScreen';
import { NativeNodeImageConfigScreen } from '@/components/settings/NativeNodeImageConfigScreen';
import { useAuth } from '@/store/AuthProvider';
import {
  NODEIMAGE_HOME_URL,
  normalizeNodeImageApiKey,
  useNodeImageConfig,
  validateNodeImageApiKey,
} from '@/store/NodeImageProvider';
import { useAppTheme } from '@/theme/ThemeProvider';
import { radius, spacing, typography } from '@/theme/tokens';
import {
  canPresentNativeNodeImageAuth,
  ensureCookieHeaderInWebView,
  presentNativeNodeImageAuth,
  syncWebViewCookies,
} from '@/utils/cookieBridge';
import { openExternalUrl } from '@/utils/externalLink';
import { toastError, toastSuccess } from '@/utils/toast';

const WEBVIEW_ORIGIN_WHITELIST = ['https://*', 'about:*', 'blob:*', 'data:*'];

interface WebViewHandle {
  injectJavaScript: (script: string) => void;
}

function isAllowedNodeImageAuthUrl(rawUrl: string): boolean {
  const trimmed = rawUrl.trim();
  if (!trimmed) return false;
  const lower = trimmed.toLowerCase();
  if (lower.startsWith('about:') || lower.startsWith('blob:') || lower.startsWith('data:')) {
    return true;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    return (
      host === 'nodeimage.com' ||
      host.endsWith('.nodeimage.com') ||
      host === 'nodeseek.com' ||
      host.endsWith('.nodeseek.com') ||
      host === 'challenges.cloudflare.com' ||
      host.endsWith('.cloudflare.com')
    );
  } catch {
    return false;
  }
}

/**
 * 注入到 NodeImage WebView 的桥接脚本（移植自 nodeseek-main `NodeImageAuthViewController.swift`）：
 * 1. 将 `window.open` 转为当前窗口跳转，确保 `nodeseek.com/connect?target=NodeImage` OAuth 弹窗在单 WebView 内闭环完成；
 * 2. 监听 OAuth `postMessage` 及用户状态 `/api/user/status` 与 `#apiKeyInput`，自动提取 `X-API-Key`。
 */
const NODEIMAGE_BRIDGE_BEFORE_LOAD_JS = `
(function() {
  try {
    window.open = function(url) {
      if (url && typeof url === 'string') {
        window.location.href = url;
      }
      return window;
    };
  } catch (_) {}
})();
true;
`;

const NODEIMAGE_EXTRACT_AND_AUTH_JS = `
(function() {
  try {
    var postToRN = function(payload) {
      window.ReactNativeWebView && window.ReactNativeWebView.postMessage(JSON.stringify(payload));
    };

    var host = String(window.location && window.location.hostname || '').toLowerCase();
    if (host !== 'nodeimage.com' && !host.endsWith('.nodeimage.com')) {
      return;
    }

    if (!window.__ns2NodeImageBridgeInstalled) {
      window.__ns2NodeImageBridgeInstalled = true;
      window.addEventListener('message', function(event) {
        try {
          postToRN({ type: 'nodeimage-event', data: event.data });
        } catch (_) {}
      });
    }

    fetch('https://api.nodeimage.com/api/user/status', { credentials: 'include' })
      .then(function(res) { return res.ok ? res.json() : null; })
      .then(function(status) {
        if (status && status.isAuthenticated) {
          return fetch('https://api.nodeimage.com/api/user/api-key', { credentials: 'include' })
            .then(function(r) { return r.ok ? r.json() : null; })
            .then(function(keyData) {
              if (keyData && keyData.api_key) {
                postToRN({ type: 'nodeimage-apikey', apiKey: String(keyData.api_key).trim() });
              }
            });
        }
        if (!window.__ns2AutoStartedConnect) {
          window.__ns2AutoStartedConnect = true;
          var startBtn = document.getElementById('startAuthBtn');
          if (startBtn && typeof startBtn.click === 'function') {
            startBtn.click();
          }
        }
      })
      .catch(function() {});
  } catch (_) {}
})();
true;
`;

function extractApiKeyFromUnknown(value: unknown): string | null {
  if (!value) return null;
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (trimmed.startsWith('{')) {
      try {
        return extractApiKeyFromUnknown(JSON.parse(trimmed));
      } catch {
        return null;
      }
    }
    const lower = trimmed.toLowerCase();
    if (lower.startsWith('bearer ') || lower.includes('x-api-key')) {
      const norm = normalizeNodeImageApiKey(trimmed);
      return norm.length >= 8 ? norm : null;
    }
    return null;
  }

  if (Array.isArray(value)) {
    for (const item of value) {
      const hit = extractApiKeyFromUnknown(item);
      if (hit) return hit;
    }
    return null;
  }

  if (typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    const directKeys = ['apiKey', 'api_key', 'apikey', 'x-api-key', 'X-API-Key'];
    for (const k of directKeys) {
      if (typeof obj[k] === 'string') {
        const norm = normalizeNodeImageApiKey(obj[k] as string);
        if (norm.length >= 8 && !/\s/.test(norm)) return norm;
      }
    }
    for (const [k, v] of Object.entries(obj)) {
      if (k.toLowerCase().replace(/-/g, '_').includes('api_key') && typeof v === 'string') {
        const norm = normalizeNodeImageApiKey(v);
        if (norm.length >= 8 && !/\s/.test(norm)) return norm;
      }
    }
    for (const nested of Object.values(obj)) {
      if (nested && typeof nested === 'object') {
        const hit = extractApiKeyFromUnknown(nested);
        if (hit) return hit;
      }
    }
  }

  return null;
}

export default function NodeImageConfigScreen() {
  if (Platform.OS === 'ios') {
    return <NativeNodeImageConfigScreen />;
  }
  return <LegacyNodeImageConfigScreen />;
}

function LegacyNodeImageConfigScreen() {
  const { colors } = useAppTheme();
  const { hasWebSession, webSession } = useAuth();
  const { apiKey, isConfigured, setApiKey, clearApiKey } = useNodeImageConfig();
  const insets = useSafeAreaInsets();

  const [draftKey, setDraftKey] = useState(apiKey);
  const [authModalVisible, setAuthModalVisible] = useState(false);
  const [webLoading, setWebLoading] = useState(true);
  const webViewRef = useRef<WebViewHandle | null>(null);
  const completedAuthRef = useRef(false);

  useEffect(() => {
    setDraftKey(apiKey);
  }, [apiKey]);

  const validation = validateNodeImageApiKey(draftKey);
  const hasUnsavedChanges = validation.normalized !== apiKey;

  const completeWithExtractedKey = useCallback(
    async (rawKey: string) => {
      if (completedAuthRef.current) return;
      const normalized = normalizeNodeImageApiKey(rawKey);
      if (!normalized || normalized.length < 8 || /\s/.test(normalized)) return;

      completedAuthRef.current = true;
      await setApiKey(normalized);
      setDraftKey(normalized);
      setAuthModalVisible(false);
      toastSuccess('NodeImage 已授权', {
        message: '已自动获取并保存 API Key',
        iosIcon: 'checkmark.seal.fill',
      });
    },
    [setApiKey],
  );

  const handleOpenOneClickAuth = async () => {
    void Haptics.selectionAsync();
    if (!hasWebSession) {
      Alert.alert(
        '建议先登录 NodeSeek',
        'NodeImage 使用你的 NodeSeek 账号联合登录授权。是否先前往登录 NodeSeek？',
        [
          { text: '直接打开 NodeImage', onPress: () => startAuthWebView() },
          { text: '先去登录', onPress: () => router.push('/web-signin') },
        ],
      );
      return;
    }
    await startAuthWebView();
  };

  const startAuthWebView = async () => {
    completedAuthRef.current = false;
    await ensureCookieHeaderInWebView('nodeseek.com', webSession?.cookie);
    await syncWebViewCookies('nodeseek.com');

    if (canPresentNativeNodeImageAuth()) {
      try {
        const extractedKey = await presentNativeNodeImageAuth(WEB_USER_AGENT, webSession?.cookie);
        if (extractedKey && extractedKey.trim()) {
          await completeWithExtractedKey(extractedKey);
        }
      } catch (err) {
        toastError(err instanceof Error ? err.message : '打开授权页失败');
      }
      return;
    }

    setWebLoading(true);
    setAuthModalVisible(true);
  };

  const handleWebMessage = (event: WebViewMessageEvent) => {
    const raw = event.nativeEvent.data;
    if (!raw) return;
    try {
      const parsed = JSON.parse(raw) as {
        type?: string;
        apiKey?: string;
        data?: unknown;
      };
      if (parsed.type === 'nodeimage-apikey' && parsed.apiKey) {
        void completeWithExtractedKey(parsed.apiKey);
        return;
      }
      const extracted = extractApiKeyFromUnknown(parsed.data ?? parsed);
      if (extracted) {
        void completeWithExtractedKey(extracted);
      }
    } catch {
      // ignore non-JSON messages
    }
  };

  const handlePaste = async () => {
    void Haptics.selectionAsync();
    try {
      const text = (await Clipboard.getStringAsync()).trim();
      if (!text) {
        toastError('剪贴板为空');
        return;
      }
      setDraftKey(normalizeNodeImageApiKey(text));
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
          setDraftKey('');
          toastSuccess('已清除 NodeImage API Key', { iosIcon: 'trash' });
        },
      },
    ]);
  };

  return (
    <SafeScreen>
      <Stack.Screen options={{ title: 'NodeImage 图床' }} />
      {Platform.OS === 'ios' ? (
        <Stack.Toolbar placement="right">
          <Stack.Toolbar.Button icon="xmark" onPress={() => router.back()}>
            关闭
          </Stack.Toolbar.Button>
        </Stack.Toolbar>
      ) : null}
      <ScrollView
        style={styles.container}
        contentContainerStyle={styles.content}
        contentInsetAdjustmentBehavior="automatic"
        keyboardShouldPersistTaps="handled"
      >
        <Text
          style={[typography.sectionHeader, styles.sectionTitle, { color: colors.textSecondary }]}
        >
          一键联动授权（推荐）
        </Text>
        <View style={[styles.card, { backgroundColor: colors.card }]}>
          <View style={styles.heroRow}>
            <View style={[styles.heroIconWrap, { backgroundColor: `${colors.brand}18` }]}>
              <Ionicons name="images-outline" size={22} color={colors.brand} />
            </View>
            <View style={styles.heroTextWrap}>
              <Text style={[typography.body, { color: colors.textPrimary, fontWeight: '700' }]}>
                NodeImage 官方配套图床
              </Text>
              <Text style={[typography.metadata, { color: colors.textSecondary, lineHeight: 18 }]}>
                复用当前已登录的 NodeSeek 账号一键联合授权，自动提取并保存你的专属 X-API-Key。
              </Text>
            </View>
          </View>

          <Pressable
            onPress={() => void handleOpenOneClickAuth()}
            style={({ pressed }) => [
              styles.authPrimaryBtn,
              {
                backgroundColor: pressed ? colors.brandPressed : colors.brand,
              },
            ]}
          >
            <Ionicons name="flash" size={16} color="#FFFFFF" />
            <Text style={[typography.button, { color: '#FFFFFF' }]}>
              {isConfigured ? '重新授权获取 API Key' : '使用 NodeSeek 账号一键授权'}
            </Text>
          </Pressable>
        </View>

        <Text
          style={[typography.sectionHeader, styles.sectionTitle, { color: colors.textSecondary }]}
        >
          X-API-Key 手动配置
        </Text>
        <View style={[styles.card, { backgroundColor: colors.card }]}>
          <View style={styles.fieldHeader}>
            <Text style={[typography.body, { color: colors.textPrimary, fontWeight: '600' }]}>
              X-API-Key
            </Text>
            <View style={styles.chipActions}>
              <Pressable
                onPress={() => void handlePaste()}
                style={({ pressed }) => [
                  styles.miniChip,
                  { backgroundColor: colors.surface2, opacity: pressed ? 0.65 : 1 },
                ]}
              >
                <Text style={[typography.nodePill, { color: colors.brand }]}>粘贴</Text>
              </Pressable>
              {draftKey.length > 0 ? (
                <Pressable
                  onPress={() => {
                    void Haptics.selectionAsync();
                    setDraftKey('');
                  }}
                  style={({ pressed }) => [
                    styles.miniChip,
                    { backgroundColor: colors.surface2, opacity: pressed ? 0.65 : 1 },
                  ]}
                >
                  <Text style={[typography.nodePill, { color: colors.textSecondary }]}>清空</Text>
                </Pressable>
              ) : null}
            </View>
          </View>

          <TextInput
            value={draftKey}
            onChangeText={setDraftKey}
            placeholder="粘贴 NodeImage X-API-Key"
            placeholderTextColor={colors.textTertiary}
            autoCapitalize="none"
            autoCorrect={false}
            autoComplete="off"
            returnKeyType="done"
            onSubmitEditing={() => void handleSave()}
            style={[
              styles.input,
              {
                color: colors.textPrimary,
                backgroundColor: colors.surface2,
                borderColor: !validation.valid ? colors.alert : colors.divider,
              },
            ]}
          />

          {!validation.valid && validation.error ? (
            <View style={styles.errorRow}>
              <Ionicons name="alert-circle-outline" size={15} color={colors.alert} />
              <Text style={[typography.metadata, { color: colors.alert, flex: 1 }]}>
                {validation.error}
              </Text>
            </View>
          ) : null}

          <Text style={[typography.metadata, { color: colors.textSecondary, lineHeight: 19 }]}>
            API Key 仅加密保存在你的设备钥匙串中。发帖或回复选图时将直传 api.nodeimage.com
            并自动生成 Markdown 图片语法插入输入框。
          </Text>

          <View style={styles.buttonRow}>
            <Pressable
              onPress={() => void handleSave()}
              disabled={!validation.valid || (!hasUnsavedChanges && isConfigured)}
              style={({ pressed }) => [
                styles.primaryButton,
                {
                  backgroundColor:
                    !validation.valid || (!hasUnsavedChanges && isConfigured)
                      ? colors.surface2
                      : pressed
                        ? colors.brandPressed
                        : colors.brand,
                },
              ]}
            >
              <Text
                style={[
                  typography.button,
                  {
                    color:
                      !validation.valid || (!hasUnsavedChanges && isConfigured)
                        ? colors.textTertiary
                        : '#FFFFFF',
                  },
                ]}
              >
                {hasUnsavedChanges ? '保存配置' : isConfigured ? '已配置' : '保存配置'}
              </Text>
            </Pressable>

            {isConfigured ? (
              <Pressable
                onPress={handleClear}
                style={({ pressed }) => [
                  styles.secondaryButton,
                  {
                    borderColor: colors.divider,
                    backgroundColor: colors.surface2,
                    opacity: pressed ? 0.7 : 1,
                  },
                ]}
              >
                <Ionicons name="trash-outline" size={15} color={colors.alert} />
                <Text style={[typography.button, { color: colors.alert }]}>清除</Text>
              </Pressable>
            ) : null}
          </View>
        </View>

        <Text
          style={[typography.sectionHeader, styles.sectionTitle, { color: colors.textSecondary }]}
        >
          网页版管理
        </Text>
        <View style={[styles.card, { backgroundColor: colors.card }]}>
          <Pressable
            onPress={() => {
              void Haptics.selectionAsync();
              void openExternalUrl(NODEIMAGE_HOME_URL);
            }}
            style={({ pressed }) => [styles.stepRow, { opacity: pressed ? 0.65 : 1 }]}
          >
            <View style={[styles.stepBadge, { backgroundColor: `${colors.brand}18` }]}>
              <Ionicons name="globe-outline" size={14} color={colors.brand} />
            </View>
            <View style={styles.stepBody}>
              <Text style={[typography.body, { color: colors.textPrimary, fontWeight: '600' }]}>
                打开 NodeImage 官网
              </Text>
              <Text style={[typography.metadata, { color: colors.textSecondary }]}>
                前往 www.nodeimage.com 管理已上传图片或查看 API Key
              </Text>
            </View>
            <Ionicons name="open-outline" size={16} color={colors.textTertiary} />
          </Pressable>
        </View>
      </ScrollView>

      {/* NodeImage One-Click OAuth WebView Modal */}
      <Modal
        visible={authModalVisible}
        animationType="slide"
        presentationStyle="pageSheet"
        onRequestClose={() => setAuthModalVisible(false)}
      >
        <View style={[styles.modalRoot, { backgroundColor: colors.card }]}>
          <View
            style={[
              styles.modalHeader,
              {
                borderBottomColor: colors.divider,
                paddingTop: Platform.OS === 'android' ? Math.max(insets.top, 12) : 14,
              },
            ]}
          >
            <Pressable
              hitSlop={10}
              onPress={() => setAuthModalVisible(false)}
              style={({ pressed }) => [pressed && { opacity: 0.6 }]}
            >
              <Text style={[typography.body, { color: colors.brand }]}>取消</Text>
            </Pressable>

            <Text style={[typography.navTitle, { color: colors.textPrimary }]}>授权 NodeImage</Text>

            <Pressable
              hitSlop={10}
              onPress={() => {
                void Haptics.selectionAsync();
                webViewRef.current?.injectJavaScript(NODEIMAGE_EXTRACT_AND_AUTH_JS);
              }}
              style={({ pressed }) => [pressed && { opacity: 0.6 }]}
            >
              <Text style={[typography.body, { color: colors.brand, fontWeight: '600' }]}>
                提取 Key
              </Text>
            </Pressable>
          </View>

          <View style={styles.modalHintBar}>
            <Ionicons name="information-circle-outline" size={15} color={colors.textSecondary} />
            <Text style={[typography.metadata, { color: colors.textSecondary, flex: 1 }]}>
              在下方页面确认授权后将自动提取 API Key；也可点击页面「API」复制后返回粘贴。
            </Text>
          </View>

          <View style={styles.webViewWrap}>
            <WebView
              ref={(instance) => {
                webViewRef.current = instance as unknown as WebViewHandle | null;
              }}
              source={{ uri: NODEIMAGE_HOME_URL }}
              userAgent={WEB_USER_AGENT}
              originWhitelist={WEBVIEW_ORIGIN_WHITELIST}
              sharedCookiesEnabled
              thirdPartyCookiesEnabled
              javaScriptEnabled
              domStorageEnabled
              setSupportMultipleWindows={false}
              injectedJavaScriptBeforeContentLoaded={NODEIMAGE_BRIDGE_BEFORE_LOAD_JS}
              onShouldStartLoadWithRequest={(req: ShouldStartLoadRequest) =>
                req.isTopFrame === false ? true : isAllowedNodeImageAuthUrl(req.url)
              }
              onLoadStart={() => setWebLoading(true)}
              onLoadEnd={() => {
                setWebLoading(false);
                webViewRef.current?.injectJavaScript(NODEIMAGE_EXTRACT_AND_AUTH_JS);
              }}
              onNavigationStateChange={() => {
                webViewRef.current?.injectJavaScript(NODEIMAGE_EXTRACT_AND_AUTH_JS);
              }}
              onMessage={handleWebMessage}
              style={styles.webView}
            />
            {webLoading ? (
              <View pointerEvents="none" style={styles.loadingOverlay}>
                <ActivityIndicator size="small" color={colors.brand} />
              </View>
            ) : null}
          </View>
        </View>
      </Modal>
    </SafeScreen>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  content: {
    padding: spacing.lg,
    paddingBottom: 40,
  },
  sectionTitle: {
    marginTop: spacing.md,
    marginBottom: spacing.sm,
    marginLeft: spacing.xs,
  },
  card: {
    borderRadius: radius.card,
    padding: spacing.lg,
    gap: spacing.md,
  },
  heroRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.md,
  },
  heroIconWrap: {
    width: 42,
    height: 42,
    borderRadius: 12,
    borderCurve: 'continuous',
    alignItems: 'center',
    justifyContent: 'center',
  },
  heroTextWrap: {
    flex: 1,
    gap: 3,
  },
  authPrimaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    height: 44,
    borderRadius: radius.pill,
  },
  fieldHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  chipActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
  },
  miniChip: {
    paddingHorizontal: spacing.sm,
    paddingVertical: 4,
    borderRadius: radius.soft,
  },
  input: {
    height: 44,
    borderRadius: radius.md,
    borderWidth: 1,
    paddingHorizontal: spacing.md,
    fontSize: 14,
    fontFamily: Platform.select({
      ios: 'Menlo',
      android: 'monospace',
      default: 'monospace',
    }),
  },
  errorRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
  },
  buttonRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  primaryButton: {
    flex: 1,
    height: 42,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  secondaryButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    height: 42,
    paddingHorizontal: spacing.lg,
    borderRadius: radius.pill,
    borderWidth: 1,
  },
  stepRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingVertical: 2,
  },
  stepBadge: {
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepBody: {
    flex: 1,
    gap: 2,
  },
  modalRoot: {
    flex: 1,
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.lg,
    paddingBottom: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  modalHintBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: spacing.lg,
    paddingVertical: 8,
  },
  webViewWrap: {
    flex: 1,
  },
  webView: {
    flex: 1,
  },
  loadingOverlay: {
    position: 'absolute',
    top: 10,
    right: 14,
  },
});
