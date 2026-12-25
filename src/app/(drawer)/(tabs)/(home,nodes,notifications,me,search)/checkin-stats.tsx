import Ionicons from '@react-native-vector-icons/ionicons';
import * as Haptics from 'expo-haptics';
import { router, Stack } from 'expo-router';
import React, { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { NodeSeekApiError } from '@/api/client';
import { useCreditPages } from '@/api/accountHooks';
import { CheckinChart } from '@/components/account/CheckinChart';
import { EmptyState } from '@/components/EmptyState';
import { SafeScreen } from '@/components/SafeScreen';
import { SegmentedChoice } from '@/components/SegmentedChoice';
import { getIosNativeFormScreenOptions } from '@/components/settings/SettingsRows';
import { useAuth } from '@/store/AuthProvider';
import { useAppTheme } from '@/theme/ThemeProvider';
import { radius, spacing } from '@/theme/tokens';
import {
  aggregateCheckinByDay,
  aggregateCheckinByMonth,
  creditRowsCover,
  shanghaiDateParts,
  shanghaiMonthStart,
} from '@/utils/creditStats';

type Mode = 'month' | 'year';

/** 自动向后翻页的上限：100 页 × 20 条 = 2000 条流水，足够覆盖一年以上 */
const AUTO_LOAD_PAGE_LIMIT = 60;
/** 自动翻页的间隔，避免触发频率限制 */
const AUTO_LOAD_DELAY_MS = 800;

export default function CheckinStatsScreen() {
  const { colors } = useAppTheme();
  const { hasWebSession } = useAuth();
  const [today] = useState(() => shanghaiDateParts(Date.now()));
  const [mode, setMode] = useState<Mode>('month');
  const [period, setPeriod] = useState({ year: today.year, month: today.month });

  const { data, error, isLoading, hasNextPage, isFetchingNextPage, fetchNextPage, refetch } =
    useCreditPages();
  const rows = useMemo(() => data?.pages.flatMap((p) => p.rows) ?? [], [data]);
  const pageCount = data?.pages.length ?? 0;

  const since =
    mode === 'month'
      ? shanghaiMonthStart(period.year, period.month)
      : shanghaiMonthStart(period.year, 1);
  const covered = creditRowsCover(rows, since, Boolean(hasNextPage));

  // 当前统计范围还没加载到：慢慢往后翻页
  useEffect(() => {
    if (!data || covered || error || isFetchingNextPage || pageCount >= AUTO_LOAD_PAGE_LIMIT) {
      return;
    }
    const timer = setTimeout(() => {
      void fetchNextPage({ cancelRefetch: false });
    }, AUTO_LOAD_DELAY_MS);
    return () => clearTimeout(timer);
  }, [covered, data, error, fetchNextPage, isFetchingNextPage, pageCount]);

  const stats = useMemo(
    () =>
      mode === 'month'
        ? aggregateCheckinByDay(rows, period.year, period.month)
        : aggregateCheckinByMonth(rows, period.year),
    [mode, period.month, period.year, rows],
  );

  const isCurrent =
    mode === 'month'
      ? period.year === today.year && period.month === today.month
      : period.year === today.year;

  const shift = (delta: number) => {
    void Haptics.selectionAsync();
    setPeriod((prev) => {
      if (mode === 'year') return { year: prev.year + delta, month: prev.month };
      const index = prev.year * 12 + (prev.month - 1) + delta;
      return { year: Math.floor(index / 12), month: (index % 12) + 1 };
    });
  };

  const periodLabel =
    mode === 'month' ? `${period.year} 年 ${period.month} 月` : `${period.year} 年`;

  if (!hasWebSession) {
    return (
      <SafeScreen>
        <Stack.Screen options={getIosNativeFormScreenOptions('签到统计', colors.isDark)} />
        <EmptyState
          icon="person-circle-outline"
          title="尚未登录 NodeSeek"
          description="登录后可以查看签到获得的鸡腿统计。"
          actionLabel="登录 NodeSeek"
          onAction={() => router.push('/web-signin')}
        />
      </SafeScreen>
    );
  }

  const rateLimited = error instanceof NodeSeekApiError && error.code === 'RATE_LIMITED';

  return (
    <SafeScreen>
      <Stack.Screen options={getIosNativeFormScreenOptions('签到统计', colors.isDark)} />
      <ScrollView
        style={{ backgroundColor: colors.canvas }}
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={styles.content}
      >
        <SegmentedChoice
          options={[
            { key: 'month', label: '月' },
            { key: 'year', label: '年' },
          ]}
          selectedKey={mode}
          onSelect={(key) => setMode(key as Mode)}
        />

        <View style={[styles.card, { backgroundColor: colors.card }]}>
          <View style={styles.periodRow}>
            <Pressable onPress={() => shift(-1)} hitSlop={10} accessibilityLabel="上一个">
              <Ionicons name="chevron-back" size={20} color={colors.brand} />
            </Pressable>
            <Text style={[styles.periodLabel, { color: colors.textPrimary }]}>{periodLabel}</Text>
            <Pressable
              onPress={() => shift(1)}
              disabled={isCurrent}
              hitSlop={10}
              accessibilityLabel="下一个"
            >
              <Ionicons
                name="chevron-forward"
                size={20}
                color={isCurrent ? colors.textTertiary : colors.brand}
              />
            </Pressable>
          </View>

          {isLoading ? (
            <View style={styles.loading}>
              <ActivityIndicator color={colors.textSecondary} />
            </View>
          ) : (
            <CheckinChart
              points={stats.points}
              accessibilityLabel={`${periodLabel}签到共获得 ${stats.summary.total} 个鸡腿`}
            />
          )}

          <View style={styles.summaryRow}>
            <Summary label="签到收益" value={`${stats.summary.total} 🍗`} />
            <Summary label="签到天数" value={`${stats.summary.days} 天`} />
            <Summary label="日均" value={String(stats.summary.average)} />
            <Summary label="单日最高" value={String(stats.summary.best)} />
          </View>
        </View>

        <Text style={[styles.note, { color: colors.textSecondary }]}>
          {error
            ? rateLimited
              ? '请求太频繁，已暂停加载，稍后下拉或点击重试。'
              : `加载失败：${error instanceof Error ? error.message : '请稍后重试'}`
            : !covered
              ? `正在加载更早的鸡腿明细（已加载 ${pageCount} 页）…`
              : `统计来自鸡腿明细中「签到收益」记录，按北京时间分日。已加载 ${pageCount} 页。`}
        </Text>
        {error ? (
          <Pressable onPress={() => void (data ? fetchNextPage() : refetch())} hitSlop={8}>
            <Text style={[styles.note, { color: colors.link }]}>重试</Text>
          </Pressable>
        ) : null}
        <Pressable onPress={() => router.push('/credit-history')} hitSlop={8}>
          <Text style={[styles.note, { color: colors.link }]}>查看鸡腿明细</Text>
        </Pressable>
      </ScrollView>
    </SafeScreen>
  );
}

function Summary({ label, value }: { label: string; value: string }) {
  const { colors } = useAppTheme();
  return (
    <View style={styles.summaryItem}>
      <Text style={[styles.summaryValue, { color: colors.textPrimary }]}>{value}</Text>
      <Text style={[styles.summaryLabel, { color: colors.textSecondary }]}>{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  content: {
    paddingBottom: spacing.xxl,
    gap: spacing.md,
  },
  card: {
    marginHorizontal: spacing.lg,
    padding: spacing.lg,
    borderRadius: radius.card,
    borderCurve: 'continuous',
    gap: spacing.md,
  },
  periodRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  periodLabel: {
    fontSize: 17,
    fontWeight: '600',
  },
  loading: {
    height: 200,
    alignItems: 'center',
    justifyContent: 'center',
  },
  summaryRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  summaryItem: {
    alignItems: 'center',
    gap: 2,
    flex: 1,
  },
  summaryValue: {
    fontSize: 16,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  summaryLabel: {
    fontSize: 12,
  },
  note: {
    fontSize: 12.5,
    marginHorizontal: spacing.lg + 4,
  },
});
