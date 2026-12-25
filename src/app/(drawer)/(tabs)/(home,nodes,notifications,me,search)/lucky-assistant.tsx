import Ionicons from '@react-native-vector-icons/ionicons';
import * as Clipboard from 'expo-clipboard';
import * as Haptics from 'expo-haptics';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import React, { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';

import { EmptyState } from '@/components/EmptyState';
import { SafeScreen } from '@/components/SafeScreen';
import { NativeLuckyAssistantScreen } from '@/components/settings/NativeLuckyAssistantScreen';
import { useAuth } from '@/store/AuthProvider';
import {
  checkAndSaveLuckyDrawResult,
  trackLuckyDraw,
  untrackLuckyDraw,
  useLuckyDrawRecords,
  type LuckyDrawRecord,
} from '@/store/luckyDrawsStore';
import { useAppTheme } from '@/theme/ThemeProvider';
import { radius, spacing } from '@/theme/tokens';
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
  computeMs: (nowMs: number) => number;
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
  { key: '30m', label: '30分钟后', computeMs: (now) => now + 30 * 60_000 },
  { key: '1h', label: '1小时后', computeMs: (now) => now + 60 * 60_000 },
  { key: '3h', label: '3小时后', computeMs: (now) => now + 3 * 3600_000 },
  { key: '6h', label: '6小时后', computeMs: (now) => now + 6 * 3600_000 },
  { key: '12h', label: '12小时后', computeMs: (now) => now + 12 * 3600_000 },
  { key: '24h', label: '24小时后', computeMs: (now) => now + 24 * 3600_000 },
  { key: 'tonight20', label: '今晚 20:00', computeMs: (now) => nextTonightOrTomorrowHour(now, 20) },
  { key: 'tonight22', label: '今晚 22:00', computeMs: (now) => nextTonightOrTomorrowHour(now, 22) },
  {
    key: 'tomorrow20',
    label: '明晚 20:00',
    computeMs: (now) => nextTonightOrTomorrowHour(now, 20, 1),
  },
  { key: '48h', label: '48小时后', computeMs: (now) => now + 48 * 3600_000 },
];

function extractPostIdInput(raw: string): string {
  const trimmed = raw.trim();
  const postMatch = trimmed.match(/post[-/=](\d+)/i);
  if (postMatch) return postMatch[1];
  return trimmed.replace(/[^\d]/g, '');
}

export default function LuckyAssistantScreen() {
  if (Platform.OS === 'ios') {
    return <NativeLuckyAssistantScreen />;
  }
  return <LegacyLuckyAssistantScreen />;
}

