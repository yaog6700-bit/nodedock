import {
  Button,
  ContentUnavailableView,
  DatePicker,
  Form,
  HStack,
  Host,
  Image,
  Picker,
  Section,
  Spacer,
  Stepper,
  SwipeActions,
  Text,
  TextField,
  Toggle,
  VStack,
  type TextFieldRef,
} from '@expo/ui/swift-ui';
import {
  autocorrectionDisabled,
  datePickerStyle,
  disabled,
  font,
  foregroundStyle,
  keyboardType,
  labelsHidden,
  lineLimit,
  pickerStyle,
  tag,
  textSelection,
  tint,
} from '@expo/ui/swift-ui/modifiers';
import * as Clipboard from 'expo-clipboard';
import * as Haptics from 'expo-haptics';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Alert, StyleSheet } from 'react-native';

import { SafeScreen } from '@/components/SafeScreen';
import {
  getIosNativeFormScreenOptions,
  IOS_SETTINGS_COLORS,
  SettingsIcon,
  SettingsIconTitle,
  SettingsLinkRow,
} from '@/components/settings/SettingsRows';
import { useAuth } from '@/store/AuthProvider';
import {
  checkAndSaveLuckyDrawResult,
  trackLuckyDraw,
  untrackLuckyDraw,
  useLuckyDrawRecords,
  type LuckyDrawRecord,
} from '@/store/luckyDrawsStore';
import { useAppTheme } from '@/theme/ThemeProvider';
import {
  buildLuckyDrawUrl,
  formatLuckyCountdown,
  formatLuckyDateTime,
  parseLuckyDrawUrl,
} from '@/utils/luckyDrawMarker';
import { toastError, toastInfo, toastSuccess } from '@/utils/toast';

type AssistantTab = 'records' | 'create';
type RecordFilter = 'all' | 'waiting' | 'won' | 'drawn';

interface TimePreset {
  key: string;
  label: string;
  computeMs?: (nowMs: number) => number;
}

function nextTonightOrTomorrowHour(nowMs: number, hour: number, addDays = 0): number {
  const d = new Date(nowMs);
  d.setDate(d.getDate() + addDays);
  d.setHours(hour, 0, 0, 0);
  if (d.getTime() <= nowMs + 60_000) {
    d.setDate(d.getDate() + 1);
  }
  return d.getTime();
}

const TIME_PRESETS: TimePreset[] = [
  { key: 'custom', label: '自由选择日期时间' },
  { key: '30m', label: '30 分钟后', computeMs: (now) => now + 30 * 60_000 },
  { key: '1h', label: '1 小时后', computeMs: (now) => now + 60 * 60_000 },
  { key: '3h', label: '3 小时后', computeMs: (now) => now + 3 * 3600_000 },
  { key: '6h', label: '6 小时后', computeMs: (now) => now + 6 * 3600_000 },
  { key: '12h', label: '12 小时后', computeMs: (now) => now + 12 * 3600_000 },
  { key: 'tonight20', label: '今晚 20:00', computeMs: (now) => nextTonightOrTomorrowHour(now, 20) },
  { key: 'tonight22', label: '今晚 22:00', computeMs: (now) => nextTonightOrTomorrowHour(now, 22) },
  { key: '24h', label: '24 小时后', computeMs: (now) => now + 24 * 3600_000 },
  {
    key: 'tomorrow20',
    label: '明晚 20:00',
    computeMs: (now) => nextTonightOrTomorrowHour(now, 20, 1),
  },
  { key: '48h', label: '48 小时后', computeMs: (now) => now + 48 * 3600_000 },
];

function extractPostIdInput(raw: string): string {
  const trimmed = raw.trim();
  const postMatch = trimmed.match(/post[-/=](\d+)/i);
  if (postMatch) return postMatch[1];
  return trimmed.replace(/[^\d]/g, '');
}

