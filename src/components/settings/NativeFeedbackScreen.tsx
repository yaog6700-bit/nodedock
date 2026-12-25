import {
  Button,
  DisclosureGroup,
  Form,
  HStack,
  Host,
  Image,
  Picker,
  Section,
  Spacer,
  Text,
  TextField,
  Toggle,
} from '@expo/ui/swift-ui';
import {
  disabled,
  font,
  foregroundStyle,
  lineLimit,
  tag,
  textSelection,
  tint,
} from '@expo/ui/swift-ui/modifiers';
import * as Clipboard from 'expo-clipboard';
import Constants from 'expo-constants';
import * as Device from 'expo-device';
import { File, Paths } from 'expo-file-system';
import * as Haptics from 'expo-haptics';
import { Stack } from 'expo-router';
import React, { useMemo, useState } from 'react';
import { Linking, Platform, Share, StyleSheet } from 'react-native';

import { SafeScreen } from '@/components/SafeScreen';
import {
  getIosNativeFormScreenOptions,
  SettingsIconTitle,
  type SFSymbol,
} from '@/components/settings/SettingsRows';
import { getCurrentUpdateLabel } from '@/services/appUpdates';
import {
  formatSelfCheckResult,
  runNetworkSelfCheck,
  SELF_CHECK_TARGETS,
  type SelfCheckReport,
  type SelfCheckVerdict,
} from '@/services/networkSelfCheck';
import { useAuth } from '@/store/AuthProvider';
import { useNodeImageConfig } from '@/store/NodeImageProvider';
import { useAppTheme } from '@/theme/ThemeProvider';
import { getFullDiagnosticSessionLog, getRecentDiagnosticLogs } from '@/utils/logger';
import { GITHUB_REPO_URL } from '@/utils/moderationActions';
import { toastError, toastSuccess } from '@/utils/toast';

export type FeedbackCategoryKey = 'bug' | 'feature' | 'ui' | 'account';

export interface FeedbackCategoryMeta {
  key: FeedbackCategoryKey;
  title: string;
  systemName: SFSymbol;
  issuePrefix: string;
  githubLabel: string;
  placeholder: string;
}

export const FEEDBACK_CATEGORIES: FeedbackCategoryMeta[] = [
  {
    key: 'bug',
    title: '问题反馈 (Bug)',
    systemName: 'ladybug.fill',
    issuePrefix: '[Bug]',
    githubLabel: 'bug',
    placeholder: '请描述遇到的问题、复现步骤，以及你期望的正常表现...',
  },
  {
    key: 'feature',
    title: '功能建议',
    systemName: 'sparkles',
    issuePrefix: '[Feature]',
    githubLabel: 'enhancement',
    placeholder: '请描述你希望新增的功能或使用场景...',
  },
  {
    key: 'ui',
    title: '界面与交互体验',
    systemName: 'paintbrush.pointed.fill',
    issuePrefix: '[UI/UX]',
    githubLabel: 'enhancement',
    placeholder: '请描述界面排版、深色模式或原生动画手感方面的优化建议...',
  },
  {
    key: 'account',
    title: '登录 / 发帖 / 图床',
    systemName: 'person.badge.key.fill',
    issuePrefix: '[Account/Post]',
    githubLabel: 'bug',
    placeholder: '请描述登录验证、发帖回帖或 NodeImage 图片上传时遇到的问题...',
  },
];

export function buildDeviceSummaryLines(opts: {
  isAuthenticated: boolean;
  nodeImageConfigured: boolean;
  themeMode: string;
  viewMode: string;
  replyDisplayMode: string;
}): string[] {
  const appVersion = Constants.expoConfig?.version ?? '1.0.8';
  const updateLabel = getCurrentUpdateLabel();
  const modelName = Device.modelName ?? Platform.OS;
  const osName = Device.osName ?? (Platform.OS === 'ios' ? 'iOS' : 'Android');
  const osVersion = Device.osVersion ?? String(Platform.Version);

  return [
    `- **App**: NodeDock v${appVersion}${updateLabel ? ` (${updateLabel})` : ''}`,
    `- **Device**: ${modelName} — ${osName} ${osVersion}`,
    `- **Session**: ${opts.isAuthenticated ? 'Logged In (Web Session)' : 'Guest'} · NodeImage ${opts.nodeImageConfigured ? 'Configured' : 'Not Set'}`,
    `- **Preferences**: Theme \`${opts.themeMode}\` · Feed \`${opts.viewMode}\` · Replies \`${opts.replyDisplayMode}\``,
  ];
}