function LegacyLuckyAssistantScreen() {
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

  // Link Generator state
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
      setPostIdText(extractPostIdInput(params.postId));
    }
  }, [params.postId, params.tab]);

  useEffect(() => {
    const timer = setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => clearInterval(timer);
  }, []);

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

  const stats = useMemo(() => {
    let waiting = 0;
    let won = 0;
    for (const r of records) {
      if (r.status === 'waiting') waiting += 1;
      if (r.status === 'won') won += 1;
    }
    return { total: records.length, waiting, won };
  }, [records]);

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
        toastInfo('暂未解析到中奖楼层', '可点「官方页」直接核验');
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
          // 单条失败不阻塞后续查询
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

  const handleRemoveRecord = (record: LuckyDrawRecord) => {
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
      message: '粘贴到你的主题帖或回复正文中即可自动渲染抽奖卡片',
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

  const roseAccent = colors.isDark ? '#FB7185' : '#E11D48';

  return (
    <SafeScreen>
      <Stack.Screen
        options={{
          title: '抽奖助手',
          headerBackButtonDisplayMode: 'minimal',
        }}
      />

      {/* Top Segmented Switch */}
      <View style={[styles.topSegmentWrap, { backgroundColor: colors.canvas }]}>
        <View
          style={[
            styles.segmentTrack,
            { backgroundColor: colors.surface2, borderColor: colors.divider },
          ]}
        >
          {(
            [
              {
                key: 'records' as const,
                label: stats.total > 0 ? `我的抽奖 (${stats.total})` : '我的抽奖',
                icon: 'gift-outline' as const,
              },
              {
                key: 'create' as const,
                label: '生成抽奖链接',
                icon: 'sparkles-outline' as const,
              },
            ] as const
          ).map((seg) => {
            const active = activeTab === seg.key;
            return (
              <Pressable
                key={seg.key}
                onPress={() => {
                  if (!active) {
                    void Haptics.selectionAsync();
                    setActiveTab(seg.key);
                  }
                }}
                style={[
                  styles.segmentItem,
                  active && [styles.segmentItemActive, { backgroundColor: colors.card }],
                ]}
              >
                <Ionicons
                  name={seg.icon}
                  size={15}
                  color={active ? roseAccent : colors.textSecondary}
                />
                <Text
                  style={[
                    styles.segmentLabel,
                    { color: active ? colors.textPrimary : colors.textSecondary },
                  ]}
                  allowFontScaling={false}
                >
                  {seg.label}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </View>

      {activeTab === 'records' ? (
        <ScrollView
          style={styles.flex}
          contentContainerStyle={styles.scrollContent}
          showsVerticalScrollIndicator={false}
        >
          {/* Filter Chips & Batch Check Button */}
          <View style={styles.filterRow}>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.filterChipsScroll}
            >
              {(
                [
                  { key: 'all', label: `全部 ${stats.total}` },
                  { key: 'waiting', label: `待开奖 ${stats.waiting}` },
                  { key: 'won', label: `🎉 已中奖 ${stats.won}` },
                  { key: 'drawn', label: '已开奖' },
                ] as { key: RecordFilter; label: string }[]
              ).map((f) => {
                const selected = filter === f.key;
                return (
                  <Pressable
                    key={f.key}
                    onPress={() => {
                      void Haptics.selectionAsync();
                      setFilter(f.key);
                    }}
                    style={[
                      styles.filterChip,
                      {
                        backgroundColor: selected ? roseAccent : colors.card,
                        borderColor: selected ? roseAccent : colors.divider,
                      },
                    ]}
                  >
                    <Text
                      style={[
                        styles.filterChipText,
                        { color: selected ? '#FFFFFF' : colors.textSecondary },
                      ]}
                      allowFontScaling={false}
                    >
                      {f.label}
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>

            {dueWaitingRecords.length > 0 ? (
              <Pressable
                disabled={batchChecking}
                onPress={() => void handleBatchCheckDue()}
                style={({ pressed }) => [
                  styles.batchBtn,
                  {
                    backgroundColor: `${roseAccent}1A`,
                    borderColor: `${roseAccent}4D`,
                    opacity: batchChecking ? 0.65 : pressed ? 0.75 : 1,
                  },
                ]}
              >
                {batchChecking ? (
                  <ActivityIndicator size="small" color={roseAccent} />
                ) : (
                  <Ionicons name="refresh" size={14} color={roseAccent} />
                )}
                <Text style={[styles.batchBtnText, { color: roseAccent }]} allowFontScaling={false}>
                  {`查开奖 (${dueWaitingRecords.length})`}
                </Text>
              </Pressable>
            ) : null}
          </View>

          {filteredRecords.length === 0 ? (
            <EmptyState
              icon="gift-outline"
              title={filter === 'won' ? '还没有中奖记录' : '暂无抽奖记录'}
              description="浏览含有 nodeseek.com/lucky 抽奖链接的帖子时，点击原生抽奖卡片上的「加入开奖提醒」即可在此统一追踪与准点通知。"
              actionLabel="生成抽奖链接"
              onAction={() => setActiveTab('create')}
            />
          ) : (
            filteredRecords.map((rec) => {
              const isDue = nowMs >= rec.drawTimeMs;
              const isWon = rec.status === 'won';
              const isChecking = checkingKey === rec.key;
              const accent = isWon ? colors.success : roseAccent;

              return (
                <View
                  key={rec.key}
                  style={[
                    styles.recordCard,
                    {
                      backgroundColor: colors.card,
                      borderColor: isWon ? `${colors.success}66` : colors.divider,
                    },
                  ]}
                >
                  <Pressable
                    onPress={() =>
                      router.push({
                        pathname: '/topic/[id]',
                        params: {
                          id: String(rec.postId),
                          ...(rec.myReplyFloor ? { floor: String(rec.myReplyFloor) } : {}),
                        },
                      })
                    }
                    style={({ pressed }) => [styles.recordHeader, pressed && { opacity: 0.75 }]}
                  >
                    <View style={styles.recordTitleCol}>
                      <Text
                        style={[styles.recordTitle, { color: colors.textPrimary }]}
                        numberOfLines={2}
                      >
                        {rec.topicTitle || `NodeSeek 抽奖主题 #${rec.postId}`}
                      </Text>
                      <Text style={[styles.recordMeta, { color: colors.textSecondary }]}>
                        {`开奖 ${formatLuckyDateTime(rec.drawTimeMs)} · 抽 ${rec.prizeCount} 份 · #${rec.startFloor} 楼起 · ${rec.allowDuplicate ? '允许重复' : '同人去重'}`}
                      </Text>
                    </View>

                    <View
                      style={[
                        styles.recordStatusPill,
                        {
                          backgroundColor: isWon
                            ? `${colors.success}20`
                            : rec.status === 'lost'
                              ? colors.surface2
                              : `${roseAccent}18`,
                        },
                      ]}
                    >
                      <Text
                        style={[
                          styles.recordStatusText,
                          {
                            color: isWon
                              ? colors.success
                              : rec.status === 'lost'
                                ? colors.textSecondary
                                : roseAccent,
                          },
                        ]}
                        allowFontScaling={false}
                      >
                        {isWon
                          ? '🎉 已中奖'
                          : rec.status === 'lost'
                            ? '未中奖'
                            : rec.status === 'drawn'
                              ? '已开奖'
                              : formatLuckyCountdown(rec.drawTimeMs, nowMs)}
                      </Text>
                    </View>
                  </Pressable>

                  {rec.myReplyFloor || rec.notificationId ? (
                    <View style={styles.recordTagsRow}>
                      {rec.myReplyFloor ? (
                        <View style={[styles.miniTag, { backgroundColor: colors.surface2 }]}>
                          <Ionicons name="chatbubble-outline" size={11} color={colors.brand} />
                          <Text style={[styles.miniTagText, { color: colors.textPrimary }]}>
                            {`我的参与楼层 #${rec.myReplyFloor}`}
                          </Text>
                        </View>
                      ) : null}
                      {rec.notificationId && !isDue ? (
                        <View style={[styles.miniTag, { backgroundColor: colors.surface2 }]}>
                          <Ionicons name="notifications" size={11} color={roseAccent} />
                          <Text style={[styles.miniTagText, { color: colors.textSecondary }]}>
                            已开启准点推送
                          </Text>
                        </View>
                      ) : null}
                    </View>
                  ) : null}

                  {rec.winners && rec.winners.length > 0 ? (
                    <View
                      style={[
                        styles.recordWinnersBox,
                        { backgroundColor: colors.surface2, borderColor: colors.divider },
                      ]}
                    >
                      <Text style={[styles.recordWinnersLabel, { color: colors.textSecondary }]}>
                        中奖名单：
                      </Text>
                      <View style={styles.recordWinnersFlow}>
                        {rec.winners.map((w, idx) => (
                          <Pressable
                            key={`${w.floor ?? idx}:${w.username}`}
                            onPress={() =>
                              router.push({
                                pathname: '/topic/[id]',
                                params: {
                                  id: String(rec.postId),
                                  ...(w.floor ? { floor: String(w.floor) } : {}),
                                },
                              })
                            }
                            style={[
                              styles.winnerBadge,
                              { backgroundColor: colors.card, borderColor: colors.divider },
                            ]}
                          >
                            {w.floor ? (
                              <Text style={[styles.winnerFloorText, { color: accent }]}>
                                {`#${w.floor}`}
                              </Text>
                            ) : null}
                            <Text style={[styles.winnerUserText, { color: colors.textPrimary }]}>
                              {w.username.startsWith('#') ? w.username : `@${w.username}`}
                            </Text>
                          </Pressable>
                        ))}
                      </View>
                    </View>
                  ) : null}

                  <View style={styles.recordActions}>
                    <Pressable
                      onPress={() =>
                        router.push({
                          pathname: '/topic/[id]',
                          params: { id: String(rec.postId) },
                        })
                      }
                      style={({ pressed }) => [
                        styles.recBtn,
                        { backgroundColor: colors.surface2, opacity: pressed ? 0.72 : 1 },
                      ]}
                    >
                      <Ionicons name="document-text-outline" size={14} color={colors.textPrimary} />
                      <Text style={[styles.recBtnText, { color: colors.textPrimary }]}>
                        打开原帖
                      </Text>
                    </Pressable>

                    {isDue ? (
                      <Pressable
                        disabled={isChecking}
                        onPress={() => void handleCheckSingle(rec)}
                        style={({ pressed }) => [
                          styles.recBtn,
                          {
                            backgroundColor: `${accent}1A`,
                            opacity: isChecking ? 0.65 : pressed ? 0.75 : 1,
                          },
                        ]}
                      >
                        {isChecking ? (
                          <ActivityIndicator size="small" color={accent} />
                        ) : (
                          <Ionicons name="sparkles-outline" size={14} color={accent} />
                        )}
                        <Text style={[styles.recBtnText, { color: accent }]}>
                          {rec.winners && rec.winners.length > 0 ? '刷新结果' : '查询中奖'}
                        </Text>
                      </Pressable>
                    ) : null}

                    <Pressable
                      onPress={() =>
                        router.push({
                          pathname: '/in-app-browser',
                          params: { url: rec.luckyUrl },
                        })
                      }
                      style={({ pressed }) => [
                        styles.recBtn,
                        { backgroundColor: colors.surface2, opacity: pressed ? 0.72 : 1 },
                      ]}
                    >
                      <Ionicons name="open-outline" size={14} color={colors.textSecondary} />
                      <Text style={[styles.recBtnText, { color: colors.textSecondary }]}>
                        官方页
                      </Text>
                    </Pressable>

                    <Pressable
                      hitSlop={6}
                      onPress={() => handleRemoveRecord(rec)}
                      style={({ pressed }) => [
                        styles.recTrashBtn,
                        { backgroundColor: colors.surface2, opacity: pressed ? 0.65 : 1 },
                      ]}
                      accessibilityLabel="移除记录"
                    >
                      <Ionicons name="trash-outline" size={15} color={colors.textSecondary} />
                    </Pressable>
                  </View>
                </View>
              );
            })
          )}
        </ScrollView>
      ) : (
        <KeyboardAvoidingView
          style={styles.flex}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        >
          <ScrollView
            style={styles.flex}
            contentContainerStyle={styles.scrollContent}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
          >
            <View
              style={[
                styles.formCard,
                { backgroundColor: colors.card, borderColor: colors.divider },
              ]}
            >
              <Text style={[styles.formSectionTitle, { color: colors.textPrimary }]}>
                1. 绑定抽奖主题帖
              </Text>
              <View style={styles.inputRow}>
                <TextInput
                  value={postIdText}
                  onChangeText={(t) => setPostIdText(extractPostIdInput(t))}
                  placeholder="输入帖子 ID（如 1145353）或粘贴帖子链接"
                  placeholderTextColor={colors.textTertiary}
                  keyboardType="number-pad"
                  style={[
                    styles.textInput,
                    {
                      color: colors.textPrimary,
                      backgroundColor: colors.surface2,
                      borderColor: colors.divider,
                    },
                  ]}
                />
                <Pressable
                  onPress={() => void handlePastePostUrl()}
                  style={({ pressed }) => [
                    styles.pasteBtn,
                    { backgroundColor: `${colors.brand}18`, opacity: pressed ? 0.72 : 1 },
                  ]}
                >
                  <Ionicons name="clipboard-outline" size={15} color={colors.brand} />
                  <Text style={[styles.pasteBtnText, { color: colors.brand }]}>粘贴识别</Text>
                </Pressable>
              </View>
              <Text style={[styles.formHint, { color: colors.textTertiary }]}>
                提示：先在论坛发出抽奖帖，也可直接在帖子右上角「⋯ → 生成抽奖链接」自动带入帖子 ID。
              </Text>
            </View>

            <View
              style={[
                styles.formCard,
                { backgroundColor: colors.card, borderColor: colors.divider },
              ]}
            >
              <Text style={[styles.formSectionTitle, { color: colors.textPrimary }]}>
                2. 奖品名额与楼层规则
              </Text>

              {/* Prize Count Stepper */}
              <View style={styles.settingLine}>
                <View style={{ flex: 1 }}>
                  <Text style={[styles.settingLabel, { color: colors.textPrimary }]}>
                    抽取中奖人数
                  </Text>
                  <Text style={[styles.settingSub, { color: colors.textSecondary }]}>
                    将随机抽出对应数量的获奖楼层
                  </Text>
                </View>
                <View style={styles.stepperRow}>
                  <Pressable
                    onPress={() => {
                      void Haptics.selectionAsync();
                      setPrizeCount((c) => Math.max(1, c - 1));
                    }}
                    style={[styles.stepBtn, { backgroundColor: colors.surface2 }]}
                  >
                    <Ionicons name="remove" size={17} color={colors.textPrimary} />
                  </Pressable>
                  <TextInput
                    value={String(prizeCount)}
                    onChangeText={(t) => {
                      const n = Number(t.replace(/[^\d]/g, ''));
                      setPrizeCount(n > 0 ? Math.min(500, n) : 1);
                    }}
                    keyboardType="number-pad"
                    style={[
                      styles.stepValueInput,
                      { color: colors.textPrimary, backgroundColor: colors.surface2 },
                    ]}
                  />
                  <Pressable
                    onPress={() => {
                      void Haptics.selectionAsync();
                      setPrizeCount((c) => Math.min(500, c + 1));
                    }}
                    style={[styles.stepBtn, { backgroundColor: colors.surface2 }]}
                  >
                    <Ionicons name="add" size={17} color={colors.textPrimary} />
                  </Pressable>
                </View>
              </View>

              <View style={[styles.hairline, { backgroundColor: colors.divider }]} />

              {/* Start Floor */}
              <View style={styles.settingLine}>
                <View style={{ flex: 1 }}>
                  <Text style={[styles.settingLabel, { color: colors.textPrimary }]}>
                    起始参与楼层
                  </Text>
                  <Text style={[styles.settingSub, { color: colors.textSecondary }]}>
                    默认从 #1 楼开始（若 1 楼自占说明可设 #2 楼）
                  </Text>
                </View>
                <View style={styles.stepperRow}>
                  {[1, 2].map((fl) => (
                    <Pressable
                      key={fl}
                      onPress={() => {
                        void Haptics.selectionAsync();
                        setStartFloor(fl);
                      }}
                      style={[
                        styles.floorQuickChip,
                        {
                          backgroundColor: startFloor === fl ? roseAccent : colors.surface2,
                        },
                      ]}
                    >
                      <Text
                        style={{
                          fontSize: 12.5,
                          fontWeight: '700',
                          color: startFloor === fl ? '#FFFFFF' : colors.textPrimary,
                        }}
                      >
                        {`#${fl} 楼`}
                      </Text>
                    </Pressable>
                  ))}
                  <TextInput
                    value={String(startFloor)}
                    onChangeText={(t) => {
                      const n = Number(t.replace(/[^\d]/g, ''));
                      setStartFloor(n > 0 ? Math.min(99999, n) : 1);
                    }}
                    keyboardType="number-pad"
                    style={[
                      styles.stepValueInput,
                      { color: colors.textPrimary, backgroundColor: colors.surface2 },
                    ]}
                  />
                </View>
              </View>

              <View style={[styles.hairline, { backgroundColor: colors.divider }]} />

              {/* Deduplication Toggle */}
              <View style={styles.settingLine}>
                <View style={{ flex: 1, paddingRight: 12 }}>
                  <Text style={[styles.settingLabel, { color: colors.textPrimary }]}>
                    同一用户去重（防刷楼）
                  </Text>
                  <Text style={[styles.settingSub, { color: colors.textSecondary }]}>
                    {dedupSameUser
                      ? '开启：每人最多中奖一次（duplicate=false）'
                      : '关闭：允许同一用户多次中奖（duplicate=true）'}
                  </Text>
                </View>
                <Switch
                  value={dedupSameUser}
                  onValueChange={(v) => {
                    void Haptics.selectionAsync();
                    setDedupSameUser(v);
                  }}
                  trackColor={{ true: roseAccent }}
                />
              </View>
            </View>

            <View
              style={[
                styles.formCard,
                { backgroundColor: colors.card, borderColor: colors.divider },
              ]}
            >
              <View style={styles.timeHeaderRow}>
                <Text style={[styles.formSectionTitle, { color: colors.textPrimary }]}>
                  3. 设定开奖时间
                </Text>
                <Text style={[styles.timePreviewBadge, { color: roseAccent }]}>
                  {`${formatLuckyDateTime(drawTimeMs)}（${formatLuckyCountdown(drawTimeMs, nowMs)}）`}
                </Text>
              </View>

              <View style={styles.presetsGrid}>
                {TIME_PRESETS.map((preset) => {
                  const selected = selectedPresetKey === preset.key;
                  return (
                    <Pressable
                      key={preset.key}
                      onPress={() => {
                        void Haptics.selectionAsync();
                        setSelectedPresetKey(preset.key);
                        setDrawTimeMs(preset.computeMs(Date.now()));
                      }}
                      style={[
                        styles.presetChip,
                        {
                          backgroundColor: selected ? roseAccent : colors.surface2,
                        },
                      ]}
                    >
                      <Text
                        style={[
                          styles.presetChipText,
                          { color: selected ? '#FFFFFF' : colors.textPrimary },
                        ]}
                        allowFontScaling={false}
                      >
                        {preset.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>

              <View style={styles.nudgeRow}>
                {[
                  { label: '-15分钟', delta: -15 * 60_000 },
                  { label: '+15分钟', delta: 15 * 60_000 },
                  { label: '+1小时', delta: 60 * 60_000 },
                  { label: '+1天', delta: 24 * 3600_000 },
                ].map((adj) => (
                  <Pressable
                    key={adj.label}
                    onPress={() => {
                      void Haptics.selectionAsync();
                      setSelectedPresetKey('custom');
                      setDrawTimeMs((prev) => Math.max(Date.now() + 5 * 60_000, prev + adj.delta));
                    }}
                    style={({ pressed }) => [
                      styles.nudgeBtn,
                      {
                        backgroundColor: colors.surface2,
                        borderColor: colors.divider,
                        opacity: pressed ? 0.7 : 1,
                      },
                    ]}
                  >
                    <Text style={[styles.nudgeBtnText, { color: colors.textSecondary }]}>
                      {adj.label}
                    </Text>
                  </Pressable>
                ))}
              </View>
            </View>

            {/* Preview & Copy Actions */}
            <View
              style={[
                styles.formCard,
                { backgroundColor: colors.card, borderColor: colors.divider },
              ]}
            >
              <Text style={[styles.formSectionTitle, { color: colors.textPrimary }]}>
                生成的官方公证链接
              </Text>
              <View
                style={[
                  styles.urlPreviewBox,
                  { backgroundColor: colors.surface2, borderColor: colors.divider },
                ]}
              >
                <Text
                  selectable
                  style={[
                    styles.urlPreviewText,
                    { color: generatedUrl ? colors.textPrimary : colors.textTertiary },
                  ]}
                >
                  {generatedUrl ||
                    '填写上方主题帖 ID 后自动生成 https://www.nodeseek.com/lucky?...'}
                </Text>
              </View>

              <View style={styles.genBtnsCol}>
                <Pressable
                  onPress={() => void handleCopyGenerated(true)}
                  style={({ pressed }) => [
                    styles.genPrimaryBtn,
                    {
                      backgroundColor: roseAccent,
                      opacity: !generatedUrl ? 0.45 : pressed ? 0.82 : 1,
                    },
                  ]}
                >
                  <Ionicons name="copy-outline" size={16} color="#FFFFFF" />
                  <Text style={styles.genPrimaryBtnText}>
                    复制 Markdown 抽奖链接（推荐贴入正文）
                  </Text>
                </Pressable>

                <View style={styles.genSubBtnsRow}>
                  <Pressable
                    onPress={() => void handleCopyGenerated(false)}
                    style={({ pressed }) => [
                      styles.genSecondaryBtn,
                      {
                        backgroundColor: colors.surface2,
                        borderColor: colors.divider,
                        opacity: !generatedUrl ? 0.45 : pressed ? 0.72 : 1,
                      },
                    ]}
                  >
                    <Ionicons name="link-outline" size={15} color={colors.textPrimary} />
                    <Text style={[styles.genSecondaryText, { color: colors.textPrimary }]}>
                      仅复制纯链接
                    </Text>
                  </Pressable>

                  <Pressable
                    onPress={() => void handleTrackGenerated()}
                    style={({ pressed }) => [
                      styles.genSecondaryBtn,
                      {
                        backgroundColor: colors.surface2,
                        borderColor: colors.divider,
                        opacity: !generatedUrl ? 0.45 : pressed ? 0.72 : 1,
                      },
                    ]}
                  >
                    <Ionicons name="notifications-outline" size={15} color={roseAccent} />
                    <Text style={[styles.genSecondaryText, { color: roseAccent }]}>
                      加入我的开奖提醒
                    </Text>
                  </Pressable>
                </View>
              </View>
            </View>
          </ScrollView>
        </KeyboardAvoidingView>
      )}
    </SafeScreen>
  );
}

const styles = StyleSheet.create({
  flex: {
    flex: 1,
  },
  topSegmentWrap: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.sm,
    paddingBottom: spacing.xs,
  },
  segmentTrack: {
    flexDirection: 'row',
    padding: 3,
    borderRadius: 12,
    borderCurve: 'continuous',
    borderWidth: StyleSheet.hairlineWidth,
  },
  segmentItem: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    paddingVertical: 8,
    borderRadius: 9,
    borderCurve: 'continuous',
  },
  segmentItemActive: {
    shadowColor: '#000',
    shadowOpacity: 0.06,
    shadowRadius: 4,
    shadowOffset: { width: 0, height: 1 },
  },
  segmentLabel: {
    fontSize: 13.5,
    fontWeight: '700',
  },
  scrollContent: {
    padding: spacing.lg,
    paddingBottom: 48,
    gap: 12,
  },
  filterRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  filterChipsScroll: {
    gap: 6,
    paddingRight: 4,
  },
  filterChip: {
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
  },
  filterChipText: {
    fontSize: 12.5,
    fontWeight: '700',
  },
  batchBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
  },
  batchBtnText: {
    fontSize: 12,
    fontWeight: '700',
  },
  recordCard: {
    padding: 14,
    borderRadius: 16,
    borderCurve: 'continuous',
    borderWidth: StyleSheet.hairlineWidth,
    gap: 10,
  },
  recordHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 10,
  },
  recordTitleCol: {
    flex: 1,
    gap: 4,
  },
  recordTitle: {
    fontSize: 15,
    fontWeight: '700',
    lineHeight: 20,
  },
  recordMeta: {
    fontSize: 12,
    lineHeight: 16,
  },
  recordStatusPill: {
    paddingHorizontal: 8.5,
    paddingVertical: 3.5,
    borderRadius: radius.pill,
  },
  recordStatusText: {
    fontSize: 11.5,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  recordTagsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  miniTag: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 3.5,
    borderRadius: radius.pill,
  },
  miniTagText: {
    fontSize: 11.5,
    fontWeight: '600',
  },
  recordWinnersBox: {
    padding: 10,
    borderRadius: 11,
    borderWidth: StyleSheet.hairlineWidth,
    gap: 6,
  },
  recordWinnersLabel: {
    fontSize: 11.5,
    fontWeight: '700',
  },
  recordWinnersFlow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  winnerBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 3.5,
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
  },
  winnerFloorText: {
    fontSize: 11.5,
    fontWeight: '800',
  },
  winnerUserText: {
    fontSize: 12,
    fontWeight: '600',
  },
  recordActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  recBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 11,
    paddingVertical: 7,
    borderRadius: radius.pill,
  },
  recBtnText: {
    fontSize: 12.5,
    fontWeight: '600',
  },
  recTrashBtn: {
    marginLeft: 'auto',
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  formCard: {
    padding: 15,
    borderRadius: 16,
    borderCurve: 'continuous',
    borderWidth: StyleSheet.hairlineWidth,
    gap: 11,
  },
  formSectionTitle: {
    fontSize: 15,
    fontWeight: '800',
  },
  inputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  textInput: {
    flex: 1,
    height: 40,
    borderRadius: 10,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 12,
    fontSize: 14,
  },
  pasteBtn: {
    height: 40,
    paddingHorizontal: 11,
    borderRadius: 10,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  pasteBtnText: {
    fontSize: 12.5,
    fontWeight: '700',
  },
  formHint: {
    fontSize: 12,
    lineHeight: 17,
  },
  settingLine: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  settingLabel: {
    fontSize: 14,
    fontWeight: '700',
  },
  settingSub: {
    fontSize: 12,
    marginTop: 2,
  },
  stepperRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  stepBtn: {
    width: 32,
    height: 32,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepValueInput: {
    minWidth: 46,
    height: 32,
    borderRadius: 8,
    textAlign: 'center',
    fontSize: 14,
    fontWeight: '700',
    paddingHorizontal: 6,
  },
  floorQuickChip: {
    height: 32,
    paddingHorizontal: 9,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  hairline: {
    height: StyleSheet.hairlineWidth,
  },
  timeHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 6,
  },
  timePreviewBadge: {
    fontSize: 12.5,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  presetsGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 7,
  },
  presetChip: {
    paddingHorizontal: 11,
    paddingVertical: 7,
    borderRadius: 9,
    borderCurve: 'continuous',
  },
  presetChipText: {
    fontSize: 12.5,
    fontWeight: '600',
  },
  nudgeRow: {
    flexDirection: 'row',
    gap: 6,
  },
  nudgeBtn: {
    flex: 1,
    paddingVertical: 6.5,
    borderRadius: 8,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
  },
  nudgeBtnText: {
    fontSize: 12,
    fontWeight: '600',
  },
  urlPreviewBox: {
    padding: 11,
    borderRadius: 10,
    borderWidth: StyleSheet.hairlineWidth,
  },
  urlPreviewText: {
    fontSize: 12,
    lineHeight: 17,
  },
  genBtnsCol: {
    gap: 8,
  },
  genPrimaryBtn: {
    height: 42,
    borderRadius: radius.pill,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  genPrimaryBtnText: {
    color: '#FFFFFF',
    fontSize: 13.5,
    fontWeight: '700',
  },
  genSubBtnsRow: {
    flexDirection: 'row',
    gap: 8,
  },
  genSecondaryBtn: {
    flex: 1,
    height: 38,
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
  },
  genSecondaryText: {
    fontSize: 12.5,
    fontWeight: '700',
  },
});
