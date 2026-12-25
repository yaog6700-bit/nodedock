import { LegendList, type LegendListRef } from '@legendapp/list/react-native';
import Ionicons from '@react-native-vector-icons/ionicons';
import { useQueryClient, type InfiniteData } from '@tanstack/react-query';
import { isLiquidGlassAvailable } from 'expo-glass-effect';
import * as Haptics from 'expo-haptics';
import { router, Stack } from 'expo-router';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Platform,
  Pressable,
  Text,
  View,
  type LayoutChangeEvent,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native';
import { cancelAnimation, Easing, useSharedValue, withTiming } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import {
  useCreateReply,
  useEditReply,
  useEditTopic,
  useThankReply,
  useThankTopic,
  useToggleFavoriteTopic,
  useTopicActionState,
  useTopicDetail,
  useTopicReplies,
  invalidatePostPageCache,
  isAbortError,
  NodeSeekApiError,
  queryKeys,
  type PaginatedResult,
  type Reply,
  type TopicSummary,
} from '@/api';
import { resolveInitialTopicAnchorPage } from '@/api/readingQueries';
import { isChallengeRequiredError, openChallengeVerificationPage } from '@/utils/challengeRecovery';
import { resolveTopicLoadErrorView } from '@/utils/topicAccessError';
import { EditContentModal, type EditContentModalTarget } from '@/components/EditContentModal';
import { EmptyState } from '@/components/EmptyState';
import { ListFooter } from '@/components/ListFooter';
import { RefreshFeedbackPill } from '@/components/RefreshFeedbackPill';
import { ReplyItem } from '@/components/ReplyItem';
import { SafeScreen } from '@/components/SafeScreen';
import { TopicHeaderBackdrop } from '@/components/TopicHeaderBackdrop';
import { createHeaderTitleModeStore, TopicHeaderTitle } from '@/components/TopicHeaderTitle';
import {
  TopicComposerBar,
  type TopicComposerBarHandle,
} from '@/components/topic-detail/TopicComposerBar';
import { TopicEmbeddedHeader } from '@/components/topic-detail/TopicEmbeddedHeader';
import { NewRepliesDivider } from '@/components/topic-detail/NewRepliesDivider';
import { ReadingBanners } from '@/components/topic-detail/ReadingBanners';
import { TopicFindBar } from '@/components/topic-detail/TopicFindBar';
import { TopicHeader, type ReplySortOrder } from '@/components/topic-detail/TopicHeader';
import { TopicToolbars } from '@/components/topic-detail/TopicToolbars';
import { styles } from '@/components/topic-detail/styles';
import type { DisplayRow } from '@/components/topic-detail/types';
import { useFloorJump } from '@/components/topic-detail/useFloorJump';
import { useInitialFloorJump } from '@/components/topic-detail/useInitialFloorJump';
import { useInTopicFind } from '@/components/topic-detail/useInTopicFind';
import { useOpOnlyAutoLoad, useOpOnlyFilter } from '@/components/topic-detail/useOpOnlyFilter';
import { useReadingPosition } from '@/components/topic-detail/useReadingPosition';
import { useReplyHighlight } from '@/components/topic-detail/useReplyHighlight';
import { useReadingProgress } from '@/components/topic-detail/useReadingProgress';
import {
  promptWebLoginForAction,
  useTopicActions,
} from '@/components/topic-detail/useTopicActions';
import { useDuo } from '@/hooks/useDuo';
import { useFloorPrompt } from '@/hooks/useFloorPrompt';
import { useIosHeaderInset } from '@/hooks/useIosHeaderInset';
import { usePullToRefresh } from '@/hooks/usePullToRefresh';
import { prewarmNodeSeekActionPage } from '@/services/nodeseekWebActionBridge';
import { useAuth } from '@/store/AuthProvider';
import { useBrowsingHistoryActions } from '@/store/BrowsingHistoryProvider';
import { autoTrackTopicDrawsOnReply } from '@/store/luckyDrawsStore';
import { useModeration } from '@/store/ModerationProvider';
import { useAppTheme, type ReplyDisplayMode } from '@/theme/ThemeProvider';
import { spacing } from '@/theme/tokens';
import { promptEulaConsent } from '@/utils/moderationActions';
import { buildReplyQuotesMap } from '@/utils/replyQuotes';
import { extractQueryDataIds } from '@/utils/refreshResult';
import { buildReplyThreadRows } from '@/utils/replyThreading';
import { toastError, toastSuccess } from '@/utils/toast';

const HEADER_HIDE_OFFSET = 36;
const HEADER_SHOW_TOP_OFFSET = 24;
const HEADER_HIDE_DELTA = 12;
const HEADER_SHOW_DELTA = 16;
const HEADER_FADE_DURATION_MS = 200;
const DEFAULT_TOPIC_TITLE_BOTTOM_OFFSET = 96;
const HEADER_TITLE_SWITCH_HYSTERESIS = 16;
const HEADER_BACKDROP_SHOW_OFFSET = 16;
const HEADER_BACKDROP_HIDE_OFFSET = 8;
const HEADER_BACKDROP_FEATHER_TAIL = 36;
const VIEWABILITY_CONFIG = { viewAreaCoveragePercentThreshold: 10, minimumViewTime: 0 };

export { resolveInitialTopicAnchorPage };

export interface TopicDetailContentProps {
  topicId: number;
  /** 打开后要定位到的楼层（例如搜索框粘贴的带楼层链接）；走跳楼层逻辑。 */
  initialFloor?: number | null;
  /** Render inside the right pane of iPhone Duo split view (no Stack.Screen / outer SafeScreen). */
  embedded?: boolean;
  /** Optional back handler when drilled down inside an embedded split pane (e.g. Nodes -> Node -> Topic). */
  onEmbeddedBack?: () => void;
  embeddedBackLabel?: string;
}