export function buildFeedbackMarkdown(opts: {
  details: string;
  includeDeviceInfo: boolean;
  includeLogs: boolean;
  deviceLines: string[];
  recentLogs: string[];
  maxLogChars?: number;
}): { contextOnly: string; fullBody: string } {
  const contextSections: string[] = [];

  if (opts.includeDeviceInfo) {
    contextSections.push(`### Environment\n${opts.deviceLines.join('\n')}`);
  }

  if (opts.includeLogs) {
    let logText =
      opts.recentLogs.length === 0
        ? '(No recent warnings or error events recorded in current session)'
        : opts.recentLogs.join('\n');
    if (typeof opts.maxLogChars === 'number' && logText.length > opts.maxLogChars) {
      logText = `…(truncated)\n${logText.slice(-opts.maxLogChars)}`;
    }
    contextSections.push(`### Recent Logs\n\`\`\`text\n${logText}\n\`\`\``);
  }

  const contextOnly = contextSections.join('\n\n');
  const trimmedDetails = opts.details.trim();
  const descBlock = `### Description\n${trimmedDetails || '_(请在此补充具体问题或建议描述)_'}`;
  const fullBody = contextOnly ? `${descBlock}\n\n${contextOnly}` : descBlock;

  return { contextOnly, fullBody };
}

export function resolveFeedbackTitle(
  category: FeedbackCategoryMeta,
  summary: string,
  details: string,
): string {
  const trimmedSummary = summary.trim();
  if (trimmedSummary) {
    return `${category.issuePrefix} ${trimmedSummary}`;
  }
  const firstLine = details
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find((line) => line.length > 0);
  if (firstLine) {
    const clipped = firstLine.length > 48 ? `${firstLine.slice(0, 48)}…` : firstLine;
    return `${category.issuePrefix} ${clipped}`;
  }
  return `${category.issuePrefix} ${category.title}`;
}

