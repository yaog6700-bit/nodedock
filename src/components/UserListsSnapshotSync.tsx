import { hashKey, useQueryClient, type InfiniteData } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';
import { AppState, type AppStateStatus } from 'react-native';

import {
  queryKeys,
  type Member,
  type MemberRepliesResult,
  type NodeSummary,
  type NotificationItem,
  type PaginatedResult,
  type TopicSummary,
} from '@/api';
import { useAuth } from '@/store/AuthProvider';
import {
  buildUserListsSnapshot,
  clearUserListsSnapshot,
  flushUserListsSnapshotSave,
  getPreloadedUserListsSnapshot,
  preloadUserListsSnapshot,
  scheduleUserListsSnapshotSave,
  seedUserListsSnapshotToQueryClient,
  USER_LISTS_STALE_UPDATED_AT,
  type UserListsSnapshotKeyBuilders,
  type UserListsSnapshotScope,
} from '@/utils/userListsSnapshotCache';

const BACKGROUND_PRELOAD_DELAY_MS = 600;

export const USER_LISTS_SNAPSHOT_KEY_BUILDERS: UserListsSnapshotKeyBuilders = {
  memberTopicsKey: (username) => queryKeys.memberTopics(username),
  memberRepliesKey: (username) => queryKeys.memberReplies(username),
  favoriteTopicsKey: queryKeys.favoriteTopics(),
  favoriteNodesKey: queryKeys.favoriteNodes(),
  notificationsKey: queryKeys.notifications(),
};