export function TopicDetailContent({
  topicId,
  initialFloor = null,
  embedded = false,
  onEmbeddedBack,
  embeddedBackLabel,
}: TopicDetailContentProps) {
  const {
    colors,
    typography,
    replyDisplayMode,
    setReplyDisplayMode,
    replySortOrder: preferredReplySortOrder,
    setReplySortOrder: setPreferredReplySortOrder,
  } = useAppTheme();
  const queryClient = useQueryClient();
  const { hasWebSession, webSession, accountKey, isAuthenticated } = useAuth();
  const { recordTopicView } = useBrowsingHistoryActions();
  const {
    eulaAccepted,
    acceptEula,
    isTopicHidden,
    isUserBlocked,
    isReplyHidden,
    blockUser,
    hideTopic,
    hideReply,
  } = useModeration();
  const { isDuo } = useDuo();
  const insets = useSafeAreaInsets();

  const handleLeaveTopic = useCallback(() => {
    if (embedded) {
      onEmbeddedBack?.();
      return;
    }
    if (router.canGoBack()) {
      router.back();
    }
  }, [embedded, onEmbeddedBack]);
  const useLiquidGlass = Platform.OS === 'ios' && isLiquidGlassAvailable();
  const useFrostedIosHeader = !embedded && Platform.OS === 'ios';
  const frostedHeaderInset = useIosHeaderInset(useFrostedIosHeader);
  const glassColorScheme = colors.isDark ? 'dark' : 'light';
  const headerTitleVisibility = useSharedValue(1);
  const headerBackdropVisibility = useSharedValue(0);
  const [headerTitleModeStore] = useState(createHeaderTitleModeStore);
  const isHeaderTitleHiddenRef = useRef(false);
  const isScrolledPastTopRef = useRef(false);
  const isHeaderBackdropVisibleRef = useRef(false);
  const topicTitleBottomYRef = useRef<number | null>(null);
  const hasTopicTitleRef = useRef(false);
  const restScrollOffsetYRef = useRef<number | null>(null);
  const lastScrollYRef = useRef<number | null>(null);
  const scrollDeltaRef = useRef(0);

  const {
    data: topic,
    isLoading: isLoadingTopic,
    isPlaceholderData: isTopicPreview,
    isPaused: isTopicPaused,
    error: topicError,
    refetch: refetchTopic,
  } = useTopicDetail(topicId);

  const [prevTopicId, setPrevTopicId] = useState(topicId);
  const [localSortOverride, setLocalSortOverride] = useState<ReplySortOrder | null>(() =>
    initialFloor && initialFloor > 0 ? 'default' : null,
  );
  const replySortOrder: ReplySortOrder = localSortOverride ?? preferredReplySortOrder;
  const [anchorPage, setAnchorPage] = useState(() =>
    resolveInitialTopicAnchorPage({
      initialFloor,
      sortOrder: replySortOrder,
      totalPages: topic?.totalPages,
      replies: topic?.replies,
      commentsPerPage: topic?.commentsPerPage,
    }),
  );
  const [alignedLatestKey, setAlignedLatestKey] = useState('');
  const [composerOpen, setComposerOpen] = useState(false);
  const [hasReplyDraft, setHasReplyDraft] = useState(false);
  const [replyBarExpanded, setReplyBarExpanded] = useState(false);
  const replyBarExpandedRef = useRef(false);
  const replyScrollAnchorYRef = useRef<number | null>(null);
  const [editTarget, setEditTarget] = useState<EditContentModalTarget | null>(null);
  const [collapsedThreadIds, setCollapsedThreadIds] = useState<Set<number>>(() => new Set());
  const [replyJumpTick, setReplyJumpTick] = useState(0);
  const pendingReplyJumpRef = useRef<{ topicId: number; floor: number } | null>(null);
  const activeTopicIdRef = useRef(topicId);
  const { promptFloor, promptText, floorPromptElement } = useFloorPrompt();

  const updateReplyBarExpanded = useCallback((next: boolean) => {
    if (replyBarExpandedRef.current === next) return;
    replyBarExpandedRef.current = next;
    setReplyBarExpanded(next);
  }, []);

  if (prevTopicId !== topicId) {
    const nextOverride: ReplySortOrder | null = initialFloor && initialFloor > 0 ? 'default' : null;
    const nextSortOrder: ReplySortOrder = nextOverride ?? preferredReplySortOrder;
    setPrevTopicId(topicId);
    setLocalSortOverride(nextOverride);
    setAlignedLatestKey('');
    setAnchorPage(
      resolveInitialTopicAnchorPage({
        initialFloor,
        sortOrder: nextSortOrder,
        totalPages: topic?.id === topicId ? topic.totalPages : undefined,
        replies: topic?.id === topicId ? topic.replies : undefined,
        commentsPerPage: topic?.id === topicId ? topic.commentsPerPage : undefined,
      }),
    );
    setComposerOpen(false);
    setHasReplyDraft(false);
    setReplyBarExpanded(false);
    setEditTarget(null);
    setCollapsedThreadIds(new Set());
  }

  // 「最新」倒序模式下：首次拿到真实 totalPages 时在渲染期一次性对齐起始末页，
  // 既避免无列表预览时从第 1 页逐页串行拉取，也能在预览估算页码偏大时回退对齐真实末页。
  if (
    replySortOrder === 'latest' &&
    !isTopicPreview &&
    topic?.id === topicId &&
    typeof topic.totalPages === 'number' &&
    topic.totalPages > 0
  ) {
    const nextAlignKey = `${topicId}:${topic.totalPages}`;
    if (alignedLatestKey !== nextAlignKey) {
      setAlignedLatestKey(nextAlignKey);
      if (anchorPage > topic.totalPages || topic.totalPages > anchorPage + 1) {
        setAnchorPage(topic.totalPages);
      }
    }
  }
  const composerRef = useRef<TopicComposerBarHandle>(null);
  const listRef = useRef<LegendListRef>(null);
  const headerHeightRef = useRef(0);
  const [headerMeasuredTopicId, setHeaderMeasuredTopicId] = useState<number | null>(null);
  const recordReadingAtYRef = useRef<((scrolledY: number) => void) | null>(null);
  const cancelJumpSnapRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    activeTopicIdRef.current = topicId;
    pendingReplyJumpRef.current = null;
    headerHeightRef.current = 0;
    replyBarExpandedRef.current = false;
    replyScrollAnchorYRef.current = null;
  }, [topicId]);
  const { opOnly, toggleOpOnly } = useOpOnlyFilter(topicId, listRef);
  const { highlightedReplyId, flashHighlightReply, handlePressQuotedReply } = useReplyHighlight(
    topicId,
    listRef,
  );
  const submittingReplyRef = useRef(false);
  const recordedTopicIdRef = useRef<number | null>(null);

  // 仅在用户真正点开回复输入框时才在后台 WebView 预热当前帖子页，避免每次读帖都产生双倍 HTML + 静态资源请求导致 429 限流
  useEffect(() => {
    if (composerOpen && hasWebSession && topicId > 0) {
      prewarmNodeSeekActionPage(`/post-${topicId}-1`);
    }
  }, [composerOpen, hasWebSession, topicId]);

  useEffect(() => {
    listRef.current?.scrollToOffset({ offset: 0, animated: false });
  }, [topicId]);

  const bottomSafeInset = Math.max(insets.bottom, spacing.sm);

  const {
    data: repliesData,
    isLoading: isLoadingReplies,
    isRefetching: isRefetchingReplies,
    isFetchingNextPage,
    isFetchingPreviousPage,
    isFetchNextPageError,
    hasNextPage,
    hasPreviousPage,
    error: repliesError,
    refetch: refetchReplies,
    fetchNextPage,
    fetchPreviousPage,
  } = useTopicReplies(topicId, anchorPage);

  const firstLoadedPage = repliesData?.pages[0]?.page ?? anchorPage;
  const lastLoadedPage = repliesData?.pages[repliesData.pages.length - 1]?.page ?? firstLoadedPage;
  const isLatestSort = replySortOrder === 'latest';
  const footerHasMore = isLatestSort
    ? Boolean(hasPreviousPage || hasNextPage)
    : Boolean(hasNextPage);
  const footerLoadingMore = isLatestSort
    ? isFetchingPreviousPage || isFetchingNextPage
    : isFetchingNextPage;
  const showNextPageReplyError =
    footerHasMore && Boolean(isFetchNextPageError || repliesError) && !isAbortError(repliesError);

  // 在未登录状态看到 404 后点击「去登录」，登录成功返回详情页时自动清除旧错误缓存并重刷主题
  const prevAccountKeyRef = useRef(accountKey);
  useEffect(() => {
    if (prevAccountKeyRef.current !== accountKey) {
      prevAccountKeyRef.current = accountKey;
      if (topicId > 0) {
        invalidatePostPageCache(topicId);
        void refetchTopic();
        void refetchReplies();
      }
    }
  }, [accountKey, refetchReplies, refetchTopic, topicId]);

  const cachedTopicPreview = useMemo<TopicSummary | undefined>(() => {
    if (!topicError) return undefined;
    const direct =
      queryClient.getQueryData<TopicSummary>(queryKeys.topicPreview(topicId, accountKey)) ??
      queryClient.getQueryData<TopicSummary>(queryKeys.topicPreview(topicId, 'guest'));
    if (direct) return direct;

    const feedEntries = queryClient.getQueriesData<InfiniteData<PaginatedResult<TopicSummary>>>({
      queryKey: [...queryKeys.all, 'feed'],
    });
    for (const [, feedData] of feedEntries) {
      if (!feedData?.pages) continue;
      for (const page of feedData.pages) {
        const hit = page.items?.find((item) => item.id === topicId);
        if (hit) return hit;
      }
    }
    return undefined;
  }, [accountKey, queryClient, topicError, topicId]);

  const topicLoadErrorView = useMemo(
    () =>
      topicError
        ? resolveTopicLoadErrorView({
            error: topicError,
            isAuthenticated,
            viewerRank: webSession?.rank,
            preview: cachedTopicPreview,
            isChallenge: isChallengeRequiredError(topicError),
          })
        : null,
    [cachedTopicPreview, isAuthenticated, topicError, webSession?.rank],
  );

  const createReplyMutation = useCreateReply(topicId);
  const editReplyMutation = useEditReply(topicId);
  const editTopicMutation = useEditTopic(topicId);
  const { data: actionState, refetch: refetchActionState } = useTopicActionState(topicId);
  const toggleFavoriteMutation = useToggleFavoriteTopic(topicId);
  const thankTopicMutation = useThankTopic(topicId);
  const thankReplyMutation = useThankReply(topicId);

  const { refreshControl, refreshing, feedback, clearFeedback } = usePullToRefresh({
    onRefresh: async () => {
      invalidatePostPageCache(topicId);
      // 已向下加载多页时，下拉刷新裁剪回当前起始页单页请求，避免一次刷新连续串行拉取十几页
      if ((repliesData?.pages.length ?? 0) > 2) {
        const currentRepliesKey = queryKeys.topicReplies(topicId, isAuthenticated, anchorPage);
        queryClient.setQueryData<InfiniteData<PaginatedResult<Reply>>>(
          currentRepliesKey,
          (prev) => {
            if (!prev || prev.pages.length <= 1) return prev;
            const keepIdx = isLatestSort ? prev.pages.length - 1 : 0;
            return {
              pages: [prev.pages[keepIdx]],
              pageParams: [prev.pageParams[keepIdx]],
            };
          },
        );
      }
      const tasks: Promise<unknown>[] = [refetchTopic(), refetchReplies()];
      if (hasWebSession) {
        tasks.push(refetchActionState());
      }
      const [topicResult, repliesResult] = await Promise.allSettled(tasks);
      return [topicResult, repliesResult];
    },
    getItemIds: () => extractQueryDataIds(repliesData),
  });

  const isSelfReply = useCallback(
    (reply: Reply): boolean => {
      if (reply.isMe) return true;
      if (webSession?.uid && reply.member.id && webSession.uid === reply.member.id) {
        return true;
      }
      if (
        webSession?.username &&
        reply.member.username &&
        reply.member.username.toLowerCase() === webSession.username.toLowerCase()
      ) {
        return true;
      }
      return false;
    },
    [webSession],
  );

  const isSelfTopic = useMemo(() => {
    if (!topic) return false;
    if (topic.isMe) return true;
    if (webSession?.uid && topic.member?.id && webSession.uid === topic.member.id) {
      return true;
    }
    if (
      webSession?.username &&
      topic.member?.username &&
      topic.member.username.toLowerCase() === webSession.username.toLowerCase()
    ) {
      return true;
    }
    return false;
  }, [topic, webSession?.uid, webSession?.username]);

  const isHiddenTopic = topicId > 0 && isTopicHidden(topicId);
  const isAuthorBlocked = Boolean(topic?.member?.username && isUserBlocked(topic.member.username));
  const isTopicModerated = isHiddenTopic || isAuthorBlocked;

  useEffect(() => {
    if (isTopicPreview || !topic || topic.id !== topicId || isTopicModerated) return;
    if (recordedTopicIdRef.current === topic.id) return;
    recordedTopicIdRef.current = topic.id;
    recordTopicView(topic);
  }, [topic, topicId, isTopicPreview, isTopicModerated, recordTopicView]);

  const syncHeaderBackdropVisibility = useCallback(() => {
    const shouldShow =
      useFrostedIosHeader && !isHeaderTitleHiddenRef.current && isScrolledPastTopRef.current;
    if (isHeaderBackdropVisibleRef.current === shouldShow) return;
    isHeaderBackdropVisibleRef.current = shouldShow;
    headerBackdropVisibility.set(
      withTiming(shouldShow ? 1 : 0, {
        duration: HEADER_FADE_DURATION_MS,
        easing: Easing.out(Easing.cubic),
      }),
    );
  }, [headerBackdropVisibility, useFrostedIosHeader]);

  const setHeaderTitleHidden = useCallback(
    (hidden: boolean) => {
      if (isHeaderTitleHiddenRef.current !== hidden) {
        isHeaderTitleHiddenRef.current = hidden;
        headerTitleVisibility.set(
          withTiming(hidden ? 0 : 1, {
            duration: HEADER_FADE_DURATION_MS,
            easing: Easing.out(Easing.cubic),
          }),
        );
      }
      syncHeaderBackdropVisibility();
    },
    [headerTitleVisibility, syncHeaderBackdropVisibility],
  );

  useEffect(() => {
    hasTopicTitleRef.current = Boolean(topic?.title?.trim());
    if (!hasTopicTitleRef.current) {
      headerTitleModeStore.setShowTopicTitle(false);
    }
  }, [topic?.title, headerTitleModeStore]);

  useEffect(() => {
    isHeaderTitleHiddenRef.current = false;
    isScrolledPastTopRef.current = false;
    isHeaderBackdropVisibleRef.current = false;
    topicTitleBottomYRef.current = null;
    restScrollOffsetYRef.current = null;
    lastScrollYRef.current = null;
    scrollDeltaRef.current = 0;
    headerTitleModeStore.setShowTopicTitle(false);
    cancelAnimation(headerTitleVisibility);
    cancelAnimation(headerBackdropVisibility);
    headerTitleVisibility.set(1);
    headerBackdropVisibility.set(0);
    return () => {
      cancelAnimation(headerTitleVisibility);
      cancelAnimation(headerBackdropVisibility);
    };
  }, [topicId, embedded, headerTitleVisibility, headerBackdropVisibility, headerTitleModeStore]);

  const handleTopicTitleLayout = useCallback(
    (event: LayoutChangeEvent) => {
      if (embedded) return;
      const { y, height } = event.nativeEvent.layout;
      if (height > 0) {
        topicTitleBottomYRef.current = y + height;
      }
    },
    [embedded],
  );

  const handleTopicScrollBeginDrag = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      cancelJumpSnapRef.current?.();
      if (embedded) return;
      const y = event.nativeEvent.contentOffset.y;
      const expectedRestY = useFrostedIosHeader ? -frostedHeaderInset : 0;
      if (restScrollOffsetYRef.current === null && Math.abs(y - expectedRestY) <= 28) {
        restScrollOffsetYRef.current = y;
      }
      lastScrollYRef.current = y;
      scrollDeltaRef.current = 0;
    },
    [embedded, frostedHeaderInset, useFrostedIosHeader],
  );

  const handleTopicScroll = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      const { contentOffset, contentSize, layoutMeasurement } = event.nativeEvent;
      const y = contentOffset.y;
      const expectedRestY = !embedded && useFrostedIosHeader ? -frostedHeaderInset : 0;
      const restY = (!embedded ? restScrollOffsetYRef.current : null) ?? expectedRestY;
      const topInset = Math.max(0, -restY);
      const scrolledY = y - restY;
      recordReadingAtYRef.current?.(Math.max(0, scrolledY));

      // 1. 底部评论胶囊拉伸/收起：忽略顶部与底部的橡皮筋回弹越界，向上滑阅读正文/评论时拉长成「写评论...」，回顶或大幅下滑时收为圆钮
      const maxScrollableSpan = Math.max(
        0,
        contentSize.height + topInset - layoutMeasurement.height + insets.bottom,
      );
      if (contentSize.height + topInset <= layoutMeasurement.height + 24) {
        replyScrollAnchorYRef.current = 0;
        updateReplyBarExpanded(false);
      } else {
        const clampedScrolledY = Math.min(Math.max(0, scrolledY), maxScrollableSpan);
        if (clampedScrolledY <= 24) {
          replyScrollAnchorYRef.current = clampedScrolledY;
          updateReplyBarExpanded(false);
        } else if (replyScrollAnchorYRef.current === null) {
          replyScrollAnchorYRef.current = clampedScrolledY;
        } else {
          const replyDelta = clampedScrolledY - replyScrollAnchorYRef.current;
          if (!replyBarExpandedRef.current) {
            if (replyDelta >= 32) {
              replyScrollAnchorYRef.current = clampedScrolledY;
              updateReplyBarExpanded(true);
            } else if (replyDelta < 0) {
              replyScrollAnchorYRef.current = clampedScrolledY;
            }
          } else {
            if (replyDelta <= -56) {
              replyScrollAnchorYRef.current = clampedScrolledY;
              updateReplyBarExpanded(false);
            } else if (replyDelta > 0) {
              replyScrollAnchorYRef.current = clampedScrolledY;
            }
          }
        }
      }

      if (embedded) return;

      if (contentSize.height + topInset <= layoutMeasurement.height + 24) {
        isScrolledPastTopRef.current = false;
        headerTitleModeStore.setShowTopicTitle(false);
        setHeaderTitleHidden(false);
        syncHeaderBackdropVisibility();
        lastScrollYRef.current = y;
        scrollDeltaRef.current = 0;
        return;
      }

      if (scrolledY <= HEADER_BACKDROP_HIDE_OFFSET) {
        isScrolledPastTopRef.current = false;
      } else if (scrolledY >= HEADER_BACKDROP_SHOW_OFFSET) {
        isScrolledPastTopRef.current = true;
      }
      syncHeaderBackdropVisibility();

      const titleSwitchOffset = Math.max(
        HEADER_HIDE_OFFSET,
        topicTitleBottomYRef.current ?? DEFAULT_TOPIC_TITLE_BOTTOM_OFFSET,
      );
      if (
        !hasTopicTitleRef.current ||
        scrolledY <= titleSwitchOffset - HEADER_TITLE_SWITCH_HYSTERESIS
      ) {
        headerTitleModeStore.setShowTopicTitle(false);
      } else if (scrolledY >= titleSwitchOffset) {
        headerTitleModeStore.setShowTopicTitle(true);
      }

      if (scrolledY <= HEADER_SHOW_TOP_OFFSET) {
        headerTitleModeStore.setShowTopicTitle(false);
        setHeaderTitleHidden(false);
        syncHeaderBackdropVisibility();
        lastScrollYRef.current = y;
        scrollDeltaRef.current = 0;
        return;
      }

      const prevY = lastScrollYRef.current;
      lastScrollYRef.current = y;
      if (prevY === null) return;

      const dy = y - prevY;
      if (Math.abs(dy) < 0.5) return;

      const maxRestingOffsetY = Math.max(
        restY,
        contentSize.height - layoutMeasurement.height + insets.bottom,
      );
      if (dy < 0 && y > maxRestingOffsetY) {
        scrollDeltaRef.current = 0;
        return;
      }

      if ((dy > 0 && scrollDeltaRef.current < 0) || (dy < 0 && scrollDeltaRef.current > 0)) {
        scrollDeltaRef.current = dy;
      } else {
        scrollDeltaRef.current += dy;
      }

      if (
        !isHeaderTitleHiddenRef.current &&
        scrolledY > HEADER_HIDE_OFFSET &&
        scrollDeltaRef.current > HEADER_HIDE_DELTA
      ) {
        setHeaderTitleHidden(true);
        scrollDeltaRef.current = 0;
      } else if (isHeaderTitleHiddenRef.current && scrollDeltaRef.current < -HEADER_SHOW_DELTA) {
        setHeaderTitleHidden(false);
        scrollDeltaRef.current = 0;
      }
    },
    [
      embedded,
      headerTitleModeStore,
      insets.bottom,
      insets.top,
      setHeaderTitleHidden,
      syncHeaderBackdropVisibility,
      updateReplyBarExpanded,
      useFrostedIosHeader,
    ],
  );

  const handleTopicScrollToTop = useCallback(() => {
    replyScrollAnchorYRef.current = 0;
    updateReplyBarExpanded(false);
    if (embedded) return;
    scrollDeltaRef.current = 0;
    isScrolledPastTopRef.current = false;
    headerTitleModeStore.setShowTopicTitle(false);
    setHeaderTitleHidden(false);
    syncHeaderBackdropVisibility();
  }, [
    embedded,
    headerTitleModeStore,
    setHeaderTitleHidden,
    syncHeaderBackdropVisibility,
    updateReplyBarExpanded,
  ]);

  const headerTitleText = topic?.node?.title || '主题详情';
  const topicTitleText = topic?.title;
  const renderHeaderTitle = useCallback(
    () => (
      <TopicHeaderTitle
        nodeTitle={headerTitleText}
        topicTitle={topicTitleText}
        color={colors.textPrimary}
        visibility={headerTitleVisibility}
        modeStore={headerTitleModeStore}
      />
    ),
    [
      colors.textPrimary,
      headerTitleModeStore,
      headerTitleText,
      headerTitleVisibility,
      topicTitleText,
    ],
  );

  const isCollected = Boolean(actionState?.isCollected);
  const isTopicUpvoted = Boolean(actionState?.isUpvoted ?? topic?.isLiked);
  const isTopicChickenLegged = Boolean(actionState?.isChickenLegged ?? topic?.isChickenLegged);
  const isTopicThanked = isTopicUpvoted || isTopicChickenLegged || Boolean(actionState?.isThanked);
  const isTopicFullyThanked = isTopicUpvoted && isTopicChickenLegged;
  const thankedReplySet = useMemo(
    () => new Set(actionState?.thankedReplyIds ?? []),
    [actionState?.thankedReplyIds],
  );
  const upvotedReplySet = useMemo(
    () => new Set(actionState?.upvotedReplyIds ?? []),
    [actionState?.upvotedReplyIds],
  );
  const chickenLeggedReplySet = useMemo(
    () => new Set(actionState?.chickenLeggedReplyIds ?? []),
    [actionState?.chickenLeggedReplyIds],
  );

  const replies = useMemo<Reply[]>(() => {
    const rawPages = repliesData?.pages ?? [];
    if (rawPages.length === 0) return [];
    const out: Reply[] = [];
    const seenPinnedIds = new Set<number>();
    const seenRegularIds = new Set<number>();
    for (const page of rawPages) {
      for (const item of page.items) {
        if (isReplyHidden(item.id) || isUserBlocked(item.member.username)) continue;
        if (item.isPinnedCopy) {
          if (seenPinnedIds.has(item.id)) continue;
          seenPinnedIds.add(item.id);
        } else {
          if (seenRegularIds.has(item.id)) continue;
          seenRegularIds.add(item.id);
        }
        out.push(item);
      }
    }
    return out;
  }, [repliesData, isReplyHidden, isUserBlocked]);

  const opUsername = topic?.member?.username;
  // 只看楼主或按最新倒序浏览时统一按平铺显示：引用 / 树状依赖正序完整列表下标
  const effectiveDisplayMode: ReplyDisplayMode =
    opOnly || replySortOrder === 'latest' ? 'flat' : replyDisplayMode;

  const visibleReplies = useMemo<Reply[]>(() => {
    const base = !opOnly
      ? replies
      : (() => {
          const opLower = opUsername?.toLowerCase();
          return replies.filter(
            (item) =>
              Boolean(item.isPoster) ||
              Boolean(opLower && item.member.username.toLowerCase() === opLower),
          );
        })();
    if (replySortOrder !== 'latest') {
      return base;
    }
    const pinned = base.filter((r) => r.isPinnedCopy);
    const regular = base
      .filter((r) => !r.isPinnedCopy)
      .slice()
      .sort((a, b) => (b.floor ?? 0) - (a.floor ?? 0));
    return [...pinned, ...regular];
  }, [opOnly, opUsername, replies, replySortOrder]);

  const quotedRepliesMap = useMemo(
    () =>
      effectiveDisplayMode === 'quote'
        ? buildReplyQuotesMap(replies, topic?.member?.username)
        : null,
    [effectiveDisplayMode, replies, topic?.member?.username],
  );

  const threadBundle = useMemo(() => {
    if (effectiveDisplayMode !== 'thread') return null;
    const regularIds = new Set<number>();
    for (const r of replies) {
      if (!r.isPinnedCopy) regularIds.add(r.id);
    }
    const dedupedForThread = replies.filter((r) => !r.isPinnedCopy || !regularIds.has(r.id));
    return buildReplyThreadRows(dedupedForThread, topic?.member?.username, collapsedThreadIds);
  }, [effectiveDisplayMode, replies, topic?.member?.username, collapsedThreadIds]);

  const displayRows = useMemo<DisplayRow[]>(() => {
    const usedKeys = new Set<string>();
    const makeUniqueKey = (r: Reply, floor: number, idx: number): string => {
      const base = `${effectiveDisplayMode}-${r.isPinnedCopy ? 'pin' : 'r'}-${r.id}`;
      const key = usedKeys.has(base) ? `${base}-f${floor}-${idx}` : base;
      usedKeys.add(key);
      return key;
    };
    if (effectiveDisplayMode === 'thread' && threadBundle) {
      return threadBundle.rows.map((r, idx) => ({
        rowKey: makeUniqueKey(r.reply, r.floor, idx),
        reply: r.reply,
        floor: r.floor,
        threadRow: r,
      }));
    }
    return visibleReplies.map((r, idx) => {
      const floor = r.floor ?? idx + 1;
      return {
        rowKey: makeUniqueKey(r, floor, idx),
        reply: r,
        floor,
      };
    });
  }, [visibleReplies, effectiveDisplayMode, threadBundle]);

  const handleToggleThreadCollapse = useCallback((replyId: number) => {
    setCollapsedThreadIds((prev) => {
      const next = new Set(prev);
      if (next.has(replyId)) {
        next.delete(replyId);
      } else {
        next.add(replyId);
      }
      return next;
    });
  }, []);

  const listExtraData = useMemo(
    () => ({
      actionState,
      replyDisplayMode: effectiveDisplayMode,
      highlightedReplyId,
      quotedRepliesMap,
      collapsedThreadIds,
      currentUsername: webSession?.username,
    }),
    [
      actionState,
      effectiveDisplayMode,
      highlightedReplyId,
      quotedRepliesMap,
      collapsedThreadIds,
      webSession?.username,
    ],
  );

  const handleSelectReplyMode = useCallback(
    (nextMode: ReplyDisplayMode) => {
      if (nextMode === replyDisplayMode) return;
      setReplyDisplayMode(nextMode);
    },
    [replyDisplayMode, setReplyDisplayMode],
  );

  // MARK: 跳到楼层 / 恢复阅读位置 / 只看楼主 / 帖内查找（逻辑在 topic-detail/ 下的 hooks 中）
  // LegendList 在 iOS contentInsetAdjustmentBehavior="automatic" 下已自动扣除了导航栏安全区 leadingInset，
  // 这里只留 8pt 的顶部呼吸间距，避免重复扣除导航栏高度导致定位偏高一楼。
  const handleJumpToPage = useCallback((targetPage: number) => {
    const safePage = Math.max(1, Math.floor(targetPage));
    setAnchorPage((curr) => (curr === safePage ? curr : safePage));
  }, []);

  const handleToggleOpOnly = useCallback(() => {
    if (!opOnly && anchorPage !== 1) {
      setAnchorPage(1);
    }
    toggleOpOnly();
  }, [anchorPage, opOnly, toggleOpOnly]);

  const jumpTopOffset = embedded ? 12 : 8;
  const {
    requestJumpToFloor,
    handlePromptJumpToFloor,
    pendingJumpRef,
    settled,
    activeJump,
    cancelJump,
    clearSnapTimers,
  } = useFloorJump({
    topicId,
    listRef,
    displayRows,
    hasNextPage: Boolean(hasNextPage),
    hasPreviousPage: Boolean(hasPreviousPage),
    isFetchingNextPage,
    isFetchingPreviousPage,
    isLoadingReplies: isLoadingReplies || isRefetchingReplies,
    firstLoadedPage,
    lastLoadedPage,
    totalPages: topic?.totalPages,
    commentsPerPage: topic?.commentsPerPage,
    repliesError,
    fetchNextPage,
    fetchPreviousPage,
    onJumpToPage: handleJumpToPage,
    opOnly,
    topOffset: jumpTopOffset,
    flashHighlightReply,
    promptFloor,
  });

  const { capped: opOnlyCapped, loadMore: loadMoreOpOnly } = useOpOnlyAutoLoad({
    topicId,
    opOnly,
    rowCount: displayRows.length,
    hasNextPage: Boolean(hasNextPage),
    isFetchingNextPage,
    hasError: Boolean(repliesError),
    fetchNextPage,
  });

  const displayFloors = useMemo(() => displayRows.map((row) => row.floor), [displayRows]);
  const displayPinnedMask = useMemo(
    () => displayRows.map((row) => Boolean(row.reply.isPinnedCopy)),
    [displayRows],
  );
  const regularDisplayFloors = useMemo(
    () => displayRows.filter((row) => !row.reply.isPinnedCopy).map((row) => row.floor),
    [displayRows],
  );
  const topicReady =
    Boolean(topic) && !isTopicPreview && topic?.id === topicId && !isTopicModerated;
  const headerReady = headerMeasuredTopicId === topicId;
  const {
    restoreFloor,
    jumpToRestoreFloor,
    dismissRestore,
    recordAtScrolledY,
    handleViewableItemsChanged,
  } = useReadingPosition({
    accountKey,
    topicId,
    ready: topicReady && !isLatestSort,
    headerReady,
    headerHeightRef,
    hasFirstReplies: replies.length > 0,
    floors: displayFloors,
    pinnedMask: displayPinnedMask,
    hasPreviousPage: Boolean(hasPreviousPage),
    hasNextPage: Boolean(hasNextPage),
    pendingJumpRef,
    requestJumpToFloor,
    settled,
    skipRestore: Boolean(initialFloor),
    listRef,
  });

  useEffect(() => {
    recordReadingAtYRef.current = recordAtScrolledY;
    cancelJumpSnapRef.current = clearSnapTimers;
  }, [clearSnapTimers, recordAtScrolledY]);

  useInitialFloorJump({
    topicId,
    initialFloor,
    ready: topicReady && replies.length > 0 && headerReady,
    requestJumpToFloor,
  });

  // 再进帖子直达新回复：分界线 + 「有 N 条新回复」
  const reading = useReadingProgress({
    accountKey,
    topicId,
    ready: topicReady,
    opOnly,
    totalReplies: topic?.replies ?? 0,
    floors: regularDisplayFloors,
    requestJumpToFloor,
    onViewableItemsChanged: handleViewableItemsChanged,
  });
  const listExtra = useMemo(
    () => ({ base: listExtraData, divider: reading.divider }),
    [listExtraData, reading.divider],
  );

  const {
    findState,
    findMatches,
    activeFindMatch,
    goToFindMatch,
    handleOpenFind,
    closeFind,
    handleShowOutline,
  } = useInTopicFind({
    topicId,
    topic,
    displayRows,
    hasNextPage: Boolean(hasNextPage),
    promptText,
    requestJumpToFloor,
  });

  const readingMenuOptions = useMemo(
    () => [
      { label: '跳到楼层…', onPress: handlePromptJumpToFloor },
      { label: '帖内查找…', onPress: handleOpenFind },
      { label: '目录', onPress: handleShowOutline },
      { label: opOnly ? '显示全部回复' : '只看楼主', onPress: handleToggleOpOnly },
    ],
    [handleOpenFind, handlePromptJumpToFloor, handleShowOutline, handleToggleOpOnly, opOnly],
  );

  const hasBody = Boolean(topic?.content?.trim() || topic?.contentRendered?.trim());

  const handleOpenComposer = useCallback(() => {
    if (!hasWebSession) {
      promptWebLoginForAction('发表回复');
      return;
    }
    setComposerOpen(true);
  }, [hasWebSession]);

  const handleReplyToUser = useCallback(
    (username: string, floor?: number) => {
      if (!hasWebSession) {
        promptWebLoginForAction('发表回复');
        return;
      }
      composerRef.current?.replyToUser(username, floor, topic?.commentsPerPage ?? 10);
      if (!composerOpen) {
        setComposerOpen(true);
      } else {
        composerRef.current?.focus();
      }
    },
    [composerOpen, hasWebSession, topic?.commentsPerPage],
  );

  const {
    topicMenu,
    topicAuthorName,
    isSelfTopicAuthor,
    handleOpenEditReply,
    handleOpenEditTopic,
    handleSubmitEdit,
    handleTopicMore,
    handleShareTopic,
    handleCopyTopicLink,
    handleOpenTopicInBrowser,
    handleHideCurrentTopic,
    handleReportTopicWithReason,
    handleBlockTopicAuthor,
    handleReplyMore,
    handleCopyReplyContent,
    handleReportReplyWithReason,
    handleBlockReplyAuthor,
    handleToggleFavorite,
    handleThankTopic,
    handleThankReply,
  } = useTopicActions({
    topicId,
    topic,
    actionState,
    colors,
    hasWebSession,
    webSession,
    editTarget,
    setEditTarget,
    isCollected,
    isTopicThanked,
    isTopicUpvoted,
    isTopicChickenLegged,
    thankedReplySet,
    upvotedReplySet,
    chickenLeggedReplySet,
    isSelfReply,
    handleLeaveTopic,
    handleReplyToUser,
    refetchTopic,
    refetchReplies,
    hideTopic,
    hideReply,
    blockUser,
    editTopicMutation,
    editReplyMutation,
    toggleFavoriteMutation,
    thankTopicMutation,
    thankReplyMutation,
    readingMenuOptions,
  });

  useEffect(() => {
    const pending = pendingReplyJumpRef.current;
    if (!pending || pending.topicId !== topicId) return;
    if (isRefetchingReplies) return;
    if (opOnly && !isSelfTopic) return;
    if (displayRows.length === 0 && !hasNextPage) return;
    pendingReplyJumpRef.current = null;
    requestJumpToFloor(pending.floor, 'reply');
  }, [
    displayRows.length,
    hasNextPage,
    isRefetchingReplies,
    isSelfTopic,
    opOnly,
    replyJumpTick,
    requestJumpToFloor,
    topicId,
  ]);

  const submitReplyNow = async (trimmed: string) => {
    if (submittingReplyRef.current || createReplyMutation.isPending) return;
    submittingReplyRef.current = true;
    const targetTopicId = topicId;
    const prevLoadedMaxFloor = replies.reduce((max, r) => Math.max(max, r.floor ?? 0), 0);
    const prevKnownReplies = Math.max(topic?.replies ?? 0, prevLoadedMaxFloor, replies.length);
    try {
      const createdReply = await createReplyMutation.mutateAsync(trimmed);
      composerRef.current?.clearAfterSubmit();
      setComposerOpen(false);
      if (opOnly && !isSelfTopic) {
        toggleOpOnly();
      }
      toastSuccess('回复已发布', {
        iosIcon: 'bubble.left.fill',
        iosIconColor: colors.brand,
      });

      void (async () => {
        const topicRes = await refetchTopic().catch(() => null);
        if (activeTopicIdRef.current !== targetTopicId) return;
        const freshTotalReplies =
          topicRes && typeof topicRes.data?.replies === 'number' ? topicRes.data.replies : 0;
        const targetFloor = Math.max(
          createdReply.floor ?? 0,
          freshTotalReplies,
          prevKnownReplies + 1,
        );
        const latestTopic = topicRes?.data ?? topic;
        void autoTrackTopicDrawsOnReply(targetTopicId, {
          content: latestTopic?.content,
          contentRendered: latestTopic?.contentRendered,
          topicTitle: latestTopic?.title,
          authorUsername: latestTopic?.member?.username,
          myReplyFloor: targetFloor,
        }).then((trackedRes) => {
          if (trackedRes.newlyTracked > 0) {
            toastSuccess('已自动加入开奖提醒', {
              message: `已记录你的参与楼层 #${targetFloor}，开奖后将自动核验并提醒你`,
              iosIcon: 'gift.fill',
            });
          }
        });
        pendingReplyJumpRef.current = { topicId: targetTopicId, floor: targetFloor };
        setReplyJumpTick((tick) => tick + 1);
      })();
    } catch (err) {
      if (
        err instanceof NodeSeekApiError &&
        (err.code === 'CHALLENGE_REQUIRED' || err.code === 'UNAUTHORIZED')
      ) {
        Alert.alert('需要验证登录态', err.message, [
          { text: '取消', style: 'cancel' },
          { text: '前往验证', onPress: () => router.push('/web-signin') },
        ]);
      } else {
        toastError('回复失败', err instanceof Error ? err.message : '请稍后重试');
      }
    } finally {
      submittingReplyRef.current = false;
    }
  };

  const handleSubmitReply = async (trimmed: string) => {
    if (submittingReplyRef.current || createReplyMutation.isPending) return;
    if (!trimmed) return;
    if (!hasWebSession) {
      promptWebLoginForAction('发表回复');
      return;
    }

    if (!eulaAccepted) {
      promptEulaConsent(
        () => {
          void acceptEula().then(() => submitReplyNow(trimmed));
        },
        () => {
          router.push({ pathname: '/legal', params: { tab: 'terms' } });
        },
      );
      return;
    }

    await submitReplyNow(trimmed);
  };

  const handleOpenMember = (username?: string) => {
    if (!username) return;
    router.push({ pathname: '/member/[username]', params: { username } });
  };

  const handleToggleReplySort = useCallback(() => {
    const next: ReplySortOrder = replySortOrder === 'latest' ? 'default' : 'latest';
    setLocalSortOverride(null);
    setPreferredReplySortOrder(next);
    invalidatePostPageCache(topicId);
    if (next === 'latest' && topic) {
      const perPage = topic.commentsPerPage || 10;
      const lastPage = Math.max(
        1,
        topic.totalPages ?? 1,
        Math.ceil((topic.replies || 0) / perPage),
      );
      if (anchorPage === lastPage) {
        void refetchTopic();
        void refetchReplies();
      } else {
        setAnchorPage(lastPage);
        void refetchTopic();
      }
    } else if (next === 'default') {
      if (anchorPage === 1) {
        void refetchReplies();
      } else {
        setAnchorPage(1);
      }
    }
  }, [
    anchorPage,
    refetchReplies,
    refetchTopic,
    replySortOrder,
    setPreferredReplySortOrder,
    topic,
    topicId,
  ]);

  // 「最新」倒序模式下：
  // 1) 若服务端在这期间刚产生更新的一页（hasNextPage 为 true），自动追到真正的最后一页；
  // 2) 若最后一页只有寥寥 1~4 条新回复，自动补拉前一页，避免只显示两三条导致列表过短。
  useEffect(() => {
    if (!isLatestSort) return;
    if (isLoadingReplies || isRefetchingReplies || repliesError) return;
    if (hasNextPage && !isFetchingNextPage) {
      void fetchNextPage({ cancelRefetch: false });
      return;
    }
    if (
      !hasNextPage &&
      regularDisplayFloors.length > 0 &&
      regularDisplayFloors.length < 5 &&
      hasPreviousPage &&
      !isFetchingPreviousPage
    ) {
      void fetchPreviousPage({ cancelRefetch: false });
    }
  }, [
    fetchNextPage,
    fetchPreviousPage,
    hasNextPage,
    hasPreviousPage,
    isFetchingNextPage,
    isFetchingPreviousPage,
    isLatestSort,
    isLoadingReplies,
    isRefetchingReplies,
    regularDisplayFloors.length,
    repliesError,
  ]);

  const displayTopic = useMemo(() => {
    if (!topic) return topic;
    const maxLoadedFloor = replies.reduce(
      (max, r) => (!r.isPinnedCopy && (r.floor ?? 0) > max ? (r.floor ?? 0) : max),
      0,
    );
    if (maxLoadedFloor > topic.replies) {
      return { ...topic, replies: maxLoadedFloor };
    }
    return topic;
  }, [replies, topic]);

  const headerComponent = displayTopic ? (
    <View
      onLayout={(e) => {
        const h = e.nativeEvent.layout.height;
        if (h > 0) {
          headerHeightRef.current = h;
          if (headerMeasuredTopicId !== topicId) {
            setHeaderMeasuredTopicId(topicId);
          }
        }
      }}
    >
      <TopicHeader
        topic={displayTopic}
        colors={colors}
        typography={typography}
        isSelfTopic={isSelfTopic}
        hasBody={hasBody}
        isTopicPreview={isTopicPreview}
        isTopicPaused={isTopicPaused}
        useFrostedIosHeader={useFrostedIosHeader}
        replyDisplayMode={replyDisplayMode}
        replySortOrder={replySortOrder}
        onTitleLayout={embedded ? undefined : handleTopicTitleLayout}
        onOpenMember={handleOpenMember}
        onOpenEditTopic={handleOpenEditTopic}
        onSelectReplyMode={handleSelectReplyMode}
        onToggleReplySort={displayTopic.replies > 1 ? handleToggleReplySort : undefined}
      />
      {!isLatestSort &&
      Boolean(hasPreviousPage) &&
      firstLoadedPage > 1 &&
      displayRows.length > 0 ? (
        <View
          style={[
            styles.prevPageBar,
            { backgroundColor: colors.surface2, borderBottomColor: colors.divider },
          ]}
        >
          <Pressable
            disabled={isFetchingPreviousPage}
            onPress={() => {
              void Haptics.selectionAsync();
              void fetchPreviousPage({ cancelRefetch: false });
            }}
            accessibilityRole="button"
            accessibilityLabel={`加载第 ${firstLoadedPage - 1} 页前序回复`}
            style={({ pressed }) => [styles.prevPageMainBtn, pressed && { opacity: 0.72 }]}
          >
            {isFetchingPreviousPage ? (
              <ActivityIndicator size="small" color={colors.brand} />
            ) : (
              <Ionicons name="arrow-up-circle-outline" size={17} color={colors.brand} />
            )}
            <Text style={[typography.metadata, { color: colors.brand, fontWeight: '600' }]}>
              {isFetchingPreviousPage
                ? `正在加载第 ${firstLoadedPage - 1} 页...`
                : `加载上一页（第 ${firstLoadedPage - 1} 页）`}
            </Text>
          </Pressable>
          {firstLoadedPage > 2 ? (
            <Pressable
              onPress={() => {
                void Haptics.selectionAsync();
                setAnchorPage(1);
              }}
              accessibilityRole="button"
              accessibilityLabel="回到第 1 页查看 1 楼"
              style={({ pressed }) => [
                styles.prevPageFirstBtn,
                { backgroundColor: colors.card },
                pressed && { opacity: 0.72 },
              ]}
            >
              <Text
                style={[typography.metadata, { color: colors.textSecondary, fontWeight: '600' }]}
              >
                回到 1 楼
              </Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}
    </View>
  ) : null;

  const showInlineBottomBar = !isTopicModerated && (!isDuo || embedded || composerOpen);

  const mainBody = (
    <>
      {isTopicModerated ? (
        <EmptyState
          icon="eye-off-outline"
          title={isAuthorBlocked ? '已屏蔽该作者' : '已隐藏该主题'}
          description={
            isAuthorBlocked
              ? '你已屏蔽该主题作者，相关内容已从界面中隐藏。可在「设置 → 屏蔽管理」中取消屏蔽。'
              : '你已隐藏或举报该主题，相关内容已从界面中隐藏。可在「设置 → 屏蔽管理」中恢复显示。'
          }
          actionLabel={embedded && !onEmbeddedBack ? undefined : '返回'}
          onAction={embedded && !onEmbeddedBack ? undefined : handleLeaveTopic}
        />
      ) : isLoadingTopic && !topic ? (
        <EmptyState loading title="正在加载主题..." />
      ) : topicError && !topic && topicLoadErrorView ? (
        <EmptyState
          icon={topicLoadErrorView.icon}
          title={topicLoadErrorView.title}
          description={topicLoadErrorView.description}
          actionLabel={topicLoadErrorView.actionLabel}
          onAction={() => {
            if (topicLoadErrorView.primaryAction === 'verify') {
              openChallengeVerificationPage(`/post-${topicId}-1`);
            } else if (topicLoadErrorView.primaryAction === 'signin') {
              router.push('/web-signin');
            } else {
              invalidatePostPageCache(topicId);
              void refetchTopic();
            }
          }}
          secondaryActionLabel={topicLoadErrorView.secondaryActionLabel}
          onSecondaryAction={
            topicLoadErrorView.secondaryAction
              ? () => {
                  invalidatePostPageCache(topicId);
                  void refetchTopic();
                }
              : undefined
          }
        />
      ) : (
        <LegendList
          key={topicId}
          ref={listRef}
          style={styles.replyList}
          data={displayRows}
          extraData={listExtra}
          keyExtractor={(item) => item.rowKey}
          maintainVisibleContentPosition={
            effectiveDisplayMode === 'thread' || (!isLatestSort && Boolean(hasPreviousPage))
          }
          onViewableItemsChanged={reading.onViewableItemsChanged}
          viewabilityConfig={VIEWABILITY_CONFIG}
          estimatedItemSize={132}
          drawDistance={600}
          contentInsetAdjustmentBehavior={embedded ? 'never' : 'automatic'}
          keyboardDismissMode="interactive"
          keyboardShouldPersistTaps="handled"
          onScroll={handleTopicScroll}
          onScrollBeginDrag={handleTopicScrollBeginDrag}
          onScrollToTop={handleTopicScrollToTop}
          scrollEventThrottle={16}
          ListHeaderComponent={headerComponent}
          contentContainerStyle={[
            styles.listContent,
            useLiquidGlass && showInlineBottomBar
              ? { paddingBottom: Math.max(insets.bottom, spacing.md) + (composerOpen ? 120 : 76) }
              : null,
          ]}
          refreshControl={refreshControl}
          renderItem={({ item }) => (
            <>
              {!item.reply.isPinnedCopy && reading.divider?.dividerFloor === item.floor ? (
                <NewRepliesDivider colors={colors} count={reading.divider.count} />
              ) : null}
              <ReplyItem
                reply={item.reply}
                floor={item.floor}
                topicId={topicId}
                commentsPerPage={topic?.commentsPerPage}
                isOp={Boolean(
                  topic?.member?.username && item.reply.member.username === topic.member.username,
                )}
                isThanked={
                  Boolean(item.reply.thanked) ||
                  thankedReplySet.has(item.reply.id) ||
                  upvotedReplySet.has(item.reply.id) ||
                  chickenLeggedReplySet.has(item.reply.id)
                }
                isUpvoted={Boolean(item.reply.isLiked) || upvotedReplySet.has(item.reply.id)}
                isChickenLegged={
                  Boolean(item.reply.isChickenLegged) || chickenLeggedReplySet.has(item.reply.id)
                }
                thanksCount={Math.max(
                  item.reply.thanks ?? 0,
                  actionState?.replyThanksMap?.[item.reply.id] ?? 0,
                )}
                quotedReplies={quotedRepliesMap?.get(item.reply.id)}
                threadRow={item.threadRow}
                onToggleThreadCollapse={handleToggleThreadCollapse}
                isHighlighted={highlightedReplyId === item.reply.id}
                onPressQuotedReply={handlePressQuotedReply}
                onReplyToUser={handleReplyToUser}
                onThankReply={handleThankReply}
                canEdit={isSelfReply(item.reply) && !topic?.isLocked}
                isSelf={isSelfReply(item.reply)}
                onEditReply={handleOpenEditReply}
                onPressMember={handleOpenMember}
                onMore={handleReplyMore}
                onCopyReply={handleCopyReplyContent}
                onReportReply={handleReportReplyWithReason}
                onBlockAuthor={handleBlockReplyAuthor}
                onLongPress={handleReplyMore}
              />
            </>
          )}
          onEndReached={() => {
            if (opOnlyCapped) return; // 只看楼主：自动加载额度用完，等用户点「继续加载楼主回复」
            if (isLatestSort) {
              if (hasNextPage && !isFetchingNextPage && !isRefetchingReplies && !repliesError) {
                void fetchNextPage({ cancelRefetch: false });
              } else if (
                hasPreviousPage &&
                !isFetchingPreviousPage &&
                !isRefetchingReplies &&
                !repliesError
              ) {
                void fetchPreviousPage({ cancelRefetch: false });
              }
              return;
            }
            if (hasNextPage && !isFetchingNextPage && !isRefetchingReplies && !repliesError) {
              void fetchNextPage({ cancelRefetch: false });
            }
          }}
          onEndReachedThreshold={1}
          ListEmptyComponent={
            isLoadingReplies ? (
              <EmptyState
                loading
                title={anchorPage > 1 ? `正在跳转到第 ${anchorPage} 页...` : '正在加载回复...'}
              />
            ) : repliesError ? (
              <EmptyState
                icon="cloud-offline-outline"
                title="加载回复失败"
                description={repliesError instanceof Error ? repliesError.message : '请稍后重试'}
                actionLabel={isChallengeRequiredError(repliesError) ? '打开网页完成验证' : '重试'}
                onAction={
                  isChallengeRequiredError(repliesError)
                    ? () => openChallengeVerificationPage(`/post-${topicId}-${anchorPage}`)
                    : () => void refetchReplies()
                }
                secondaryActionLabel={isChallengeRequiredError(repliesError) ? '重试' : undefined}
                onSecondaryAction={
                  isChallengeRequiredError(repliesError) ? () => void refetchReplies() : undefined
                }
              />
            ) : opOnly && replies.length > 0 ? (
              opOnlyCapped ? (
                <EmptyState
                  icon="person-outline"
                  title="已加载的回复里还没有楼主的"
                  description="后面还有更多回复"
                  actionLabel="继续加载楼主回复"
                  onAction={loadMoreOpOnly}
                />
              ) : hasNextPage ? (
                <EmptyState loading title="正在查找楼主的回复..." />
              ) : (
                <EmptyState
                  icon="person-outline"
                  title="楼主没有回复"
                  actionLabel="显示全部回复"
                  onAction={handleToggleOpOnly}
                />
              )
            ) : (
              <EmptyState icon="chatbubble-outline" title="暂无回复" description="来抢占沙发吧" />
            )
          }
          ListFooterComponent={
            <ListFooter
              isLoadingMore={footerLoadingMore}
              hasMore={footerHasMore}
              hasItems={displayRows.length > 0}
              endLabel={opOnly ? '已加载楼主的全部回复' : '已加载全部回复'}
              actionLabel={
                showNextPageReplyError && displayRows.length > 0
                  ? isChallengeRequiredError(repliesError)
                    ? '需要安全验证，点击完成验证'
                    : '加载更多回复失败，轻点重试'
                  : opOnlyCapped
                    ? '继续加载楼主回复'
                    : undefined
              }
              onAction={
                showNextPageReplyError && displayRows.length > 0
                  ? isChallengeRequiredError(repliesError)
                    ? () =>
                        openChallengeVerificationPage(
                          `/post-${topicId}-${isLatestSort ? Math.max(1, firstLoadedPage - 1) : lastLoadedPage + 1}`,
                        )
                    : () =>
                        void (isLatestSort && !hasNextPage
                          ? fetchPreviousPage({ cancelRefetch: false })
                          : fetchNextPage({ cancelRefetch: false }))
                  : opOnlyCapped
                    ? loadMoreOpOnly
                    : undefined
              }
            />
          }
        />
      )}

      <ReadingBanners
        colors={colors}
        bottomOffset={bottomSafeInset + 72}
        hidden={Boolean(findState) || composerOpen}
        restoreFloor={restoreFloor}
        activeJump={activeJump}
        loadedPages={isLoadingReplies && anchorPage > 1 ? anchorPage - 1 : lastLoadedPage}
        newReplies={reading.newReplies}
        onRestore={jumpToRestoreFloor}
        onDismissRestore={dismissRestore}
        onCancelJump={cancelJump}
      />

      {findState && !composerOpen ? (
        <TopicFindBar
          colors={colors}
          query={findState.query}
          index={findState.index}
          total={findMatches.length}
          floor={activeFindMatch?.floor}
          excerpt={activeFindMatch?.excerpt}
          hasMorePages={Boolean(hasNextPage)}
          isLoadingMore={isFetchingNextPage}
          bottomOffset={bottomSafeInset + 72}
          onPrev={() => goToFindMatch(findState.index - 1)}
          onNext={() => goToFindMatch(findState.index + 1)}
          onEdit={handleOpenFind}
          onLoadMore={() => void fetchNextPage({ cancelRefetch: false })}
          onClose={closeFind}
        />
      ) : null}

      {/* Bottom action / reply bar: owns reply typing state so typing never re-renders the reply list */}
      {!isTopicModerated ? (
        <TopicComposerBar
          ref={composerRef}
          visible={showInlineBottomBar}
          accountKey={accountKey}
          topicId={topicId}
          colors={colors}
          useLiquidGlass={useLiquidGlass}
          glassColorScheme={glassColorScheme}
          composerOpen={composerOpen}
          replyBarExpanded={replyBarExpanded}
          replies={replies}
          opUsername={opUsername}
          hasMoreReplies={Boolean(hasNextPage)}
          isLoadingMoreReplies={isFetchingNextPage}
          onLoadMoreReplies={() => void fetchNextPage({ cancelRefetch: false })}
          isSubmittingReply={createReplyMutation.isPending}
          isCollected={isCollected}
          isTogglingFavorite={toggleFavoriteMutation.isPending}
          isTopicThanked={isTopicThanked}
          isTopicFullyThanked={isTopicFullyThanked}
          isThankingTopic={thankTopicMutation.isPending}
          bottomSafeInset={bottomSafeInset}
          onHasDraftChange={setHasReplyDraft}
          onRequestCloseComposer={() => setComposerOpen(false)}
          onOpenComposer={handleOpenComposer}
          onSubmitReply={(trimmed) => void handleSubmitReply(trimmed)}
          onToggleFavorite={() => void handleToggleFavorite()}
          onThankTopic={handleThankTopic}
        />
      ) : null}
      <RefreshFeedbackPill
        refreshing={refreshing}
        feedback={feedback}
        onHidden={clearFeedback}
        topOffset={useFrostedIosHeader ? frostedHeaderInset + spacing.sm : spacing.sm}
      />
      <EditContentModal
        target={editTarget}
        submitting={editReplyMutation.isPending || editTopicMutation.isPending}
        onClose={() => setEditTarget(null)}
        onSubmit={(payload) => void handleSubmitEdit(payload)}
      />
      {topicMenu}
      {floorPromptElement}
    </>
  );

  if (embedded) {
    return (
      <View style={[styles.embeddedRoot, { backgroundColor: colors.canvas }]}>
        <TopicEmbeddedHeader
          topicId={topicId}
          title={topic?.node?.title || '主题详情'}
          colors={colors}
          typography={typography}
          isTopicModerated={isTopicModerated}
          onEmbeddedBack={onEmbeddedBack}
          embeddedBackLabel={embeddedBackLabel}
          onTopicMore={handleTopicMore}
        />
        <View style={styles.embeddedBody}>{mainBody}</View>
      </View>
    );
  }

  return (
    <SafeScreen>
      <Stack.Screen
        options={{
          title: headerTitleText,
          headerTitle: renderHeaderTitle,
          ...(useFrostedIosHeader
            ? {
                headerTransparent: true,
                headerStyle: { backgroundColor: 'transparent' },
                headerShadowVisible: false,
                scrollEdgeEffects: { top: 'hidden' },
              }
            : {}),
        }}
      />
      <TopicToolbars
        colors={colors}
        isTopicModerated={isTopicModerated}
        isDuo={isDuo}
        composerOpen={composerOpen}
        isCollected={isCollected}
        isTogglingFavorite={toggleFavoriteMutation.isPending}
        isTopicThanked={isTopicThanked}
        isTopicFullyThanked={isTopicFullyThanked}
        isThankingTopic={thankTopicMutation.isPending}
        canEditTopic={Boolean(isSelfTopicAuthor && topic && !topic.isLocked)}
        topicAuthorName={topicAuthorName}
        isSelfTopicAuthor={isSelfTopicAuthor}
        onTopicMore={handleTopicMore}
        onEditTopic={handleOpenEditTopic}
        onShareTopic={handleShareTopic}
        onCopyTopicLink={handleCopyTopicLink}
        onOpenTopicInBrowser={handleOpenTopicInBrowser}
        onHideTopic={handleHideCurrentTopic}
        onReportTopic={handleReportTopicWithReason}
        onBlockTopicAuthor={handleBlockTopicAuthor}
        onOpenComposer={handleOpenComposer}
        onToggleFavorite={() => void handleToggleFavorite()}
        onThankTopic={handleThankTopic}
        isOpOnly={opOnly}
        hasReplyDraft={hasReplyDraft}
        onJumpToFloor={handlePromptJumpToFloor}
        onToggleOpOnly={toggleOpOnly}
        onFind={handleOpenFind}
        onShowOutline={handleShowOutline}
        onOpenLuckyGenerator={() =>
          router.push({
            pathname: '/lucky-assistant',
            params: {
              tab: 'create',
              postId: String(topicId),
              ...(topic?.title ? { title: topic.title } : {}),
            },
          })
        }
      />
      {mainBody}
      {useFrostedIosHeader ? (
        <TopicHeaderBackdrop
          visibility={headerBackdropVisibility}
          isDark={colors.isDark}
          surfaceColor={colors.card}
          height={frostedHeaderInset + HEADER_BACKDROP_FEATHER_TAIL}
        />
      ) : null}
    </SafeScreen>
  );
}
