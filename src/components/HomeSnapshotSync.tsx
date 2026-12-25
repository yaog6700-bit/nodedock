import {
  hashKey,
  onlineManager,
  useQueryClient,
  type InfiniteData,
  type QueryKey,
} from '@tanstack/react-query';
import { useEffect, useRef } from 'react';
import { AppState, type AppStateStatus } from 'react-native';

import {
  QUERY_STALE_TIME,
  queryKeys,
  topics,
  type PaginatedResult,
  type TopicSummary,
} from '@/api';
import { feedOptions } from '@/api/readingQueries';
import { useAuth } from '@/store/AuthProvider';
import { useHomeTabs } from '@/store/HomeTabsProvider';
import { useAppTheme } from '@/theme/ThemeProvider';
import {
  buildHomeSnapshot,
  clearHomeSnapshot,
  flushHomeSnapshotSave,
  getPreloadedHomeSnapshot,
  preloadHomeSnapshot,
  scheduleHomeSnapshotSave,
  seedHomeSnapshotToQueryClient,
  SNAPSHOT_STALE_UPDATED_AT,
  type HomeSnapshotKeyBuilders,
  type HomeSnapshotScope,
} from '@/utils/homeSnapshotCache';

const SNAPSHOT_KEY_BUILDERS: HomeSnapshotKeyBuilders = {
  trendingKey: queryKeys.trending(10),
  feedKey: (fk, scope) => feedOptions(fk, scope).queryKey,
};

export function HomeSnapshotSync() {
  const queryClient = useQueryClient();
  const { isHydrated, accountKey, isAuthenticated, webSession } = useAuth();
  const { defaultTabKey, isLoaded: isTabsLoaded } = useHomeTabs();
  const { showHotTopics } = useAppTheme();
  const webUsername = webSession?.username;
  const prevAccountKeyRef = useRef<string | null>(null);
  const prefetchedSignatureRef = useRef<string | null>(null);

  useEffect(() => {
    if (!isHydrated) return;
    if (prevAccountKeyRef.current !== null && prevAccountKeyRef.current !== accountKey) {
      void clearHomeSnapshot();
    }
    prevAccountKeyRef.current = accountKey;
  }, [accountKey, isHydrated]);

  useEffect(() => {
    if (!isHydrated) return;
    const scope: HomeSnapshotScope = { accountKey, isAuthenticated, webUsername };
    const preloaded = getPreloadedHomeSnapshot();

    if (preloaded.loaded) {
      if (preloaded.snapshot) {
        seedHomeSnapshotToQueryClient(
          queryClient,
          preloaded.snapshot,
          scope,
          SNAPSHOT_KEY_BUILDERS,
        );
      }
      return;
    }

    let active = true;
    void preloadHomeSnapshot().then((snapshot) => {
      if (active && snapshot) {
        seedHomeSnapshotToQueryClient(queryClient, snapshot, scope, SNAPSHOT_KEY_BUILDERS);
      }
    });

    return () => {
      active = false;
    };
  }, [accountKey, isAuthenticated, isHydrated, queryClient, webUsername]);

  useEffect(() => {
    if (!isHydrated || !isTabsLoaded || !onlineManager.isOnline()) return;

    const signature = `${accountKey}|${isAuthenticated}|${webUsername ?? ''}|${defaultTabKey}|${showHotTopics}`;
    if (prefetchedSignatureRef.current === signature) return;
    prefetchedSignatureRef.current = signature;

    const shouldPrefetch = (key: QueryKey, staleTime: number) => {
      const state = queryClient.getQueryState(key);
      return (
        state?.fetchStatus !== 'fetching' &&
        (!state ||
          state.dataUpdatedAt <= SNAPSHOT_STALE_UPDATED_AT ||
          Date.now() - state.dataUpdatedAt >= staleTime)
      );
    };

    const opts = feedOptions(defaultTabKey, { isAuthenticated, accountKey });
    if (shouldPrefetch(opts.queryKey, QUERY_STALE_TIME.FEED)) {
      void queryClient.prefetchInfiniteQuery({ ...opts, pages: 1 });
    }

    const trendingKey = queryKeys.trending(10);
    if (showHotTopics && shouldPrefetch(trendingKey, 5 * 60 * 1000)) {
      void queryClient.prefetchQuery({
        queryKey: trendingKey,
        queryFn: () => topics.trending(10),
        staleTime: 5 * 60 * 1000,
      });
    }
  }, [
    accountKey,
    defaultTabKey,
    isAuthenticated,
    isHydrated,
    isTabsLoaded,
    queryClient,
    showHotTopics,
    webUsername,
  ]);

  useEffect(() => {
    if (!isHydrated || !isTabsLoaded) return;

    const trendingKey = queryKeys.trending(10);
    const trendingHash = hashKey(trendingKey);
    const feedKey = feedOptions(defaultTabKey, { isAuthenticated, accountKey }).queryKey;
    const feedHash = hashKey(feedKey);

    const captureAndSchedule = () => {
      const trendingState = queryClient.getQueryState(trendingKey);
      const trendingData = queryClient.getQueryData<PaginatedResult<TopicSummary>>(trendingKey);
      const trendingPage =
        trendingState?.status === 'success' &&
        trendingState.dataUpdatedAt > SNAPSHOT_STALE_UPDATED_AT &&
        trendingData?.items.length
          ? trendingData
          : undefined;

      const feedState = queryClient.getQueryState(feedKey);
      const feedData =
        queryClient.getQueryData<InfiniteData<PaginatedResult<TopicSummary>>>(feedKey);
      const firstPage = feedData?.pages[0];
      const feedPage =
        feedState?.status === 'success' &&
        feedState.dataUpdatedAt > SNAPSHOT_STALE_UPDATED_AT &&
        firstPage?.items.length
          ? firstPage
          : undefined;

      const snapshot = buildHomeSnapshot({
        scope: { accountKey, isAuthenticated, webUsername },
        defaultTabKey,
        feedPage,
        trendingPage,
      });
      if (snapshot) {
        scheduleHomeSnapshotSave(snapshot);
      }
    };

    captureAndSchedule();

    const unsubscribe = queryClient.getQueryCache().subscribe((event) => {
      if (
        event.type !== 'updated' ||
        event.action.type !== 'success' ||
        event.action.manual ||
        event.query.state.dataUpdatedAt <= SNAPSHOT_STALE_UPDATED_AT
      ) {
        return;
      }
      const eventHash = event.query.queryHash;
      if (eventHash === trendingHash || eventHash === feedHash) {
        captureAndSchedule();
      }
    });

    const handleAppStateChange = (nextState: AppStateStatus) => {
      if (nextState === 'background' || nextState === 'inactive') {
        void flushHomeSnapshotSave();
      }
    };

    const appStateSub = AppState.addEventListener('change', handleAppStateChange);

    return () => {
      unsubscribe();
      appStateSub.remove();
      void flushHomeSnapshotSave();
    };
  }, [
    accountKey,
    defaultTabKey,
    isAuthenticated,
    isHydrated,
    isTabsLoaded,
    queryClient,
    webUsername,
  ]);

  return null;
}
