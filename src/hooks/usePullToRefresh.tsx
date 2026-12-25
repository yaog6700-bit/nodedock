import * as Haptics from 'expo-haptics';
import React, { useCallback, useEffect, useMemo, useRef, useState, type ReactElement } from 'react';
import { Platform, RefreshControl, type RefreshControlProps } from 'react-native';

import { useAppTheme } from '@/theme/ThemeProvider';
import {
  buildRefreshFeedback,
  didRefreshSucceed,
  extractRefreshItemIds,
  type RefreshFeedbackState,
  type RefreshItemKey,
} from '@/utils/refreshResult';

const DEFAULT_MIN_REFRESH_DURATION_MS = 480;

export function triggerRefreshStartHaptic(): void {
  if (Platform.OS === 'ios') {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    return;
  }
  if (Platform.OS === 'android') {
    void Haptics.performAndroidHapticsAsync(Haptics.AndroidHaptics.Gesture_Start).catch(() => {
      void Haptics.performAndroidHapticsAsync(Haptics.AndroidHaptics.Context_Click).catch(() => {});
    });
  }
}

export interface UsePullToRefreshOptions {
  onRefresh: () => void | Promise<unknown>;
  getItemIds?: () => readonly RefreshItemKey[] | null | undefined;
  enabled?: boolean;
  minDurationMs?: number;
  progressViewOffset?: number;
  successMessage?: string | false;
  /** Hide UIKit's default 8-spoke wheel on iOS when `RefreshFeedbackPill` renders the floating Qingbo dual-ring spinner. */
  hideIosNativeSpinner?: boolean;
}

export interface UsePullToRefreshResult {
  refreshing: boolean;
  onRefresh: () => void;
  triggerRefresh: () => void;
  refreshControl: ReactElement<RefreshControlProps> | undefined;
  feedback: RefreshFeedbackState | null;
  clearFeedback: (id?: number) => void;
}

export function usePullToRefresh({
  onRefresh,
  getItemIds,
  enabled = true,
  minDurationMs = DEFAULT_MIN_REFRESH_DURATION_MS,
  progressViewOffset,
  successMessage = '已更新',
  hideIosNativeSpinner,
}: UsePullToRefreshOptions): UsePullToRefreshResult {
  const { colors } = useAppTheme();
  const [refreshing, setRefreshing] = useState(false);
  const [feedback, setFeedback] = useState<RefreshFeedbackState | null>(null);

  const onRefreshRef = useRef(onRefresh);
  const getItemIdsRef = useRef(getItemIds);
  const mountedRef = useRef(true);
  const refreshingRef = useRef(false);
  const feedbackIdRef = useRef(0);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    onRefreshRef.current = onRefresh;
  }, [onRefresh]);

  useEffect(() => {
    getItemIdsRef.current = getItemIds;
  }, [getItemIds]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (timerRef.current !== null) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };
  }, []);

  const runRefresh = useCallback(
    (withHaptic: boolean) => {
      if (!enabled || refreshingRef.current) return;

      refreshingRef.current = true;
      setRefreshing(true);

      if (withHaptic) {
        triggerRefreshStartHaptic();
      }

      const startedAt = Date.now();
      const beforeIds = getItemIdsRef.current?.();
      let succeeded = false;
      let nextFeedback: { message: string; tone: 'updated' | 'upToDate' } | null = null;

      void (async () => {
        try {
          const result = await onRefreshRef.current();
          succeeded = didRefreshSucceed(result);
          if (succeeded && successMessage !== false) {
            const afterIds = extractRefreshItemIds(result);
            nextFeedback = buildRefreshFeedback(beforeIds, afterIds, successMessage);
          }
        } catch {
          // Query hooks surface their own error states.
        } finally {
          const remaining = minDurationMs - (Date.now() - startedAt);
          if (remaining > 0 && mountedRef.current) {
            await new Promise<void>((resolve) => {
              timerRef.current = setTimeout(() => {
                timerRef.current = null;
                resolve();
              }, remaining);
            });
          }
          refreshingRef.current = false;
          if (mountedRef.current) {
            setRefreshing(false);
            if (succeeded && successMessage !== false && nextFeedback) {
              if (Platform.OS === 'ios') {
                void Haptics.selectionAsync().catch(() => {});
              }
              feedbackIdRef.current += 1;
              setFeedback({
                id: feedbackIdRef.current,
                ...nextFeedback,
              });
            }
          }
        }
      })();
    },
    [enabled, minDurationMs, successMessage],
  );

  const clearFeedback = useCallback((id?: number) => {
    setFeedback((curr) => (curr && (id === undefined || curr.id === id) ? null : curr));
  }, []);

  const handlePullRefresh = useCallback(() => {
    runRefresh(true);
  }, [runRefresh]);

  const triggerRefresh = useCallback(() => {
    runRefresh(false);
  }, [runRefresh]);

  const shouldHideIosWheel = Platform.OS === 'ios' && (hideIosNativeSpinner ?? Boolean(getItemIds));

  const refreshControl = useMemo<ReactElement<RefreshControlProps> | undefined>(() => {
    if (!enabled) return undefined;
    return (
      <RefreshControl
        refreshing={refreshing}
        onRefresh={handlePullRefresh}
        tintColor={shouldHideIosWheel ? 'transparent' : colors.brand}
        colors={[colors.brand]}
        progressBackgroundColor={colors.card}
        progressViewOffset={progressViewOffset}
      />
    );
  }, [
    colors.brand,
    colors.card,
    enabled,
    handlePullRefresh,
    progressViewOffset,
    refreshing,
    shouldHideIosWheel,
  ]);

  return {
    refreshing,
    onRefresh: handlePullRefresh,
    triggerRefresh,
    refreshControl,
    feedback,
    clearFeedback,
  };
}
