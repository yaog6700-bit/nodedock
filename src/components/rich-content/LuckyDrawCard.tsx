import Ionicons from '@react-native-vector-icons/ionicons';
import { useQueryClient } from '@tanstack/react-query';
import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';

import { queryKeys, type TopicDetail } from '@/api';
import { useAuth } from '@/store/AuthProvider';
import {
  checkAndSaveLuckyDrawResult,
  trackLuckyDraw,
  untrackLuckyDraw,
  useLuckyDrawRecord,
  type LuckyRecordStatus,
} from '@/store/luckyDrawsStore';
import { useAppTheme } from '@/theme/ThemeProvider';
import { radius } from '@/theme/tokens';
import {
  formatLuckyCountdown,
  formatLuckyDateTime,
  type LuckyDrawLink,
  type LuckyDrawWinner,
} from '@/utils/luckyDrawMarker';
import { toastError, toastInfo, toastSuccess } from '@/utils/toast';

export interface LuckyDrawCardProps {
  draw: LuckyDrawLink;
  topicId?: number;
  compactTop?: boolean;
}

const LUCKY_CARD_LIGHT_GRADIENT =
  'linear-gradient(132deg, rgba(244, 63, 94, 0.09) 0%, rgba(245, 158, 11, 0.10) 52%, rgba(168, 85, 247, 0.10) 100%)';
const LUCKY_CARD_DARK_GRADIENT =
  'linear-gradient(132deg, rgba(244, 63, 94, 0.18) 0%, rgba(245, 158, 11, 0.14) 52%, rgba(168, 85, 247, 0.18) 100%)';

