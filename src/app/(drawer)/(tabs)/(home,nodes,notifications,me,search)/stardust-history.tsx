import { LegendList } from '@legendapp/list/react-native';
import { router, Stack } from 'expo-router';
import React, { useMemo } from 'react';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useStardustPages } from '@/api/accountHooks';
import { formatLedgerTime, LedgerRow } from '@/components/account/LedgerRow';
import { EmptyState } from '@/components/EmptyState';
import { ListFooter } from '@/components/ListFooter';
import { SafeScreen } from '@/components/SafeScreen';
import { getIosNativeFormScreenOptions } from '@/components/settings/SettingsRows';
import { usePullToRefresh } from '@/hooks/usePullToRefresh';
import { useAuth } from '@/store/AuthProvider';
import { useAppTheme } from '@/theme/ThemeProvider';

export default function StardustHistoryScreen() {
  const { colors } = useAppTheme();
  const { hasWebSession, webSession } = useAuth();
  const insets = useSafeAreaInsets();

  const {
    data,
    error,
    isLoading,
    isRefetching,
    hasNextPage,
    isFetchingNextPage,
    fetchNextPage,
    refetch,
  } = useStardustPages(webSession?.uid);
  const rows = useMemo(() => data?.pages.flatMap((p) => p.records) ?? [], [data]);
  const { refreshControl } = usePullToRefresh({ onRefresh: () => refetch() });

  if (!hasWebSession) {
    return (
      <SafeScreen>
        <Stack.Screen options={getIosNativeFormScreenOptions('星辰账簿', colors.isDark)} />
        <EmptyState
          icon="person-circle-outline"
          title="尚未登录 NodeSeek"
          description="登录后可以查看星辰账簿。"
          actionLabel="登录 NodeSeek"
          onAction={() => router.push('/web-signin')}
        />
      </SafeScreen>
    );
  }

  return (
    <SafeScreen>
      <Stack.Screen options={getIosNativeFormScreenOptions('星辰账簿', colors.isDark)} />
      <LegendList
        data={rows}
        keyExtractor={(item) => String(item.id)}
        estimatedItemSize={64}
        recycleItems
        style={{ flex: 1, backgroundColor: colors.canvas }}
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={{ paddingBottom: insets.bottom + 24 }}
        refreshControl={refreshControl}
        renderItem={({ item }) => (
          <LedgerRow
            title={item.typeLabel}
            subtitle={formatLedgerTime(item.createdAt)}
            diff={item.diff}
            balance={item.result}
            unit="星辰"
          />
        )}
        onEndReached={() => {
          if (hasNextPage && !isFetchingNextPage && !error) {
            void fetchNextPage({ cancelRefetch: false });
          }
        }}
        onEndReachedThreshold={0.6}
        ListEmptyComponent={
          isLoading || isRefetching ? (
            <EmptyState loading align="top" title="正在加载…" />
          ) : error ? (
            <EmptyState
              align="top"
              icon="cloud-offline-outline"
              title="加载失败"
              description={error instanceof Error ? error.message : '请稍后重试'}
              actionLabel="重试"
              onAction={() => void refetch()}
            />
          ) : (
            <EmptyState align="top" icon="receipt-outline" title="还没有星辰记录" />
          )
        }
        ListFooterComponent={
          <ListFooter
            isLoadingMore={isFetchingNextPage}
            hasMore={Boolean(hasNextPage) && !error}
            hasItems={rows.length > 0}
            actionLabel={error && rows.length > 0 ? '加载失败，点击重试' : undefined}
            onAction={() => void fetchNextPage()}
            endLabel="已加载全部记录"
          />
        }
      />
    </SafeScreen>
  );
}