export function UserListsSnapshotSync() {
  const queryClient = useQueryClient();
  const { isHydrated, isAuthenticated, accountKey, hasWebSession, webSession } = useAuth();
  const activeUsername = webSession?.username;
  const prevAccountKeyRef = useRef<string | null>(null);

  useEffect(() => {
    if (!isHydrated) return;
    if (prevAccountKeyRef.current !== null && prevAccountKeyRef.current !== accountKey) {
      void clearUserListsSnapshot();
    }
    prevAccountKeyRef.current = accountKey;
  }, [accountKey, isHydrated]);

  useEffect(() => {
    if (!isHydrated || !isAuthenticated || accountKey === 'guest') return;
    const resolvedUsername =
      activeUsername ?? queryClient.getQueryData<Member>(queryKeys.me())?.username;
    const scope: UserListsSnapshotScope = {
      accountKey,
      username: resolvedUsername,
      hasWebSession,
    };
    const preloaded = getPreloadedUserListsSnapshot();

    if (preloaded.loaded) {
      if (preloaded.snapshot) {
        seedUserListsSnapshotToQueryClient(
          queryClient,
          preloaded.snapshot,
          scope,
          USER_LISTS_SNAPSHOT_KEY_BUILDERS,
        );
      }
      return;
    }

    let active = true;
    const timer = setTimeout(() => {
      void preloadUserListsSnapshot().then((snapshot) => {
        if (!active || !snapshot) return;
        const latestUsername =
          activeUsername ?? queryClient.getQueryData<Member>(queryKeys.me())?.username;
        seedUserListsSnapshotToQueryClient(
          queryClient,
          snapshot,
          { accountKey, username: latestUsername, hasWebSession },
          USER_LISTS_SNAPSHOT_KEY_BUILDERS,
        );
      });
    }, BACKGROUND_PRELOAD_DELAY_MS);

    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [accountKey, activeUsername, hasWebSession, isAuthenticated, isHydrated, queryClient]);

  useEffect(() => {
    if (!isHydrated || !isAuthenticated || accountKey === 'guest') return;

    let active = true;
    const meHash = hashKey(queryKeys.me());
    const favoriteTopicsKey = USER_LISTS_SNAPSHOT_KEY_BUILDERS.favoriteTopicsKey;
    const favoriteTopicsHash = hashKey(favoriteTopicsKey);
    const favoriteNodesKey = USER_LISTS_SNAPSHOT_KEY_BUILDERS.favoriteNodesKey;
    const favoriteNodesHash = hashKey(favoriteNodesKey);
    const notificationsKey = USER_LISTS_SNAPSHOT_KEY_BUILDERS.notificationsKey;
    const notificationsHash = hashKey(notificationsKey);

    const resolveUsername = () =>
      activeUsername ?? queryClient.getQueryData<Member>(queryKeys.me())?.username;

    const captureAndSchedule = () => {
      if (!active) return;
      const preloaded = getPreloadedUserListsSnapshot();
      if (!preloaded.loaded) {
        void preloadUserListsSnapshot().then(() => {
          if (active) captureAndSchedule();
        });
        return;
      }

      const resolvedUsername = resolveUsername();

      let memberTopicsPage: PaginatedResult<TopicSummary> | undefined;
      let memberRepliesPage: MemberRepliesResult | undefined;
      if (resolvedUsername) {
        const topicsKey = USER_LISTS_SNAPSHOT_KEY_BUILDERS.memberTopicsKey(resolvedUsername);
        const topicsState = queryClient.getQueryState(topicsKey);
        const topicsData =
          queryClient.getQueryData<InfiniteData<PaginatedResult<TopicSummary>>>(topicsKey);
        if (
          topicsState?.status === 'success' &&
          topicsState.dataUpdatedAt > USER_LISTS_STALE_UPDATED_AT &&
          topicsData?.pages[0]
        ) {
          memberTopicsPage = topicsData.pages[0];
        }

        const repliesKey = USER_LISTS_SNAPSHOT_KEY_BUILDERS.memberRepliesKey(resolvedUsername);
        const repliesState = queryClient.getQueryState(repliesKey);
        const repliesData = queryClient.getQueryData<InfiniteData<MemberRepliesResult>>(repliesKey);
        if (
          repliesState?.status === 'success' &&
          repliesState.dataUpdatedAt > USER_LISTS_STALE_UPDATED_AT &&
          repliesData?.pages[0]
        ) {
          memberRepliesPage = repliesData.pages[0];
        }
      }

      let favoriteTopicsPage: PaginatedResult<TopicSummary> | undefined;
      if (hasWebSession) {
        const favTopicsState = queryClient.getQueryState(favoriteTopicsKey);
        const favTopicsData =
          queryClient.getQueryData<InfiniteData<PaginatedResult<TopicSummary>>>(favoriteTopicsKey);
        if (
          favTopicsState?.status === 'success' &&
          favTopicsState.dataUpdatedAt > USER_LISTS_STALE_UPDATED_AT &&
          favTopicsData?.pages[0]
        ) {
          favoriteTopicsPage = favTopicsData.pages[0];
        }
      }

      let favoriteNodes: NodeSummary[] | undefined;
      if (hasWebSession) {
        const favNodesState = queryClient.getQueryState(favoriteNodesKey);
        const favNodesData = queryClient.getQueryData<NodeSummary[]>(favoriteNodesKey);
        if (
          favNodesState?.status === 'success' &&
          favNodesState.dataUpdatedAt > USER_LISTS_STALE_UPDATED_AT &&
          Array.isArray(favNodesData)
        ) {
          favoriteNodes = favNodesData;
        }
      }

      let notificationsPage: PaginatedResult<NotificationItem> | undefined;
      const notificationsState = queryClient.getQueryState(notificationsKey);
      const notificationsData =
        queryClient.getQueryData<InfiniteData<PaginatedResult<NotificationItem>>>(notificationsKey);
      if (
        notificationsState?.status === 'success' &&
        notificationsState.dataUpdatedAt > USER_LISTS_STALE_UPDATED_AT &&
        notificationsData?.pages[0]
      ) {
        notificationsPage = notificationsData.pages[0];
      }

      const snapshot = buildUserListsSnapshot({
        scope: { accountKey, username: resolvedUsername, hasWebSession },
        previous: preloaded.snapshot,
        memberTopicsPage,
        memberRepliesPage,
        favoriteTopicsPage,
        favoriteNodes,
        notificationsPage,
      });
      if (snapshot) {
        scheduleUserListsSnapshotSave(snapshot);
      }
    };

    const unsubscribe = queryClient.getQueryCache().subscribe((event) => {
      if (event.type !== 'updated' || event.action.type !== 'success') {
        return;
      }

      const targetHash = event.query.queryHash;
      if (targetHash === meHash) {
        const resolvedUsername = resolveUsername();
        const preloaded = getPreloadedUserListsSnapshot();
        if (resolvedUsername && preloaded.loaded && preloaded.snapshot) {
          seedUserListsSnapshotToQueryClient(
            queryClient,
            preloaded.snapshot,
            { accountKey, username: resolvedUsername, hasWebSession },
            USER_LISTS_SNAPSHOT_KEY_BUILDERS,
          );
        }
        return;
      }

      if (event.query.state.dataUpdatedAt <= USER_LISTS_STALE_UPDATED_AT) {
        return;
      }

      if (targetHash === notificationsHash) {
        captureAndSchedule();
        return;
      }

      if (event.action.manual) {
        return;
      }

      const resolvedUsername = resolveUsername();
      const memberTopicsHash = resolvedUsername
        ? hashKey(USER_LISTS_SNAPSHOT_KEY_BUILDERS.memberTopicsKey(resolvedUsername))
        : null;
      const memberRepliesHash = resolvedUsername
        ? hashKey(USER_LISTS_SNAPSHOT_KEY_BUILDERS.memberRepliesKey(resolvedUsername))
        : null;

      if (
        targetHash === memberTopicsHash ||
        targetHash === memberRepliesHash ||
        targetHash === favoriteTopicsHash ||
        targetHash === favoriteNodesHash
      ) {
        captureAndSchedule();
      }
    });

    const appStateSub = AppState.addEventListener('change', (nextState: AppStateStatus) => {
      if (nextState !== 'active') {
        void flushUserListsSnapshotSave();
      }
    });

    return () => {
      active = false;
      unsubscribe();
      appStateSub.remove();
      void flushUserListsSnapshotSave();
    };
  }, [accountKey, activeUsername, hasWebSession, isAuthenticated, isHydrated, queryClient]);

  return null;
}