export function NativeLuckyAssistantScreen() {
  const params = useLocalSearchParams<{ tab?: string; postId?: string; title?: string }>();
  const { colors } = useAppTheme();
  const { webSession } = useAuth();
  const records = useLuckyDrawRecords();

  const [activeTab, setActiveTab] = useState<AssistantTab>(
    params.tab === 'create' ? 'create' : 'records',
  );
  const [filter, setFilter] = useState<RecordFilter>('all');
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [checkingKey, setCheckingKey] = useState<string | null>(null);
  const [batchChecking, setBatchChecking] = useState(false);

  // 原生抽奖链接生成表单状态
  const postIdFieldRef = useRef<TextFieldRef>(null);
  const [postIdText, setPostIdText] = useState(() => extractPostIdInput(params.postId ?? ''));
  const [prizeCount, setPrizeCount] = useState(1);
  const [startFloor, setStartFloor] = useState(1);
  const [dedupSameUser, setDedupSameUser] = useState(true);
  const [selectedPresetKey, setSelectedPresetKey] = useState('3h');
  const [drawTimeMs, setDrawTimeMs] = useState(() => Date.now() + 3 * 3600_000);

  useEffect(() => {
    if (params.tab === 'create') {
      setActiveTab('create');
    }
    if (params.postId) {
      const clean = extractPostIdInput(params.postId);
      setPostIdText(clean);
      void postIdFieldRef.current?.setText(clean);
    }
  }, [params.postId, params.tab]);

  useEffect(() => {
    if (activeTab === 'create' && postIdText) {
      void postIdFieldRef.current?.setText(postIdText);
    }
  }, [activeTab, postIdText]);

  useEffect(() => {
    const timer = setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  const stats = useMemo(() => {
    let waiting = 0;
    let won = 0;
    for (const r of records) {
      if (r.status === 'waiting') waiting += 1;
      if (r.status === 'won') won += 1;
    }
    return { total: records.length, waiting, won };
  }, [records]);

  const filteredRecords = useMemo(() => {
    switch (filter) {
      case 'waiting':
        return records.filter((r) => r.status === 'waiting');
      case 'won':
        return records.filter((r) => r.status === 'won');
      case 'drawn':
        return records.filter((r) => r.status !== 'waiting');
      default:
        return records;
    }
  }, [filter, records]);

  const dueWaitingRecords = useMemo(
    () => records.filter((r) => r.status === 'waiting' && r.drawTimeMs <= nowMs),
    [nowMs, records],
  );

  const handleCheckSingle = async (record: LuckyDrawRecord) => {
    if (checkingKey || batchChecking) return;
    const parsed = parseLuckyDrawUrl(record.luckyUrl, record.postId);
    if (!parsed) return;
    void Haptics.selectionAsync();
    setCheckingKey(record.key);
    try {
      const res = await checkAndSaveLuckyDrawResult(parsed, {
        activeUsername: webSession?.username,
        topicTitle: record.topicTitle,
        authorUsername: record.authorUsername,
        persistIfUntracked: true,
      });
      if (res.status === 'pending') {
        toastInfo('尚未到达开奖时间', formatLuckyDateTime(record.drawTimeMs));
      } else if (res.isWinner) {
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        toastSuccess('🎉 恭喜你中奖了！', {
          message: record.topicTitle || `主题 #${record.postId}`,
          iosIcon: 'sparkles',
        });
      } else if (res.winners.length > 0) {
        toastSuccess(`已更新开奖结果（共 ${res.winners.length} 位中奖）`);
      } else {
        toastInfo('暂未解析到中奖楼层', '可点「打开官方公证页」核验');
      }
    } catch (err) {
      toastError('查询失败', err instanceof Error ? err.message : '请稍后重试');
    } finally {
      setCheckingKey(null);
    }
  };

  const handleBatchCheckDue = async () => {
    if (batchChecking || dueWaitingRecords.length === 0) return;
    void Haptics.selectionAsync();
    setBatchChecking(true);
    let wonCount = 0;
    let checkedCount = 0;
    try {
      for (const rec of dueWaitingRecords) {
        const parsed = parseLuckyDrawUrl(rec.luckyUrl, rec.postId);
        if (!parsed) continue;
        try {
          const res = await checkAndSaveLuckyDrawResult(parsed, {
            activeUsername: webSession?.username,
            topicTitle: rec.topicTitle,
            authorUsername: rec.authorUsername,
            persistIfUntracked: true,
          });
          if (res.status !== 'pending') {
            checkedCount += 1;
            if (res.isWinner) wonCount += 1;
          }
        } catch {
          // 单条失败不中断其余查询
        }
      }
      if (wonCount > 0) {
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        toastSuccess(`🎉 恭喜！你有 ${wonCount} 个抽奖中奖了！`);
      } else if (checkedCount > 0) {
        toastSuccess(`已刷新 ${checkedCount} 条到期抽奖结果`);
      } else {
        toastInfo('暂无已开出的新结果');
      }
    } finally {
      setBatchChecking(false);
    }
  };

  const confirmRemoveRecord = (record: LuckyDrawRecord) => {
    void Haptics.selectionAsync();
    Alert.alert(
      '移除抽奖记录',
      `确定移除「${record.topicTitle || `主题 #${record.postId}`}」并取消其本地开奖通知吗？`,
      [
        { text: '取消', style: 'cancel' },
        {
          text: '移除',
          style: 'destructive',
          onPress: () => {
            void untrackLuckyDraw(record.key);
          },
        },
      ],
    );
  };

  const parsedPostId = Number(extractPostIdInput(postIdText));
  const validPostId = Number.isSafeInteger(parsedPostId) && parsedPostId > 0 ? parsedPostId : 0;

  const generatedUrl = useMemo(() => {
    if (!validPostId) return '';
    return buildLuckyDrawUrl({
      postId: validPostId,
      drawTimeMs,
      prizeCount,
      startFloor,
      allowDuplicate: !dedupSameUser,
      mode: 'view',
    });
  }, [dedupSameUser, drawTimeMs, prizeCount, startFloor, validPostId]);

  const handlePastePostUrl = async () => {
    void Haptics.selectionAsync();
    const clip = await Clipboard.getStringAsync();
    const extracted = extractPostIdInput(clip);
    if (extracted) {
      setPostIdText(extracted);
      await postIdFieldRef.current?.setText(extracted);
      toastSuccess(`已识别主题 ID：${extracted}`);
    } else {
      toastInfo('剪贴板中未找到有效的帖子链接或 ID');
    }
  };

  const handleCopyGenerated = async (asMarkdown: boolean) => {
    if (!generatedUrl) {
      toastError('请先填写有效的主题帖 ID');
      return;
    }
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    const text = asMarkdown ? `[🎁 点击查看 NodeSeek 官方开奖结果](${generatedUrl})` : generatedUrl;
    await Clipboard.setStringAsync(text);
    toastSuccess(asMarkdown ? '已复制 Markdown 抽奖链接' : '已复制官方抽奖链接', {
      message: '粘贴到你的主题帖或回复正文中即可自动渲染原生抽奖卡片',
      iosIcon: 'doc.on.clipboard.fill',
    });
  };

  const handleTrackGenerated = async () => {
    if (!generatedUrl) {
      toastError('请先填写有效的主题帖 ID');
      return;
    }
    const parsed = parseLuckyDrawUrl(generatedUrl, validPostId);
    if (!parsed) return;
    void Haptics.selectionAsync();
    const { scheduledNotification } = await trackLuckyDraw(parsed, {
      topicTitle: params.title || undefined,
      authorUsername: webSession?.username,
      scheduleNotification: drawTimeMs > Date.now(),
    });
    toastSuccess(scheduledNotification ? '已保存并开启到点开奖提醒' : '已加入我的抽奖记录');
    setActiveTab('records');
  };

  return (
    <SafeScreen>
      <Stack.Screen
        options={{
          ...getIosNativeFormScreenOptions('抽奖助手', colors.isDark),
          headerBackButtonDisplayMode: 'minimal',
        }}
      />
      {activeTab === 'records' && dueWaitingRecords.length > 0 ? (
        <Stack.Toolbar placement="right">
          <Stack.Toolbar.Button
            icon="arrow.clockwise"
            disabled={batchChecking}
            accessibilityLabel="批量查询到期开奖结果"
            onPress={() => void handleBatchCheckDue()}
          >
            {`查开奖(${dueWaitingRecords.length})`}
          </Stack.Toolbar.Button>
        </Stack.Toolbar>
      ) : null}

      <Host
        style={styles.host}
        colorScheme={colors.isDark ? 'dark' : 'light'}
        modifiers={[tint(colors.brand)]}
      >
        <Form>
          <Section>
            <Picker
              label="功能切换"
              selection={activeTab}
              onSelectionChange={(next: string) => {
                void Haptics.selectionAsync();
                setActiveTab(next as AssistantTab);
              }}
              modifiers={[pickerStyle('segmented'), labelsHidden()]}
            >
              <Text modifiers={[tag('records')]}>
                {stats.total > 0 ? `我的抽奖 (${stats.total})` : '我的抽奖'}
              </Text>
              <Text modifiers={[tag('create')]}>生成抽奖链接</Text>
            </Picker>
          </Section>

          {activeTab === 'records' ? (
            <>
              <Section>
                <Picker
                  label={
                    <SettingsIconTitle
                      title="状态筛选"
                      systemName="line.3.horizontal.decrease.circle.fill"
                      color="pink"
                    />
                  }
                  selection={filter}
                  onSelectionChange={(next: string) => {
                    void Haptics.selectionAsync();
                    setFilter(next as RecordFilter);
                  }}
                  modifiers={[pickerStyle('menu')]}
                >
                  <Text modifiers={[tag('all')]}>{`全部 (${stats.total})`}</Text>
                  <Text modifiers={[tag('waiting')]}>{`待开奖 (${stats.waiting})`}</Text>
                  <Text modifiers={[tag('won')]}>{`🎉 已中奖 (${stats.won})`}</Text>
                  <Text modifiers={[tag('drawn')]}>已开奖</Text>
                </Picker>

                {dueWaitingRecords.length > 0 ? (
                  <Button
                    modifiers={[disabled(batchChecking)]}
                    onPress={() => void handleBatchCheckDue()}
                  >
                    <HStack spacing={12}>
                      <SettingsIcon systemName="sparkles" color="orange" />
                      <Text modifiers={[foregroundStyle(colors.brand)]}>
                        {batchChecking
                          ? '正在刷新到期开奖结果…'
                          : `一键查询到期抽奖 (${dueWaitingRecords.length})`}
                      </Text>
                    </HStack>
                  </Button>
                ) : null}
              </Section>

              {filteredRecords.length === 0 ? (
                <Section>
                  <ContentUnavailableView
                    title={filter === 'won' ? '还没有中奖记录' : '暂无追踪中的抽奖'}
                    systemImage="gift"
                    description="浏览含有 nodeseek.com/lucky 抽奖链接的帖子时，点击抽奖卡上的「加入开奖提醒」即可在此追踪并接收准点本地通知。"
                  />
                  <Button
                    onPress={() => {
                      void Haptics.selectionAsync();
                      setActiveTab('create');
                    }}
                  >
                    <HStack spacing={12}>
                      <SettingsIcon systemName="wand.and.stars" color="pink" />
                      <Text modifiers={[foregroundStyle(colors.brand)]}>去生成官方抽奖链接</Text>
                    </HStack>
                  </Button>
                </Section>
              ) : (
                filteredRecords.map((rec) => {
                  const isDue = nowMs >= rec.drawTimeMs;
                  const isWon = rec.status === 'won';
                  const isChecking = checkingKey === rec.key;
                  const statusLabel = isWon
                    ? '🎉 已中奖'
                    : rec.status === 'lost'
                      ? '未中奖'
                      : rec.status === 'drawn'
                        ? '已开奖'
                        : formatLuckyCountdown(rec.drawTimeMs, nowMs);

                  return (
                    <Section
                      key={rec.key}
                      title={`${statusLabel} · 开奖 ${formatLuckyDateTime(rec.drawTimeMs)}`}
                    >
                      <SwipeActions>
                        <Button
                          onPress={() => {
                            void Haptics.selectionAsync();
                            router.push({
                              pathname: '/topic/[id]',
                              params: {
                                id: String(rec.postId),
                                ...(rec.myReplyFloor ? { floor: String(rec.myReplyFloor) } : {}),
                              },
                            });
                          }}
                        >
                          <HStack spacing={12}>
                            <SettingsIcon
                              systemName={isWon ? 'trophy.fill' : 'gift.fill'}
                              color={isWon ? 'green' : 'pink'}
                            />
                            <VStack alignment="leading" spacing={3}>
                              <Text
                                modifiers={[
                                  font({ weight: 'semibold' }),
                                  foregroundStyle({ type: 'hierarchical', style: 'primary' }),
                                  lineLimit(2),
                                ]}
                              >
                                {rec.topicTitle || `NodeSeek 抽奖主题 #${rec.postId}`}
                              </Text>
                              <Text
                                modifiers={[
                                  font({ textStyle: 'caption' }),
                                  foregroundStyle({ type: 'hierarchical', style: 'secondary' }),
                                ]}
                              >
                                {`抽 ${rec.prizeCount} 份 · #${rec.startFloor} 楼起 · ${rec.allowDuplicate ? '允许重复' : '同人去重'}${rec.myReplyFloor ? ` · 我的楼层 #${rec.myReplyFloor}` : ''}`}
                              </Text>
                            </VStack>
                            <Spacer />
                            <Image
                              systemName="chevron.right"
                              size={13}
                              color="#8E8E93"
                              modifiers={[
                                foregroundStyle({ type: 'hierarchical', style: 'tertiary' }),
                              ]}
                            />
                          </HStack>
                        </Button>

                        <SwipeActions.Actions edge="trailing" allowsFullSwipe>
                          <Button
                            role="destructive"
                            systemImage="trash"
                            label="移除"
                            onPress={() => {
                              void Haptics.notificationAsync(
                                Haptics.NotificationFeedbackType.Success,
                              );
                              void untrackLuckyDraw(rec.key);
                            }}
                          />
                        </SwipeActions.Actions>
                      </SwipeActions>

                      {rec.winners && rec.winners.length > 0
                        ? rec.winners.map((w, idx) => (
                            <Button
                              key={`${w.floor ?? idx}:${w.username}`}
                              onPress={() => {
                                void Haptics.selectionAsync();
                                router.push({
                                  pathname: '/topic/[id]',
                                  params: {
                                    id: String(rec.postId),
                                    ...(w.floor ? { floor: String(w.floor) } : {}),
                                  },
                                });
                              }}
                            >
                              <HStack spacing={10}>
                                <SettingsIcon systemName="rosette" color="orange" />
                                <Text
                                  modifiers={[
                                    foregroundStyle({ type: 'hierarchical', style: 'primary' }),
                                  ]}
                                >
                                  {w.username.startsWith('#') ? w.username : `@${w.username}`}
                                </Text>
                                <Spacer />
                                {w.floor ? (
                                  <Text
                                    modifiers={[
                                      font({ textStyle: 'subheadline', design: 'monospaced' }),
                                      foregroundStyle({ type: 'hierarchical', style: 'secondary' }),
                                    ]}
                                  >
                                    {`#${w.floor} 楼`}
                                  </Text>
                                ) : null}
                              </HStack>
                            </Button>
                          ))
                        : null}

                      {isDue ? (
                        <Button
                          modifiers={[disabled(isChecking)]}
                          onPress={() => void handleCheckSingle(rec)}
                        >
                          <HStack spacing={12}>
                            <SettingsIcon systemName="sparkles" color="purple" />
                            <Text modifiers={[foregroundStyle(colors.brand)]}>
                              {isChecking
                                ? '正在查询开奖结果…'
                                : rec.winners && rec.winners.length > 0
                                  ? '刷新开奖名单'
                                  : '查询中奖名单'}
                            </Text>
                          </HStack>
                        </Button>
                      ) : null}

                      <SettingsLinkRow
                        title="打开官方公证开奖页"
                        systemName="safari.fill"
                        color="blue"
                        onPress={() =>
                          router.push({
                            pathname: '/in-app-browser',
                            params: { url: rec.luckyUrl },
                          })
                        }
                      />

                      <Button role="destructive" onPress={() => confirmRemoveRecord(rec)}>
                        <HStack spacing={12}>
                          <SettingsIcon systemName="trash.fill" color="red" />
                          <Text modifiers={[foregroundStyle(IOS_SETTINGS_COLORS.red)]}>
                            移除该抽奖记录
                          </Text>
                        </HStack>
                      </Button>
                    </Section>
                  );
                })
              )}
            </>
          ) : (
            <>
              <Section
                title="绑定抽奖主题帖"
                footer={
                  <Text
                    modifiers={[
                      font({ textStyle: 'footnote' }),
                      foregroundStyle({ type: 'hierarchical', style: 'secondary' }),
                    ]}
                  >
                    先在论坛发出抽奖帖，也可在任意帖子详情页右上角「⋯ → 生成抽奖链接…」自动带入主题
                    ID。
                  </Text>
                }
              >
                <HStack spacing={12}>
                  <SettingsIcon systemName="number.square.fill" color="blue" />
                  <TextField
                    ref={postIdFieldRef}
                    placeholder="输入主题帖 ID（如 1145353）"
                    onTextChange={(val) => setPostIdText(extractPostIdInput(val))}
                    modifiers={[keyboardType('numeric'), autocorrectionDisabled()]}
                  />
                </HStack>

                <Button onPress={() => void handlePastePostUrl()}>
                  <HStack spacing={12}>
                    <SettingsIcon systemName="doc.on.clipboard.fill" color="indigo" />
                    <Text modifiers={[foregroundStyle(colors.brand)]}>
                      从剪贴板识别帖子链接或 ID
                    </Text>
                  </HStack>
                </Button>
              </Section>

              <Section title="奖品名额与楼层规则">
                <Stepper
                  label={`抽取中奖人数：${prizeCount} 人`}
                  value={prizeCount}
                  min={1}
                  max={500}
                  step={1}
                  onValueChange={(next) => {
                    void Haptics.selectionAsync();
                    setPrizeCount(Math.max(1, Math.min(500, Math.round(next))));
                  }}
                />

                <Stepper
                  label={`起始参与楼层：#${startFloor} 楼起`}
                  value={startFloor}
                  min={1}
                  max={9999}
                  step={1}
                  onValueChange={(next) => {
                    void Haptics.selectionAsync();
                    setStartFloor(Math.max(1, Math.min(9999, Math.round(next))));
                  }}
                />

                <Toggle
                  isOn={dedupSameUser}
                  onIsOnChange={(next) => {
                    void Haptics.selectionAsync();
                    setDedupSameUser(next);
                  }}
                >
                  <SettingsIconTitle
                    title="同一用户去重"
                    subtitle={
                      dedupSameUser
                        ? '每人最多中奖一次（防刷楼，duplicate=false）'
                        : '允许同一用户多次中奖（duplicate=true）'
                    }
                    systemName="person.2.badge.gearshape.fill"
                    color="teal"
                  />
                </Toggle>
              </Section>

              <Section
                title="设定开奖时间"
                footer={
                  <Text
                    modifiers={[
                      font({ textStyle: 'footnote' }),
                      foregroundStyle({ type: 'hierarchical', style: 'secondary' }),
                    ]}
                  >
                    {`当前设定：${formatLuckyDateTime(drawTimeMs)}（${formatLuckyCountdown(drawTimeMs, nowMs)}）`}
                  </Text>
                }
              >
                <DatePicker
                  selection={new Date(drawTimeMs)}
                  range={{ start: new Date(Date.now() + 60_000) }}
                  displayedComponents={['date', 'hourAndMinute']}
                  onDateChange={(date) => {
                    setSelectedPresetKey('custom');
                    setDrawTimeMs(date.getTime());
                  }}
                  modifiers={[datePickerStyle('compact')]}
                >
                  <SettingsIconTitle
                    title="开奖日期与时间"
                    systemName="calendar.badge.clock"
                    color="pink"
                  />
                </DatePicker>

                <Picker
                  label={
                    <SettingsIconTitle
                      title="快捷时间预设"
                      systemName="clock.arrow.circlepath"
                      color="orange"
                    />
                  }
                  selection={selectedPresetKey}
                  onSelectionChange={(next: string) => {
                    void Haptics.selectionAsync();
                    setSelectedPresetKey(next);
                    const found = TIME_PRESETS.find((p) => p.key === next);
                    if (found?.computeMs) {
                      setDrawTimeMs(found.computeMs(Date.now()));
                    }
                  }}
                  modifiers={[pickerStyle('menu')]}
                >
                  {TIME_PRESETS.map((preset) => (
                    <Text key={preset.key} modifiers={[tag(preset.key)]}>
                      {preset.label}
                    </Text>
                  ))}
                </Picker>
              </Section>

              <Section title="生成的官方公证链接">
                <Text
                  modifiers={[
                    font({ textStyle: 'footnote', design: 'monospaced' }),
                    foregroundStyle({
                      type: 'hierarchical',
                      style: generatedUrl ? 'primary' : 'tertiary',
                    }),
                    textSelection(true),
                  ]}
                >
                  {generatedUrl ||
                    '填写上方主题帖 ID 后自动生成 https://www.nodeseek.com/lucky?...'}
                </Text>

                <Button
                  modifiers={[disabled(!generatedUrl)]}
                  onPress={() => void handleCopyGenerated(true)}
                >
                  <HStack spacing={12}>
                    <SettingsIcon systemName="doc.on.doc.fill" color="pink" />
                    <Text modifiers={[foregroundStyle(colors.brand)]}>
                      复制 Markdown 抽奖链接（推荐贴入正文）
                    </Text>
                  </HStack>
                </Button>

                <Button
                  modifiers={[disabled(!generatedUrl)]}
                  onPress={() => void handleCopyGenerated(false)}
                >
                  <HStack spacing={12}>
                    <SettingsIcon systemName="link" color="blue" />
                    <Text modifiers={[foregroundStyle({ type: 'hierarchical', style: 'primary' })]}>
                      仅复制纯 URL 链接
                    </Text>
                  </HStack>
                </Button>

                <Button
                  modifiers={[disabled(!generatedUrl)]}
                  onPress={() => void handleTrackGenerated()}
                >
                  <HStack spacing={12}>
                    <SettingsIcon systemName="bell.badge.fill" color="green" />
                    <Text modifiers={[foregroundStyle({ type: 'hierarchical', style: 'primary' })]}>
                      保存到「我的抽奖」并开启准点提醒
                    </Text>
                  </HStack>
                </Button>
              </Section>
            </>
          )}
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