export function LuckyDrawCard({ draw, topicId, compactTop = false }: LuckyDrawCardProps) {
  const { colors } = useAppTheme();
  const { webSession } = useAuth();
  const queryClient = useQueryClient();
  const tracked = useLuckyDrawRecord(draw.key);

  const [nowMs, setNowMs] = useState(() => Date.now());
  const [checking, setChecking] = useState(false);
  const [localWinners, setLocalWinners] = useState<LuckyDrawWinner[] | undefined>(tracked?.winners);
  const [localStatus, setLocalStatus] = useState<LuckyRecordStatus | 'pending' | undefined>(
    tracked?.status !== 'waiting' ? tracked?.status : undefined,
  );
  const [localSummary, setLocalSummary] = useState<string | undefined>(tracked?.summaryText);

  const isDue = nowMs >= draw.drawTimeMs;

  useEffect(() => {
    if (tracked?.winners) {
      setLocalWinners(tracked.winners);
    }
    if (tracked && tracked.status !== 'waiting') {
      setLocalStatus(tracked.status);
    }
    if (tracked?.summaryText) {
      setLocalSummary(tracked.summaryText);
    }
  }, [tracked]);

  useEffect(() => {
    if (isDue) return;
    const diff = draw.drawTimeMs - Date.now();
    // 距离开奖小于 24 小时每秒刷新倒计时，超过 24 小时每 30 秒刷新一次省电
    const intervalMs = diff <= 86_400_000 ? 1000 : 30_000;
    const timer = setInterval(() => {
      setNowMs(Date.now());
    }, intervalMs);
    return () => clearInterval(timer);
  }, [draw.drawTimeMs, isDue]);

  const handleToggleReminder = async () => {
    void Haptics.selectionAsync();
    if (tracked) {
      await untrackLuckyDraw(draw.key);
      toastInfo('已移除抽奖记录与提醒');
      return;
    }

    const cachedDetail = queryClient.getQueryData<TopicDetail>(queryKeys.topic(draw.postId));
    const { scheduledNotification } = await trackLuckyDraw(draw, {
      topicTitle: cachedDetail?.title,
      authorUsername: cachedDetail?.member?.username,
      scheduleNotification: !isDue,
    });
    if (!isDue && scheduledNotification) {
      toastSuccess('已加入开奖提醒', {
        message: `将在 ${formatLuckyDateTime(draw.drawTimeMs)} 发送本地通知提醒你开奖`,
        iosIcon: 'bell.badge.fill',
      });
    } else {
      toastSuccess('已保存到抽奖助手', {
        message: isDue ? '可在侧边栏「抽奖助手」随时查看记录' : '请开启系统通知权限以接收准点弹窗',
        iosIcon: 'gift.fill',
      });
    }
  };

  const handleCheckResult = async () => {
    if (checking) return;
    void Haptics.selectionAsync();
    setChecking(true);
    try {
      const cachedDetail = queryClient.getQueryData<TopicDetail>(queryKeys.topic(draw.postId));
      const res = await checkAndSaveLuckyDrawResult(draw, {
        activeUsername: webSession?.username,
        topicTitle: cachedDetail?.title,
        authorUsername: cachedDetail?.member?.username,
        persistIfUntracked: Boolean(tracked),
      });
      setLocalWinners(res.winners);
      setLocalStatus(res.status);
      setLocalSummary(res.summaryText);

      if (res.status === 'pending') {
        toastInfo('尚未到达开奖时间', `开奖时间：${formatLuckyDateTime(draw.drawTimeMs)}`);
      } else if (res.isWinner) {
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        toastSuccess('🎉 恭喜你中奖了！', {
          message: '快去联系楼主兑奖吧',
          iosIcon: 'sparkles',
        });
      } else if (res.winners.length > 0) {
        toastSuccess(`已获取 ${res.winners.length} 位中奖名单`);
      } else {
        toastInfo('暂未解析到中奖楼层', '可点击右侧「官方开奖页」直接核验');
      }
    } catch (err) {
      toastError('查询开奖结果失败', err instanceof Error ? err.message : '可打开官方开奖页查看');
    } finally {
      setChecking(false);
    }
  };

  const handleOpenOfficialPage = () => {
    void Haptics.selectionAsync();
    router.push({
      pathname: '/in-app-browser',
      params: { url: draw.luckyUrl },
    });
  };

  const winners = localWinners ?? tracked?.winners;
  const effectiveStatus = localStatus ?? tracked?.status;
  const isWinner = effectiveStatus === 'won';
  const accentColor = isWinner ? colors.success : colors.isDark ? '#FB7185' : '#E11D48';

  return (
    <View
      style={[
        styles.card,
        !compactTop && styles.cardTopSpacing,
        {
          backgroundColor: colors.isDark ? 'rgba(244, 63, 94, 0.10)' : 'rgba(244, 63, 94, 0.05)',
          borderColor: isWinner
            ? `${colors.success}66`
            : colors.isDark
              ? 'rgba(251, 113, 133, 0.28)'
              : 'rgba(225, 29, 72, 0.22)',
          experimental_backgroundImage: colors.isDark
            ? LUCKY_CARD_DARK_GRADIENT
            : LUCKY_CARD_LIGHT_GRADIENT,
        },
      ]}
    >
      {/* Header Row */}
      <View style={styles.headerRow}>
        <View style={[styles.iconBadge, { backgroundColor: `${accentColor}1F` }]}>
          <Ionicons name={isWinner ? 'trophy' : 'gift'} size={18} color={accentColor} />
        </View>
        <View style={styles.titleBlock}>
          <View style={styles.titleLine}>
            <Text
              style={[styles.cardTitle, { color: colors.textPrimary }]}
              allowFontScaling={false}
            >
              NodeSeek 官方抽奖
            </Text>
            <View
              style={[
                styles.statusBadge,
                {
                  backgroundColor: isWinner
                    ? `${colors.success}22`
                    : isDue
                      ? `${accentColor}1E`
                      : colors.isDark
                        ? 'rgba(255,255,255,0.10)'
                        : 'rgba(0,0,0,0.06)',
                },
              ]}
            >
              <Text
                style={[
                  styles.statusBadgeText,
                  {
                    color: isWinner ? colors.success : isDue ? accentColor : colors.textSecondary,
                  },
                ]}
                allowFontScaling={false}
              >
                {isWinner
                  ? '🎉 已中奖'
                  : winners && winners.length > 0
                    ? '已开奖'
                    : formatLuckyCountdown(draw.drawTimeMs, nowMs)}
              </Text>
            </View>
          </View>
          <Text style={[styles.subText, { color: colors.textSecondary }]} allowFontScaling={false}>
            {`开奖时间 ${formatLuckyDateTime(draw.drawTimeMs)} · 主题 #${draw.postId}`}
          </Text>
        </View>
      </View>

      {/* Rule Chips */}
      <View style={styles.rulesRow}>
        {[
          { icon: 'ribbon-outline' as const, label: `抽取 ${draw.prizeCount} 份` },
          { icon: 'layers-outline' as const, label: `#${draw.startFloor} 楼起` },
          {
            icon: draw.allowDuplicate
              ? ('repeat-outline' as const)
              : ('shield-checkmark-outline' as const),
            label: draw.allowDuplicate ? '允许重复中奖' : '同人去重',
          },
          ...(tracked?.myReplyFloor
            ? [{ icon: 'person-outline' as const, label: `我的楼层 #${tracked.myReplyFloor}` }]
            : []),
        ].map((chip) => (
          <View
            key={chip.label}
            style={[
              styles.ruleChip,
              {
                backgroundColor: colors.isDark
                  ? 'rgba(255, 255, 255, 0.08)'
                  : 'rgba(255, 255, 255, 0.72)',
              },
            ]}
          >
            <Ionicons name={chip.icon} size={12} color={accentColor} />
            <Text
              style={[styles.ruleChipText, { color: colors.textPrimary }]}
              allowFontScaling={false}
            >
              {chip.label}
            </Text>
          </View>
        ))}
      </View>

      {/* Winners Box */}
      {winners && winners.length > 0 ? (
        <View
          style={[
            styles.winnersBox,
            {
              backgroundColor: colors.isDark ? 'rgba(0, 0, 0, 0.24)' : 'rgba(255, 255, 255, 0.78)',
              borderColor: isWinner ? `${colors.success}55` : colors.divider,
            },
          ]}
        >
          <Text
            style={[
              styles.winnersHeading,
              { color: isWinner ? colors.success : colors.textSecondary },
            ]}
            allowFontScaling={false}
          >
            {isWinner ? '🎉 恭喜你中奖！中奖名单：' : `中奖名单（共 ${winners.length} 位）：`}
          </Text>
          <View style={styles.winnersWrap}>
            {winners.map((w, idx) => {
              const isMe =
                Boolean(webSession?.username) &&
                w.username.trim().toLowerCase() === webSession!.username.trim().toLowerCase();
              return (
                <Pressable
                  key={`${w.floor ?? idx}:${w.username}`}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    if (w.floor && (topicId === draw.postId || !topicId)) {
                      router.push({
                        pathname: '/topic/[id]',
                        params: { id: String(draw.postId), floor: String(w.floor) },
                      });
                    } else if (w.uid || (w.username && !w.username.startsWith('#'))) {
                      router.push({
                        pathname: '/member/[username]',
                        params: { username: w.username },
                      });
                    }
                  }}
                  style={({ pressed }) => [
                    styles.winnerPill,
                    {
                      backgroundColor: isMe
                        ? `${colors.success}22`
                        : colors.isDark
                          ? 'rgba(255,255,255,0.09)'
                          : colors.surface2,
                      borderColor: isMe ? `${colors.success}66` : colors.divider,
                      opacity: pressed ? 0.72 : 1,
                    },
                  ]}
                >
                  {w.floor ? (
                    <Text
                      style={[styles.winnerFloor, { color: isMe ? colors.success : accentColor }]}
                      allowFontScaling={false}
                    >
                      {`#${w.floor}`}
                    </Text>
                  ) : null}
                  <Text
                    style={[
                      styles.winnerName,
                      { color: isMe ? colors.success : colors.textPrimary },
                    ]}
                    numberOfLines={1}
                    allowFontScaling={false}
                  >
                    {w.username.startsWith('#') ? w.username : `@${w.username}`}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>
      ) : localSummary ? (
        <Text style={[styles.summaryHint, { color: colors.textSecondary }]}>{localSummary}</Text>
      ) : null}

      {/* Action Buttons */}
      <View style={styles.actionsRow}>
        {isDue ? (
          <Pressable
            disabled={checking}
            onPress={() => void handleCheckResult()}
            style={({ pressed }) => [
              styles.primaryBtn,
              {
                backgroundColor: accentColor,
                opacity: checking ? 0.7 : pressed ? 0.82 : 1,
              },
            ]}
          >
            {checking ? (
              <ActivityIndicator
                size="small"
                color="#FFFFFF"
                style={{ transform: [{ scale: 0.78 }] }}
              />
            ) : (
              <Ionicons name="sparkles" size={14} color="#FFFFFF" />
            )}
            <Text style={styles.primaryBtnText} allowFontScaling={false}>
              {checking
                ? '正在查询开奖...'
                : winners && winners.length > 0
                  ? '刷新开奖结果'
                  : '查看开奖结果'}
            </Text>
          </Pressable>
        ) : (
          <Pressable
            onPress={() => void handleToggleReminder()}
            style={({ pressed }) => [
              styles.primaryBtn,
              tracked
                ? {
                    backgroundColor: colors.isDark
                      ? 'rgba(255,255,255,0.12)'
                      : 'rgba(255,255,255,0.88)',
                    borderWidth: StyleSheet.hairlineWidth,
                    borderColor: `${accentColor}55`,
                  }
                : {
                    backgroundColor: accentColor,
                  },
              pressed && { opacity: 0.8 },
            ]}
          >
            <Ionicons
              name={tracked ? 'notifications' : 'notifications-outline'}
              size={14}
              color={tracked ? accentColor : '#FFFFFF'}
            />
            <Text
              style={[styles.primaryBtnText, { color: tracked ? accentColor : '#FFFFFF' }]}
              allowFontScaling={false}
            >
              {tracked ? '已设开奖提醒' : '加入开奖提醒'}
            </Text>
          </Pressable>
        )}

        {isDue ? (
          <Pressable
            onPress={() => void handleToggleReminder()}
            style={({ pressed }) => [
              styles.iconActionBtn,
              {
                backgroundColor: colors.isDark
                  ? 'rgba(255,255,255,0.09)'
                  : 'rgba(255,255,255,0.82)',
                borderColor: colors.divider,
                opacity: pressed ? 0.7 : 1,
              },
            ]}
            accessibilityLabel={tracked ? '移出抽奖助手' : '收藏到抽奖助手'}
          >
            <Ionicons
              name={tracked ? 'bookmark' : 'bookmark-outline'}
              size={15}
              color={tracked ? accentColor : colors.textSecondary}
            />
          </Pressable>
        ) : null}

        <Pressable
          onPress={handleOpenOfficialPage}
          style={({ pressed }) => [
            styles.secondaryBtn,
            {
              backgroundColor: colors.isDark ? 'rgba(255,255,255,0.09)' : 'rgba(255,255,255,0.82)',
              borderColor: colors.divider,
              opacity: pressed ? 0.72 : 1,
            },
          ]}
        >
          <Ionicons name="open-outline" size={13.5} color={colors.textPrimary} />
          <Text
            style={[styles.secondaryBtnText, { color: colors.textPrimary }]}
            allowFontScaling={false}
          >
            官方开奖页
          </Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    padding: 14,
    borderRadius: 16,
    borderCurve: 'continuous',
    borderWidth: StyleSheet.hairlineWidth,
    gap: 11,
  },
  cardTopSpacing: {
    marginTop: 10,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  iconBadge: {
    width: 38,
    height: 38,
    borderRadius: 12,
    borderCurve: 'continuous',
    alignItems: 'center',
    justifyContent: 'center',
  },
  titleBlock: {
    flex: 1,
    gap: 2.5,
  },
  titleLine: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  cardTitle: {
    fontSize: 15,
    fontWeight: '800',
    letterSpacing: -0.2,
  },
  statusBadge: {
    paddingHorizontal: 8,
    paddingVertical: 2.5,
    borderRadius: radius.pill,
  },
  statusBadgeText: {
    fontSize: 11.5,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  subText: {
    fontSize: 12,
    fontWeight: '500',
  },
  rulesRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  ruleChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8.5,
    paddingVertical: 4,
    borderRadius: radius.pill,
  },
  ruleChipText: {
    fontSize: 11.5,
    fontWeight: '600',
  },
  winnersBox: {
    padding: 10,
    borderRadius: 12,
    borderCurve: 'continuous',
    borderWidth: StyleSheet.hairlineWidth,
    gap: 7,
  },
  winnersHeading: {
    fontSize: 12,
    fontWeight: '700',
  },
  winnersWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  winnerPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8.5,
    paddingVertical: 4,
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
  },
  winnerFloor: {
    fontSize: 11.5,
    fontWeight: '800',
  },
  winnerName: {
    fontSize: 12,
    fontWeight: '600',
    maxWidth: 140,
  },
  summaryHint: {
    fontSize: 12,
    fontWeight: '500',
  },
  actionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  primaryBtn: {
    flex: 1,
    height: 36,
    borderRadius: radius.pill,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    paddingHorizontal: 12,
  },
  primaryBtnText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '700',
  },
  iconActionBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
  },
  secondaryBtn: {
    height: 36,
    paddingHorizontal: 12,
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
  },
  secondaryBtnText: {
    fontSize: 12.5,
    fontWeight: '600',
  },
});
