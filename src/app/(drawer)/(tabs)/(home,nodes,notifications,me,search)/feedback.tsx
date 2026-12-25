import Ionicons from '@react-native-vector-icons/ionicons';
import * as Clipboard from 'expo-clipboard';
import * as Haptics from 'expo-haptics';
import { Stack } from 'expo-router';
import React, { useMemo, useState } from 'react';
import {
  Linking,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';

import { SafeScreen } from '@/components/SafeScreen';
import {
  buildDeviceSummaryLines,
  buildFeedbackMarkdown,
  FEEDBACK_CATEGORIES,
  NativeFeedbackScreen,
  resolveFeedbackTitle,
  type FeedbackCategoryKey,
} from '@/components/settings/NativeFeedbackScreen';
import {
  formatSelfCheckResult,
  runNetworkSelfCheck,
  type SelfCheckReport,
} from '@/services/networkSelfCheck';
import { useAuth } from '@/store/AuthProvider';
import { useNodeImageConfig } from '@/store/NodeImageProvider';
import { useAppTheme } from '@/theme/ThemeProvider';
import { radius, spacing, typography } from '@/theme/tokens';
import { getRecentDiagnosticLogs } from '@/utils/logger';
import { GITHUB_REPO_URL } from '@/utils/moderationActions';
import { toastError, toastSuccess } from '@/utils/toast';

export default function FeedbackScreen() {
  if (Platform.OS === 'ios') {
    return <NativeFeedbackScreen />;
  }
  return <LegacyFeedbackScreen />;
}

function LegacyFeedbackScreen() {
  const { colors, themeMode, viewMode, replyDisplayMode } = useAppTheme();
  const { isAuthenticated } = useAuth();
  const { isConfigured: nodeImageConfigured } = useNodeImageConfig();

  const [categoryKey, setCategoryKey] = useState<FeedbackCategoryKey>('bug');
  const [summary, setSummary] = useState('');
  const [details, setDetails] = useState('');
  const [includeDeviceInfo, setIncludeDeviceInfo] = useState(true);
  const [includeLogs, setIncludeLogs] = useState(true);

  const currentCategory =
    FEEDBACK_CATEGORIES.find((item) => item.key === categoryKey) ?? FEEDBACK_CATEGORIES[0];

  const deviceLines = useMemo(
    () =>
      buildDeviceSummaryLines({
        isAuthenticated,
        nodeImageConfigured,
        themeMode,
        viewMode,
        replyDisplayMode,
      }),
    [isAuthenticated, nodeImageConfigured, replyDisplayMode, themeMode, viewMode],
  );
  const [recentLogs, setRecentLogs] = useState(() => getRecentDiagnosticLogs(20));
  const [selfCheckRunning, setSelfCheckRunning] = useState(false);
  const [selfCheckReport, setSelfCheckReport] = useState<SelfCheckReport | null>(null);

  const handleRunSelfCheck = async () => {
    if (selfCheckRunning) return;
    setSelfCheckRunning(true);
    try {
      const report = await runNetworkSelfCheck();
      setSelfCheckReport(report);
      setRecentLogs(getRecentDiagnosticLogs(20));
    } finally {
      setSelfCheckRunning(false);
    }
  };

  const handleSubmit = async () => {
    const title = resolveFeedbackTitle(currentCategory, summary, details);
    const { fullBody } = buildFeedbackMarkdown({
      details,
      includeDeviceInfo,
      includeLogs,
      deviceLines,
      recentLogs,
      maxLogChars: 1800,
    });
    await Clipboard.setStringAsync(fullBody).catch(() => {});
    const url = `${GITHUB_REPO_URL}/issues/new?title=${encodeURIComponent(title)}&labels=${encodeURIComponent(currentCategory.githubLabel)}&body=${encodeURIComponent(fullBody)}`;
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    toastSuccess('已复制备份，正在打开 GitHub');
    await Linking.openURL(url).catch(() => toastError('无法打开 GitHub 页面'));
  };

  return (
    <SafeScreen>
      <Stack.Screen options={{ title: '反馈与支持' }} />
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <View style={[styles.card, { backgroundColor: colors.card }]}>
          <View style={styles.catRow}>
            {FEEDBACK_CATEGORIES.map((cat) => {
              const active = cat.key === categoryKey;
              return (
                <Pressable
                  key={cat.key}
                  onPress={() => setCategoryKey(cat.key)}
                  style={[
                    styles.catChip,
                    {
                      backgroundColor: active ? `${colors.brand}1C` : colors.surface2,
                      borderColor: active ? colors.brand : colors.divider,
                    },
                  ]}
                >
                  <Text
                    style={[
                      typography.metadata,
                      { color: active ? colors.brand : colors.textSecondary, fontWeight: '600' },
                    ]}
                  >
                    {cat.title}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          <TextInput
            value={summary}
            onChangeText={setSummary}
            placeholder="简短标题（可选）"
            placeholderTextColor={colors.textTertiary}
            style={[
              styles.input,
              {
                backgroundColor: colors.surface2,
                color: colors.textPrimary,
                borderColor: colors.divider,
              },
            ]}
          />

          <TextInput
            value={details}
            onChangeText={setDetails}
            placeholder={currentCategory.placeholder}
            placeholderTextColor={colors.textTertiary}
            multiline
            style={[
              styles.textarea,
              {
                backgroundColor: colors.surface2,
                color: colors.textPrimary,
                borderColor: colors.divider,
              },
            ]}
          />
        </View>

        <View style={[styles.card, { backgroundColor: colors.card }]}>
          <View style={styles.switchRow}>
            <Text style={[typography.body, { color: colors.textPrimary }]}>附带设备与版本信息</Text>
            <Switch value={includeDeviceInfo} onValueChange={setIncludeDeviceInfo} />
          </View>
          <View style={styles.switchRow}>
            <Text style={[typography.body, { color: colors.textPrimary }]}>
              附带近期运行日志摘要
            </Text>
            <Switch value={includeLogs} onValueChange={setIncludeLogs} />
          </View>
        </View>

        <View style={[styles.card, { backgroundColor: colors.card }]}>
          <Text style={[typography.body, { color: colors.textPrimary, fontWeight: '600' }]}>
            网络自检
          </Text>
          {selfCheckReport ? (
            <>
              <Text style={[typography.metadata, { color: colors.textSecondary }]}>
                {`当前网络：${selfCheckReport.networkType}`}
              </Text>
              {selfCheckReport.results.map((result) => (
                <Text
                  key={result.key}
                  style={[
                    typography.metadata,
                    { color: result.verdict === 'ok' ? colors.textPrimary : colors.alert },
                  ]}
                >
                  {formatSelfCheckResult(result)}
                </Text>
              ))}
            </>
          ) : (
            <Text style={[typography.metadata, { color: colors.textSecondary }]}>
              测试 NodeSeek 主站与 RSS 能否连上以及耗时，结果会写入诊断日志。
            </Text>
          )}
          <Pressable
            disabled={selfCheckRunning}
            onPress={() => void handleRunSelfCheck()}
            style={[styles.secondaryBtn, { backgroundColor: colors.surface2 }]}
          >
            <Text style={[typography.body, { color: colors.brand, fontWeight: '600' }]}>
              {selfCheckRunning ? '正在检测…' : selfCheckReport ? '重新检测' : '开始检测'}
            </Text>
          </Pressable>
        </View>

        <Pressable
          onPress={() => void handleSubmit()}
          style={({ pressed }) => [
            styles.submitBtn,
            { backgroundColor: pressed ? colors.brandPressed : colors.brand },
          ]}
        >
          <Ionicons name="paper-plane" size={16} color="#FFFFFF" />
          <Text style={[typography.button, { color: '#FFFFFF' }]}>在 GitHub 提交反馈</Text>
        </Pressable>

        <Pressable
          onPress={() => void Linking.openURL(`${GITHUB_REPO_URL}/issues`)}
          style={[styles.secondaryBtn, { backgroundColor: colors.card }]}
        >
          <Text style={[typography.body, { color: colors.brand, fontWeight: '600' }]}>
            浏览已有 GitHub Issues
          </Text>
        </Pressable>
      </ScrollView>
    </SafeScreen>
  );
}

const styles = StyleSheet.create({
  content: {
    padding: spacing.lg,
    gap: spacing.md,
    paddingBottom: 40,
  },
  card: {
    borderRadius: radius.card,
    padding: spacing.lg,
    gap: spacing.md,
  },
  catRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  catChip: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: radius.pill,
    borderWidth: 1,
  },
  input: {
    height: 42,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: spacing.md,
    fontSize: 15,
  },
  textarea: {
    minHeight: 120,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    fontSize: 15,
    textAlignVertical: 'top',
  },
  switchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  submitBtn: {
    height: 48,
    borderRadius: radius.pill,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  secondaryBtn: {
    height: 46,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