export function NativeFeedbackScreen() {
  const { colors, themeMode, viewMode, replyDisplayMode } = useAppTheme();
  const { isAuthenticated } = useAuth();
  const { isConfigured: nodeImageConfigured } = useNodeImageConfig();

  const [categoryKey, setCategoryKey] = useState<FeedbackCategoryKey>('bug');
  const [summary, setSummary] = useState('');
  const [details, setDetails] = useState('');
  const [includeDeviceInfo, setIncludeDeviceInfo] = useState(true);
  const [includeLogs, setIncludeLogs] = useState(true);
  const [showPreview, setShowPreview] = useState(false);
  const [exportingLog, setExportingLog] = useState(false);
  const [selfCheckRunning, setSelfCheckRunning] = useState(false);
  const [selfCheckReport, setSelfCheckReport] = useState<SelfCheckReport | null>(null);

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

  // 自检结果会写进日志，完成后重新取一次，让预览和反馈里带上
  const [recentLogs, setRecentLogs] = useState(() => getRecentDiagnosticLogs(20));

  const handleRunSelfCheck = async () => {
    if (selfCheckRunning) return;
    void Haptics.selectionAsync();
    setSelfCheckRunning(true);
    try {
      const report = await runNetworkSelfCheck();
      setSelfCheckReport(report);
      setRecentLogs(getRecentDiagnosticLogs(20));
      const allOk = report.results.every((r) => r.verdict === 'ok');
      void Haptics.notificationAsync(
        allOk ? Haptics.NotificationFeedbackType.Success : Haptics.NotificationFeedbackType.Warning,
      );
    } finally {
      setSelfCheckRunning(false);
    }
  };

  const previewMarkdown = useMemo(
    () =>
      buildFeedbackMarkdown({
        details,
        includeDeviceInfo,
        includeLogs,
        deviceLines,
        recentLogs,
        maxLogChars: 1600,
      }).contextOnly,
    [details, deviceLines, includeDeviceInfo, includeLogs, recentLogs],
  );

  const handleSelectCategory = (next: FeedbackCategoryKey) => {
    if (!next || next === categoryKey) return;
    void Haptics.selectionAsync();
    setCategoryKey(next);
    // Match ODFeedbackView: feature/UI suggestions default logs off; bug reports turn logs back on
    if (next === 'feature' || next === 'ui') {
      setIncludeLogs(false);
    } else if (!includeLogs && includeDeviceInfo) {
      setIncludeLogs(true);
    }
  };

  const handleCopyReport = async () => {
    const title = resolveFeedbackTitle(currentCategory, summary, details);
    const { fullBody } = buildFeedbackMarkdown({
      details,
      includeDeviceInfo,
      includeLogs,
      deviceLines,
      recentLogs,
    });
    await Clipboard.setStringAsync(`# ${title}\n\n${fullBody}`);
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    toastSuccess('反馈报告已复制到剪贴板', {
      iosIcon: 'checkmark.circle.fill',
      iosIconColor: colors.brand,
    });
  };

  const handleSubmitToGitHub = async () => {
    const title = resolveFeedbackTitle(currentCategory, summary, details);
    const untruncated = buildFeedbackMarkdown({
      details,
      includeDeviceInfo,
      includeLogs,
      deviceLines,
      recentLogs,
    }).fullBody;

    // Always copy the untruncated Markdown report to clipboard as a reliable fallback (1:1 ODFeedbackView)
    await Clipboard.setStringAsync(untruncated).catch(() => {});

    let bodyForUrl = buildFeedbackMarkdown({
      details,
      includeDeviceInfo,
      includeLogs,
      deviceLines,
      recentLogs,
      maxLogChars: 1800,
    }).fullBody;

    const buildIssueUrl = (body: string) =>
      `${GITHUB_REPO_URL}/issues/new?title=${encodeURIComponent(title)}&labels=${encodeURIComponent(currentCategory.githubLabel)}&body=${encodeURIComponent(body)}`;

    let targetUrl = buildIssueUrl(bodyForUrl);
    // Guard against Safari / GitHub 8KB URL limits (1:1 ODFeedbackView)
    if (targetUrl.length > 6500) {
      bodyForUrl = `${
        buildFeedbackMarkdown({
          details,
          includeDeviceInfo,
          includeLogs,
          deviceLines,
          recentLogs,
          maxLogChars: 400,
        }).fullBody
      }\n\n_(完整诊断日志已复制到剪贴板，如需补充可直接粘贴)_`;
      targetUrl = buildIssueUrl(bodyForUrl);
    }

    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    toastSuccess('已复制备份，正在打开 GitHub', {
      iosIcon: 'paperplane.fill',
      iosIconColor: colors.brand,
    });
    await Linking.openURL(targetUrl).catch(() => {
      toastError('无法打开 GitHub 页面');
    });
  };

  const handleBrowseIssues = () => {
    void Haptics.selectionAsync();
    void Linking.openURL(`${GITHUB_REPO_URL}/issues`).catch(() => {
      toastError('无法打开 GitHub Issues');
    });
  };

  const handleExportLogFile = async () => {
    if (exportingLog) return;
    setExportingLog(true);
    void Haptics.selectionAsync();
    try {
      const appVersion = Constants.expoConfig?.version ?? '1.0.8';
      const osVersion = Device.osVersion ?? String(Platform.Version);
      const header = `NodeDock v${appVersion} — iOS ${osVersion}\n${deviceLines.join('\n')}`;
      const text = getFullDiagnosticSessionLog(header);
      const logFile = new File(Paths.cache, 'NodeDock-log.txt');
      logFile.write(text);
      await Share.share({ url: logFile.uri });
    } catch (err) {
      toastError('导出日志失败', err instanceof Error ? err.message : '请稍后重试');
    } finally {
      setExportingLog(false);
    }
  };

  return (
    <SafeScreen>
      <Stack.Screen options={getIosNativeFormScreenOptions('反馈与支持', colors.isDark)} />
      <Host style={styles.host} colorScheme={colors.isDark ? 'dark' : 'light'}>
        <Form modifiers={[tint(colors.brand)]}>
          {/* 1. Describe Your Feedback */}
          <Section title="描述你的反馈">
            <Picker<FeedbackCategoryKey>
              selection={categoryKey}
              onSelectionChange={handleSelectCategory}
              label={
                <SettingsIconTitle
                  title="反馈类型"
                  systemName={currentCategory.systemName}
                  color="blue"
                />
              }
            >
              {FEEDBACK_CATEGORIES.map((cat) => (
                <Text key={cat.key} modifiers={[tag(cat.key)]}>
                  {cat.title}
                </Text>
              ))}
            </Picker>

            <TextField placeholder="简短标题（可选）" onTextChange={setSummary} />

            <TextField
              placeholder={currentCategory.placeholder}
              axis="vertical"
              onTextChange={setDetails}
              modifiers={[lineLimit({ min: 5, max: 10 })]}
            />
          </Section>

          {/* 2. Diagnostics Context */}
          <Section
            title="诊断上下文"
            footer={
              <Text
                modifiers={[
                  font({ textStyle: 'footnote' }),
                  foregroundStyle({ type: 'hierarchical', style: 'secondary' }),
                ]}
              >
                登录密码、Cookie、NodeImage API Key 及个人账号隐私信息绝不会被包含在反馈内容中。
              </Text>
            }
          >
            <Toggle
              isOn={includeDeviceInfo}
              onIsOnChange={(next) => {
                void Haptics.selectionAsync();
                setIncludeDeviceInfo(next);
              }}
            >
              <SettingsIconTitle title="附带设备与版本信息" systemName="iphone.gen3" color="teal" />
            </Toggle>

            <Toggle
              isOn={includeLogs}
              onIsOnChange={(next) => {
                void Haptics.selectionAsync();
                setIncludeLogs(next);
              }}
            >
              <SettingsIconTitle
                title="附带近期运行日志摘要"
                systemName="text.alignleft"
                color="indigo"
              />
            </Toggle>

            {includeDeviceInfo || includeLogs ? (
              <DisclosureGroup
                label="预览将附带的诊断信息"
                isExpanded={showPreview}
                onIsExpandedChange={setShowPreview}
              >
                <Text
                  modifiers={[
                    font({ design: 'monospaced', textStyle: 'caption' }),
                    foregroundStyle({ type: 'hierarchical', style: 'secondary' }),
                    textSelection(true),
                  ]}
                >
                  {previewMarkdown}
                </Text>
              </DisclosureGroup>
            ) : null}
          </Section>

          {/* 网络自检 */}
          <Section
            title="网络自检"
            footer={
              <Text
                modifiers={[
                  font({ textStyle: 'footnote' }),
                  foregroundStyle({ type: 'hierarchical', style: 'secondary' }),
                ]}
              >
                {selfCheckReport
                  ? `当前网络：${selfCheckReport.networkType}。结果已写入诊断日志，附带日志反馈或导出日志时会一并包含。`
                  : '分别测试 NodeSeek 主站与 RSS 能否连上以及响应耗时，结果会写入诊断日志。'}
              </Text>
            }
          >
            {SELF_CHECK_TARGETS.map((target) => {
              const result = selfCheckReport?.results.find((r) => r.key === target.key);
              return (
                <HStack key={target.key} spacing={12}>
                  <SettingsIconTitle
                    title={target.label}
                    subtitle={result ? formatSelfCheckResult(result) : target.url}
                    systemName={target.key === 'site' ? 'globe' : 'dot.radiowaves.up.forward'}
                    color={target.key === 'site' ? 'blue' : 'orange'}
                  />
                  <Spacer />
                  {result ? (
                    <Image
                      systemName={VERDICT_SYMBOL[result.verdict]}
                      size={17}
                      color={VERDICT_COLOR[result.verdict]}
                    />
                  ) : null}
                </HStack>
              );
            })}
            <Button
              onPress={() => void handleRunSelfCheck()}
              modifiers={[disabled(selfCheckRunning)]}
            >
              <HStack spacing={8}>
                <Image
                  systemName="stethoscope"
                  size={15}
                  color={selfCheckRunning ? '#8E8E93' : colors.brand}
                />
                <Text modifiers={[foregroundStyle(selfCheckRunning ? '#8E8E93' : colors.brand)]}>
                  {selfCheckRunning ? '正在检测…' : selfCheckReport ? '重新检测' : '开始检测'}
                </Text>
                <Spacer />
              </HStack>
            </Button>
          </Section>

          {/* 3. Submit Section */}
          <Section
            footer={
              <Text
                modifiers={[
                  font({ textStyle: 'footnote' }),
                  foregroundStyle({ type: 'hierarchical', style: 'secondary' }),
                ]}
              >
                点击提交将在浏览器中打开预填好标题、标签与环境信息的 GitHub Issue
                页面，同时自动将完整报告复制到剪贴板作为备份。
              </Text>
            }
          >
            <Button onPress={() => void handleSubmitToGitHub()}>
              <HStack spacing={8}>
                <Spacer />
                <Image systemName="paperplane.fill" size={15} color={colors.brand} />
                <Text modifiers={[font({ textStyle: 'headline' }), foregroundStyle(colors.brand)]}>
                  在 GitHub 提交反馈
                </Text>
                <Spacer />
              </HStack>
            </Button>

            <Button onPress={() => void handleCopyReport()}>
              <HStack spacing={12}>
                <SettingsIconTitle
                  title="复制完整反馈报告"
                  systemName="doc.on.doc.fill"
                  color="cyan"
                />
                <Spacer />
              </HStack>
            </Button>
          </Section>

          {/* 4. Quick Support */}
          <Section title="快捷支持">
            <Button onPress={handleBrowseIssues}>
              <HStack spacing={12}>
                <SettingsIconTitle
                  title="浏览已有 Issues"
                  subtitle="查看已知问题、解决方案与开发者回复"
                  systemName="text.magnifyingglass"
                  color="orange"
                />
                <Spacer />
                <Image
                  systemName="arrow.up.right"
                  size={13}
                  modifiers={[foregroundStyle({ type: 'hierarchical', style: 'tertiary' })]}
                />
              </HStack>
            </Button>

            <Button onPress={() => void handleExportLogFile()} modifiers={[disabled(exportingLog)]}>
              <HStack spacing={12}>
                <SettingsIconTitle
                  title="导出完整日志文件"
                  subtitle="生成 .txt 会话诊断日志以便手动作为附件上传"
                  systemName="doc.zipper"
                  color="purple"
                />
                <Spacer />
                <Image
                  systemName="square.and.arrow.up"
                  size={13}
                  modifiers={[foregroundStyle({ type: 'hierarchical', style: 'tertiary' })]}
                />
              </HStack>
            </Button>
          </Section>
        </Form>
      </Host>
    </SafeScreen>
  );
}

const VERDICT_SYMBOL: Record<SelfCheckVerdict, SFSymbol> = {
  ok: 'checkmark.circle.fill',
  challenge: 'shield.lefthalf.filled',
  http_error: 'exclamationmark.triangle.fill',
  timeout: 'clock.badge.exclamationmark',
  network_error: 'xmark.circle.fill',
};

const VERDICT_COLOR: Record<SelfCheckVerdict, string> = {
  ok: '#34C759',
  challenge: '#FF9500',
  http_error: '#FF9500',
  timeout: '#FF3B30',
  network_error: '#FF3B30',
};

const styles = StyleSheet.create({
  host: {
    flex: 1,
  },
});
