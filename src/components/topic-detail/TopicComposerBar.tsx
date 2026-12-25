import Ionicons from '@react-native-vector-icons/ionicons';
import { GlassContainer, GlassView } from 'expo-glass-effect';
import * as Haptics from 'expo-haptics';
import React, {
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  AccessibilityInfo,
  ActivityIndicator,
  Alert,
  Keyboard,
  Platform,
  Pressable,
  Text,
  TextInput,
  useWindowDimensions,
  View,
  type LayoutChangeEvent,
} from 'react-native';
import Animated, {
  useAnimatedKeyboard,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withSpring,
  withTiming,
} from 'react-native-reanimated';

import { ENABLE_IMAGE_UPLOAD, type Reply } from '@/api';
import { Base64EncodeModal } from '@/components/Base64EncodeModal';
import { DrumstickIcon } from '@/components/DrumstickIcon';
import {
  NODESEEK_STICKER_PANEL_BODY_HEIGHT,
  NodeSeekStickerPanel,
} from '@/components/NodeSeekStickerPanel';
import { ReplyMentionModal } from '@/components/ReplyMentionModal';
import { useNodeImageUpload } from '@/hooks/useNodeImageUpload';
import {
  clearReplyDraft,
  loadReplyDraft,
  saveReplyDraft,
  useDebouncedDraftSave,
} from '@/store/drafts';
import type { AppColors } from '@/theme/tokens';
import {
  insertNodeSeekStickerToken,
  type NodeSeekStickerItem,
  type TextSelectionRange,
} from '@/utils/nodeseekStickers';
import {
  applyReplyInputEdit,
  collectReplyMentionCandidates,
  deletedReplyMention,
  extractMentionedUsernames,
  extractRawMentionUsernames,
  formatReplyMentionSpacing,
  insertMentionsIntoText,
  removeReplyMention,
  replyMentionRanges,
  type ReplyMentionRange,
} from '@/utils/replyMentions';

import { styles } from './styles';

export interface TopicComposerBarHandle {
  replyToUser: (username: string, floor?: number, commentsPerPage?: number) => void;
  focus: () => void;
  clearAfterSubmit: () => void;
}

export interface TopicComposerBarProps {
  ref?: React.Ref<TopicComposerBarHandle>;
  visible?: boolean;
  accountKey: string;
  topicId: number;
  colors: AppColors;
  useLiquidGlass: boolean;
  glassColorScheme: 'light' | 'dark';
  composerOpen: boolean;
  /** 向上滑动阅读正文/评论时展开为「写评论...」长胶囊，回到顶部时收为圆形按钮 */
  replyBarExpanded?: boolean;
  replies?: readonly Reply[];
  opUsername?: string;
  hasMoreReplies?: boolean;
  isLoadingMoreReplies?: boolean;
  onLoadMoreReplies?: () => void;
  isSubmittingReply: boolean;
  isCollected: boolean;
  isTogglingFavorite: boolean;
  isTopicThanked: boolean;
  /** 点赞与加鸡腿两项都已完成时才禁用按钮 */
  isTopicFullyThanked?: boolean;
  isThankingTopic: boolean;
  bottomSafeInset: number;
  onHasDraftChange?: (hasDraft: boolean) => void;
  onRequestCloseComposer: () => void;
  onOpenComposer: () => void;
  onSubmitReply: (trimmedText: string) => void;
  onToggleFavorite: () => void;
  onThankTopic: () => void;
}

interface ComposerDraftState {
  text: string;
  usernames: readonly string[];
}

const EMPTY_DRAFT_STATE: ComposerDraftState = {
  text: '',
  usernames: [],
};

function mergeMentionUsernames(
  existing: readonly string[],
  added: readonly string[],
): readonly string[] {
  if (!added.length) return existing;
  const seen = new Set(existing.map((u) => u.toLowerCase()));
  const next = [...existing];
  for (const name of added) {
    const trimmed = name.trim();
    if (!trimmed) continue;
    const lower = trimmed.toLowerCase();
    if (!seen.has(lower)) {
      seen.add(lower);
      next.push(trimmed);
    }
  }
  return next.length === existing.length ? existing : next;
}

function pruneMentionUsernames(text: string, usernames: readonly string[]): readonly string[] {
  if (!usernames.length) return usernames;
  const present = extractMentionedUsernames(text);
  const remaining = usernames.filter((name) => present.has(name.toLowerCase()));
  return remaining.length === usernames.length ? usernames : remaining;
}

function renderHighlightedInputChildren(
  displayText: string,
  ranges: readonly ReplyMentionRange[],
  textColor: string,
  mentionColor: string,
): React.ReactNode {
  if (!displayText) return null;
  if (ranges.length === 0) {
    return <Text style={{ color: textColor }}>{displayText}</Text>;
  }
  const parts: React.ReactNode[] = [];
  let cursor = 0;
  for (const range of ranges) {
    if (range.start > cursor) {
      parts.push(
        <Text key={`t-${cursor}`} style={{ color: textColor }}>
          {displayText.slice(cursor, range.start)}
        </Text>,
      );
    }
    const end = range.start + range.length;
    parts.push(
      <Text key={`m-${range.start}`} style={{ color: mentionColor }}>
        {displayText.slice(range.start, end)}
      </Text>,
    );
    cursor = end;
  }
  if (cursor < displayText.length) {
    parts.push(
      <Text key={`t-${cursor}`} style={{ color: textColor }}>
        {displayText.slice(cursor)}
      </Text>,
    );
  }
  return <Text style={{ color: textColor }}>{parts}</Text>;
}

/**
 * Owns active reply draft typing state, modals (`@` mentions, Base64, stickers), and image uploads
 * so character-by-character typing never re-renders `TopicDetailContent` or `LegendList`.
 */
export function TopicComposerBar({
  ref,
  visible = true,
  accountKey,
  topicId,
  colors,
  useLiquidGlass,
  glassColorScheme,
  composerOpen,
  replyBarExpanded = false,
  replies,
  opUsername,
  hasMoreReplies = false,
  isLoadingMoreReplies = false,
  onLoadMoreReplies,
  isSubmittingReply,
  isCollected,
  isTogglingFavorite,
  isTopicThanked,
  isTopicFullyThanked = false,
  isThankingTopic,
  bottomSafeInset,
  onHasDraftChange,
  onRequestCloseComposer,
  onOpenComposer,
  onSubmitReply,
  onToggleFavorite,
  onThankTopic,
}: TopicComposerBarProps) {
  const replyDraftKey = `${accountKey}:${topicId}`;
  const [prevScopeKey, setPrevScopeKey] = useState(replyDraftKey);
  const [draftState, setDraftState] = useState<ComposerDraftState>(EMPTY_DRAFT_STATE);
  const [draftReadyKey, setDraftReadyKey] = useState<string | null>(null);
  const [stickerPanelOpen, setStickerPanelOpen] = useState(false);
  const [encodeModalOpen, setEncodeModalOpen] = useState(false);
  const [mentionModalMounted, setMentionModalMounted] = useState(false);
  const [mentionModalOpen, setMentionModalOpen] = useState(false);

  if (prevScopeKey !== replyDraftKey) {
    setPrevScopeKey(replyDraftKey);
    setDraftState(EMPTY_DRAFT_STATE);
    setDraftReadyKey(null);
    setStickerPanelOpen(false);
    setEncodeModalOpen(false);
    setMentionModalMounted(false);
    setMentionModalOpen(false);
  }

  const inputRef = useRef<React.ComponentRef<typeof TextInput>>(null);
  const replySelectionRef = useRef<TextSelectionRange | null>(null);
  const pendingMentionFocusRef = useRef(false);

  useEffect(() => {
    if (topicId <= 0) return;
    let active = true;
    void loadReplyDraft(accountKey, topicId).then((saved) => {
      if (!active) return;
      if (saved) {
        setDraftState((prev) =>
          prev.text
            ? prev
            : {
                text: saved,
                usernames: extractRawMentionUsernames(saved),
              },
        );
      }
      setDraftReadyKey(replyDraftKey);
    });
    return () => {
      active = false;
    };
  }, [accountKey, topicId, replyDraftKey]);

  const persistReplyDraft = useCallback(
    (text: string) => {
      void saveReplyDraft(accountKey, topicId, text);
    },
    [accountKey, topicId],
  );

  useDebouncedDraftSave(
    draftReadyKey === replyDraftKey ? replyDraftKey : null,
    draftState.text,
    persistReplyDraft,
  );

  const hasReplyDraft = Boolean(draftState.text.trim());
  const onHasDraftChangeRef = useRef(onHasDraftChange);
  useEffect(() => {
    onHasDraftChangeRef.current = onHasDraftChange;
  }, [onHasDraftChange]);

  useEffect(() => {
    onHasDraftChangeRef.current?.(hasReplyDraft);
  }, [hasReplyDraft]);

  const placeCursor = useCallback((cursor: number) => {
    replySelectionRef.current = { start: cursor, end: cursor };
    requestAnimationFrame(() => {
      const input = inputRef.current as
        | (React.ComponentRef<typeof TextInput> & {
            setSelection?: (s: number, e: number) => void;
          })
        | null;
      if (typeof input?.setSelection === 'function') {
        input.setSelection(cursor, cursor);
      } else {
        input?.setNativeProps?.({ selection: { start: cursor, end: cursor } });
      }
    });
  }, []);

  const updateDraftText = useCallback(
    (nextText: string, addedUsernames: readonly string[] = []) => {
      setDraftState((prev) => {
        const merged = mergeMentionUsernames(prev.usernames, addedUsernames);
        const remaining = pruneMentionUsernames(nextText, merged);
        return {
          text: nextText,
          usernames: remaining,
        };
      });
    },
    [],
  );

  useImperativeHandle(
    ref,
    () => ({
      replyToUser: (username: string, floor?: number, commentsPerPage = 10) => {
        const trimmedName = username.trim();
        if (!trimmedName) return;
        const pageNum =
          floor && floor > 0 ? Math.max(1, Math.ceil(floor / Math.max(1, commentsPerPage))) : 1;
        const mention =
          floor && floor > 0
            ? `@${trimmedName} [#${floor}](https://www.nodeseek.com/post-${topicId}-${pageNum}#${floor}) `
            : `@${trimmedName} `;
        const marker = floor && floor > 0 ? `[#${floor}](` : `@${trimmedName} `;
        replySelectionRef.current = null;
        setDraftState((prev) => {
          if (prev.text.includes(marker)) {
            return {
              ...prev,
              usernames: mergeMentionUsernames(prev.usernames, [trimmedName]),
            };
          }
          const separator = prev.text.length > 0 && !/\s$/.test(prev.text) ? '\n' : '';
          const nextText = `${prev.text}${separator}${mention}`;
          return {
            text: nextText,
            usernames: mergeMentionUsernames(prev.usernames, [trimmedName]),
          };
        });
      },
      focus: () => {
        inputRef.current?.focus();
      },
      clearAfterSubmit: () => {
        replySelectionRef.current = null;
        setDraftState(EMPTY_DRAFT_STATE);
        inputRef.current?.clear();
        void clearReplyDraft(accountKey, topicId);
        setStickerPanelOpen(false);
        Keyboard.dismiss();
      },
    }),
    [accountKey, topicId],
  );

  const handleReplyImageUploaded = useCallback((imageUrl: string) => {
    setDraftState((prev) => {
      const nextText = !prev.text
        ? imageUrl
        : prev.text.endsWith('\n')
          ? `${prev.text}${imageUrl}`
          : `${prev.text}\n${imageUrl}`;
      return { ...prev, text: nextText };
    });
    setTimeout(() => inputRef.current?.focus(), 60);
  }, []);

  const { isUploading: isUploadingImage, pickAndUpload: pickAndUploadImage } = useNodeImageUpload({
    onUploaded: handleReplyImageUploaded,
  });

  const handleInsertSticker = useCallback((item: NodeSeekStickerItem) => {
    setDraftState((prev) => {
      const next = insertNodeSeekStickerToken(prev.text, item.token, replySelectionRef.current);
      replySelectionRef.current = { start: next.caretOffset, end: next.caretOffset };
      return {
        text: next.text,
        usernames: pruneMentionUsernames(next.text, prev.usernames),
      };
    });
  }, []);

  const handleToggleStickerPanel = useCallback(() => {
    void Haptics.selectionAsync();
    if (stickerPanelOpen) {
      setStickerPanelOpen(false);
      setTimeout(() => inputRef.current?.focus(), 40);
    } else {
      Keyboard.dismiss();
      setStickerPanelOpen(true);
    }
  }, [stickerPanelOpen]);

  const ranges = useMemo(
    () => replyMentionRanges(draftState.text, draftState.usernames),
    [draftState.text, draftState.usernames],
  );
  const displayText = useMemo(
    () => formatReplyMentionSpacing(draftState.text, ranges),
    [draftState.text, ranges],
  );

  const handleInputChangeText = useCallback(
    (value: string) => {
      const text = applyReplyInputEdit(draftState.text, displayText, value);
      const deleted = deletedReplyMention(draftState.text, text, ranges);
      if (deleted) {
        const result = removeReplyMention(draftState.text, deleted);
        updateDraftText(result.text);
        placeCursor(result.cursor);
        return;
      }
      updateDraftText(text);
    },
    [displayText, draftState.text, placeCursor, ranges, updateDraftText],
  );

  const collapseComposer = useCallback(() => {
    replySelectionRef.current = null;
    setStickerPanelOpen(false);
    onRequestCloseComposer();
    Keyboard.dismiss();
  }, [onRequestCloseComposer]);

  const handleCloseComposer = useCallback(() => {
    if (!draftState.text.trim()) {
      setDraftState(EMPTY_DRAFT_STATE);
      collapseComposer();
      return;
    }
    Alert.alert('关闭回复框', '回复内容已自动保存为草稿，下次打开此主题时会恢复。', [
      { text: '继续编辑', style: 'cancel' },
      { text: '保留草稿', onPress: collapseComposer },
      {
        text: '删除草稿',
        style: 'destructive',
        onPress: () => {
          setDraftState(EMPTY_DRAFT_STATE);
          inputRef.current?.clear();
          void clearReplyDraft(accountKey, topicId);
          collapseComposer();
        },
      },
    ]);
  }, [accountKey, collapseComposer, draftState.text, topicId]);

  const handlePressSubmit = useCallback(() => {
    if (isSubmittingReply) return;
    const trimmed = draftState.text.trim();
    if (!trimmed) return;
    onSubmitReply(trimmed);
  }, [draftState.text, isSubmittingReply, onSubmitReply]);

  const mentionCandidates = useMemo(
    () => (mentionModalOpen ? collectReplyMentionCandidates(replies ?? [], { opUsername }) : []),
    [mentionModalOpen, opUsername, replies],
  );
  const mentionedUsernames = useMemo(
    () => (mentionModalOpen ? extractMentionedUsernames(draftState.text) : new Set<string>()),
    [draftState.text, mentionModalOpen],
  );

  const handleOpenMentionModal = useCallback(() => {
    void Haptics.selectionAsync();
    pendingMentionFocusRef.current = false;
    setStickerPanelOpen(false);
    Keyboard.dismiss();
    setMentionModalMounted(true);
    setMentionModalOpen(true);
  }, []);

  const handleConfirmMentions = useCallback(
    (usernames: readonly string[]) => {
      const result = insertMentionsIntoText(draftState.text, usernames, replySelectionRef.current);
      if (result.inserted) {
        updateDraftText(result.text, usernames);
        placeCursor(result.cursor);
      }
      pendingMentionFocusRef.current = true;
      setMentionModalOpen(false);
      if (Platform.OS !== 'ios') {
        pendingMentionFocusRef.current = false;
        setTimeout(() => inputRef.current?.focus(), 60);
      }
    },
    [draftState.text, placeCursor, updateDraftText],
  );

  const handleCloseMentionModal = useCallback(() => {
    pendingMentionFocusRef.current = false;
    setMentionModalOpen(false);
  }, []);

  const handleMentionModalDismiss = useCallback(() => {
    if (!pendingMentionFocusRef.current) return;
    pendingMentionFocusRef.current = false;
    inputRef.current?.focus();
  }, []);

  useEffect(() => {
    if (!composerOpen) return;
    const rafId = requestAnimationFrame(() => {
      inputRef.current?.focus();
    });
    return () => {
      cancelAnimationFrame(rafId);
    };
  }, [composerOpen]);

  const keyboard = useAnimatedKeyboard();
  const stickerPanelTotalHeight = NODESEEK_STICKER_PANEL_BODY_HEIGHT + bottomSafeInset;
  const composerAnimatedStyle = useAnimatedStyle(() => {
    const kbHeight = keyboard.height.value;
    const extraGap = Math.min(1, kbHeight / 24) * 12;
    const kbPadding = kbHeight + extraGap;
    if (composerOpen && stickerPanelOpen) {
      return {
        paddingBottom: Math.max(0, kbPadding - stickerPanelTotalHeight),
      };
    }
    return {
      paddingBottom: Math.max(bottomSafeInset, kbPadding),
    };
  });

  const toolNeutralBg = colors.isDark ? 'rgba(255, 255, 255, 0.08)' : 'rgba(0, 0, 0, 0.05)';
  const replyIconName = hasReplyDraft ? 'chatbubble-ellipses' : 'chatbubble-outline';
  const replyIconColor = hasReplyDraft ? colors.brand : colors.textPrimary;
  const replyA11yLabel = hasReplyDraft ? '继续回复（有草稿）' : '回复';

  const { width: windowWidth } = useWindowDimensions();
  const [measuredRowWidth, setMeasuredRowWidth] = useState(0);
  const [reduceMotion, setReduceMotion] = useState(false);

  useEffect(() => {
    let active = true;
    void AccessibilityInfo.isReduceMotionEnabled().then((enabled) => {
      if (active) setReduceMotion(Boolean(enabled));
    });
    const sub = AccessibilityInfo.addEventListener('reduceMotionChanged', (enabled) => {
      setReduceMotion(Boolean(enabled));
    });
    return () => {
      active = false;
      sub.remove();
    };
  }, []);

  const handleIdleRowLayout = useCallback((event: LayoutChangeEvent) => {
    const nextW = Math.round(event.nativeEvent.layout.width);
    if (nextW > 0) {
      setMeasuredRowWidth((prev) => (Math.abs(prev - nextW) > 1 ? nextW : prev));
    }
  }, []);

  const collapsedSize = useLiquidGlass ? 44 : 40;
  const rightClusterWidth = useLiquidGlass ? 90 : 84;
  const effectiveRowWidth =
    measuredRowWidth > 0 ? measuredRowWidth : Math.max(240, windowWidth - 24);
  const expandedCapsuleWidth = Math.max(148, effectiveRowWidth - rightClusterWidth - 10);
  const draftPreview = hasReplyDraft ? draftState.text.trim().replace(/\s+/g, ' ') : '';

  const capsuleWidth = useSharedValue(collapsedSize);
  const collapsedIconOpacity = useSharedValue(1);
  const expandedContentOpacity = useSharedValue(0);
  const expandedContentShift = useSharedValue(-4);
  const pressScale = useSharedValue(1);

  useEffect(() => {
    const targetWidth = replyBarExpanded ? expandedCapsuleWidth : collapsedSize;
    if (reduceMotion) {
      capsuleWidth.value = withTiming(targetWidth, { duration: 180 });
      collapsedIconOpacity.value = withTiming(replyBarExpanded ? 0 : 1, { duration: 160 });
      expandedContentOpacity.value = withTiming(replyBarExpanded ? 1 : 0, { duration: 160 });
      expandedContentShift.value = 0;
      return;
    }

    // 复刻 iOS 原生弹簧胶囊拉伸（阻尼约 0.86）：文字不随胶囊挤压，先淡出旧态、形变过半再淡入新态
    capsuleWidth.value = withSpring(targetWidth, {
      damping: 23,
      stiffness: 210,
      mass: 0.9,
    });

    if (replyBarExpanded) {
      collapsedIconOpacity.value = withTiming(0, { duration: 100 });
      expandedContentOpacity.value = withDelay(130, withTiming(1, { duration: 210 }));
      expandedContentShift.value = withDelay(115, withSpring(0, { damping: 20, stiffness: 240 }));
    } else {
      expandedContentOpacity.value = withTiming(0, { duration: 95 });
      expandedContentShift.value = withTiming(-4, { duration: 110 });
      collapsedIconOpacity.value = withDelay(145, withTiming(1, { duration: 190 }));
    }
  }, [
    capsuleWidth,
    collapsedIconOpacity,
    collapsedSize,
    expandedCapsuleWidth,
    expandedContentOpacity,
    expandedContentShift,
    reduceMotion,
    replyBarExpanded,
  ]);

  const handleReplyPressIn = useCallback(() => {
    pressScale.set(withTiming(0.97, { duration: 110 }));
  }, [pressScale]);

  const handleReplyPressOut = useCallback(() => {
    pressScale.set(withSpring(1, { damping: 16, stiffness: 280 }));
  }, [pressScale]);

  const morphCapsuleAnimatedStyle = useAnimatedStyle(() => ({
    width: capsuleWidth.value,
    transform: [{ scale: pressScale.value }],
  }));

  const collapsedIconAnimatedStyle = useAnimatedStyle(() => ({
    opacity: collapsedIconOpacity.value,
  }));

  const expandedRowAnimatedStyle = useAnimatedStyle(() => ({
    opacity: expandedContentOpacity.value,
    transform: [{ translateX: expandedContentShift.value }],
  }));

  const highlightedChildren = useMemo(
    () => renderHighlightedInputChildren(displayText, ranges, colors.textPrimary, colors.link),
    [colors.link, colors.textPrimary, displayText, ranges],
  );

  if (!visible) {
    return null;
  }

  const modals = (
    <>
      {encodeModalOpen ? (
        <Base64EncodeModal
          visible={encodeModalOpen}
          onClose={() => setEncodeModalOpen(false)}
          onConfirm={(encoded) => {
            setDraftState((prev) => ({
              ...prev,
              text:
                prev.text && !/\s$/.test(prev.text)
                  ? `${prev.text} ${encoded}`
                  : `${prev.text}${encoded}`,
            }));
            setTimeout(() => inputRef.current?.focus(), 60);
          }}
        />
      ) : null}
      {mentionModalMounted ? (
        <ReplyMentionModal
          visible={mentionModalOpen}
          candidates={mentionCandidates}
          mentionedUsernames={mentionedUsernames}
          hasMoreReplies={hasMoreReplies}
          isLoadingMoreReplies={isLoadingMoreReplies}
          onLoadMoreReplies={onLoadMoreReplies}
          onConfirm={handleConfirmMentions}
          onClose={handleCloseMentionModal}
          onDismiss={handleMentionModalDismiss}
        />
      ) : null}
    </>
  );

  const expandedComposerContent = (
    <>
      <TextInput
        ref={inputRef}
        onChangeText={handleInputChangeText}
        onFocus={() => setStickerPanelOpen(false)}
        onSelectionChange={(e) => {
          replySelectionRef.current = e.nativeEvent.selection;
        }}
        placeholder="添加回复..."
        placeholderTextColor={colors.textTertiary}
        multiline
        maxLength={4000}
        style={[styles.composerCardInput, { color: colors.textPrimary }]}
      >
        {highlightedChildren}
      </TextInput>
      <View style={styles.composerToolbar}>
        <View style={styles.composerToolbarLeft}>
          <Pressable
            hitSlop={6}
            onPress={handleCloseComposer}
            accessibilityRole="button"
            accessibilityLabel="关闭回复框"
            style={({ pressed }) => [
              styles.composerToolBtn,
              {
                backgroundColor: toolNeutralBg,
                opacity: pressed ? 0.65 : 1,
              },
            ]}
          >
            <Ionicons name="close" size={18} color={colors.textSecondary} />
          </Pressable>

          {ENABLE_IMAGE_UPLOAD ? (
            <Pressable
              hitSlop={6}
              disabled={isUploadingImage}
              onPress={() => void pickAndUploadImage()}
              accessibilityRole="button"
              accessibilityLabel="上传图片"
              style={({ pressed }) => [
                styles.composerToolBtn,
                {
                  backgroundColor: `${colors.brand}16`,
                  opacity: isUploadingImage ? 0.6 : pressed ? 0.7 : 1,
                },
              ]}
            >
              {isUploadingImage ? (
                <ActivityIndicator size="small" color={colors.brand} />
              ) : (
                <Ionicons name="image-outline" size={18} color={colors.brand} />
              )}
            </Pressable>
          ) : null}

          <Pressable
            hitSlop={6}
            onPress={handleOpenMentionModal}
            accessibilityRole="button"
            accessibilityLabel="提及回复用户"
            style={({ pressed }) => [
              styles.composerToolBtn,
              {
                backgroundColor: `${colors.brand}16`,
                opacity: pressed ? 0.7 : 1,
              },
            ]}
          >
            <Ionicons name="at-outline" size={18} color={colors.brand} />
          </Pressable>

          <Pressable
            hitSlop={6}
            onPress={handleToggleStickerPanel}
            accessibilityRole="button"
            accessibilityLabel={stickerPanelOpen ? '切换键盘' : '插入表情'}
            style={({ pressed }) => [
              styles.composerToolBtn,
              {
                backgroundColor: stickerPanelOpen ? colors.brand : `${colors.brand}16`,
                opacity: pressed ? 0.7 : 1,
              },
            ]}
          >
            <Ionicons
              name={stickerPanelOpen ? 'keypad-outline' : 'happy-outline'}
              size={18}
              color={stickerPanelOpen ? '#FFFFFF' : colors.brand}
            />
          </Pressable>

          <Pressable
            hitSlop={6}
            onPress={() => {
              void Haptics.selectionAsync();
              setStickerPanelOpen(false);
              Keyboard.dismiss();
              setEncodeModalOpen(true);
            }}
            accessibilityRole="button"
            accessibilityLabel="Base64 编码插入"
            style={({ pressed }) => [
              styles.composerToolBtn,
              {
                backgroundColor: `${colors.brand}16`,
                opacity: pressed ? 0.7 : 1,
              },
            ]}
          >
            <Ionicons name="lock-closed-outline" size={18} color={colors.brand} />
          </Pressable>
        </View>

        <Pressable
          onPress={handlePressSubmit}
          disabled={!hasReplyDraft || isSubmittingReply}
          accessibilityRole="button"
          accessibilityLabel="发送回复"
          style={({ pressed }) => [
            styles.composerSendBtn,
            {
              backgroundColor:
                hasReplyDraft && !isSubmittingReply
                  ? pressed
                    ? colors.brandPressed
                    : colors.brand
                  : toolNeutralBg,
            },
          ]}
        >
          {isSubmittingReply ? (
            <ActivityIndicator size="small" color={colors.brand} />
          ) : (
            <Ionicons
              name="arrow-up"
              size={18}
              color={hasReplyDraft ? '#FFFFFF' : colors.textTertiary}
            />
          )}
        </Pressable>
      </View>
    </>
  );

  if (useLiquidGlass) {
    return (
      <>
        <Animated.View
          pointerEvents="box-none"
          style={[styles.glassComposerOverlay, composerAnimatedStyle]}
        >
          {composerOpen ? (
            <>
              <GlassView
                glassEffectStyle="regular"
                isInteractive
                colorScheme={glassColorScheme}
                style={styles.glassComposerCard}
              >
                {expandedComposerContent}
              </GlassView>
              {stickerPanelOpen ? (
                <NodeSeekStickerPanel
                  onSelectSticker={handleInsertSticker}
                  onClose={() => setStickerPanelOpen(false)}
                  bottomInset={bottomSafeInset}
                  style={styles.glassStickerPanel}
                />
              ) : null}
            </>
          ) : (
            <View onLayout={handleIdleRowLayout} style={styles.glassIdleRowWrap}>
              <GlassContainer spacing={8} style={styles.glassIdleRow}>
                <Animated.View style={[styles.glassMorphReplyOuter, morphCapsuleAnimatedStyle]}>
                  <GlassView
                    glassEffectStyle="regular"
                    isInteractive
                    colorScheme={glassColorScheme}
                    style={styles.glassMorphReplyFill}
                  >
                    <Pressable
                      onPressIn={handleReplyPressIn}
                      onPressOut={handleReplyPressOut}
                      onPress={() => {
                        void Haptics.selectionAsync();
                        onOpenComposer();
                      }}
                      accessibilityRole="button"
                      accessibilityLabel={replyA11yLabel}
                      style={styles.morphReplyPress}
                    >
                      <Animated.View
                        pointerEvents="none"
                        style={[styles.morphCollapsedIconLayer, collapsedIconAnimatedStyle]}
                      >
                        <Ionicons name={replyIconName} size={20} color={replyIconColor} />
                      </Animated.View>

                      <Animated.View
                        pointerEvents="none"
                        style={[
                          styles.morphExpandedRowLayer,
                          { width: expandedCapsuleWidth },
                          expandedRowAnimatedStyle,
                        ]}
                      >
                        <Ionicons name={replyIconName} size={19} color={replyIconColor} />
                        <Text
                          numberOfLines={1}
                          style={[
                            styles.morphPlaceholderText,
                            {
                              color: hasReplyDraft ? colors.textPrimary : colors.textSecondary,
                            },
                          ]}
                        >
                          {draftPreview || '写评论...'}
                        </Text>
                      </Animated.View>
                    </Pressable>
                  </GlassView>
                </Animated.View>

                <GlassView
                  glassEffectStyle="regular"
                  isInteractive
                  colorScheme={glassColorScheme}
                  style={styles.glassActionsPill}
                >
                  <Pressable
                    hitSlop={6}
                    disabled={isTogglingFavorite}
                    onPress={onToggleFavorite}
                    accessibilityRole="button"
                    accessibilityLabel={isCollected ? '取消收藏' : '收藏'}
                    style={({ pressed }) => [
                      styles.glassActionItem,
                      { opacity: pressed ? 0.65 : 1 },
                    ]}
                  >
                    <Ionicons
                      name={isCollected ? 'bookmark' : 'bookmark-outline'}
                      size={20}
                      color={isCollected ? colors.brand : colors.textPrimary}
                    />
                  </Pressable>
                  <Pressable
                    hitSlop={6}
                    disabled={isTopicFullyThanked || isThankingTopic}
                    onPress={() => {
                      void Haptics.selectionAsync();
                      onThankTopic();
                    }}
                    accessibilityRole="button"
                    accessibilityLabel={
                      isTopicFullyThanked
                        ? '已点赞并加鸡腿'
                        : isTopicThanked
                          ? '继续点赞或加鸡腿'
                          : '点赞或加鸡腿'
                    }
                    style={({ pressed }) => [
                      styles.glassActionItem,
                      { opacity: pressed && !isTopicFullyThanked ? 0.65 : 1 },
                    ]}
                  >
                    <DrumstickIcon
                      active={isTopicThanked}
                      size={21}
                      color={isTopicThanked ? colors.brand : colors.textPrimary}
                    />
                  </Pressable>
                </GlassView>
              </GlassContainer>
            </View>
          )}
        </Animated.View>
        {modals}
      </>
    );
  }

  return (
    <>
      <Animated.View
        style={[
          styles.composerContainer,
          {
            backgroundColor: colors.card,
            borderTopColor: colors.divider,
          },
          composerAnimatedStyle,
        ]}
      >
        {composerOpen ? (
          <>
            <View style={[styles.solidComposerCard, { backgroundColor: colors.surface2 }]}>
              {expandedComposerContent}
            </View>
            {stickerPanelOpen ? (
              <NodeSeekStickerPanel
                onSelectSticker={handleInsertSticker}
                onClose={() => setStickerPanelOpen(false)}
                bottomInset={bottomSafeInset}
                style={styles.solidStickerPanel}
              />
            ) : null}
          </>
        ) : (
          <View style={styles.composerRow}>
            <View onLayout={handleIdleRowLayout} style={styles.solidIdleRow}>
              <Animated.View
                style={[
                  styles.solidMorphReplyOuter,
                  { backgroundColor: colors.surface2 },
                  morphCapsuleAnimatedStyle,
                ]}
              >
                <Pressable
                  hitSlop={6}
                  onPressIn={handleReplyPressIn}
                  onPressOut={handleReplyPressOut}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    onOpenComposer();
                  }}
                  accessibilityRole="button"
                  accessibilityLabel={replyA11yLabel}
                  style={styles.morphReplyPress}
                >
                  <Animated.View
                    pointerEvents="none"
                    style={[
                      styles.morphCollapsedIconLayer,
                      styles.morphCollapsedIconLayerSolid,
                      collapsedIconAnimatedStyle,
                    ]}
                  >
                    <Ionicons name={replyIconName} size={20} color={replyIconColor} />
                  </Animated.View>

                  <Animated.View
                    pointerEvents="none"
                    style={[
                      styles.morphExpandedRowLayer,
                      { width: expandedCapsuleWidth },
                      expandedRowAnimatedStyle,
                    ]}
                  >
                    <Ionicons name={replyIconName} size={19} color={replyIconColor} />
                    <Text
                      numberOfLines={1}
                      style={[
                        styles.morphPlaceholderText,
                        {
                          color: hasReplyDraft ? colors.textPrimary : colors.textSecondary,
                        },
                      ]}
                    >
                      {draftPreview || '写评论...'}
                    </Text>
                  </Animated.View>
                </Pressable>
              </Animated.View>
              <View style={styles.solidIdleRight}>
                <Pressable
                  hitSlop={6}
                  disabled={isTogglingFavorite}
                  onPress={onToggleFavorite}
                  accessibilityRole="button"
                  accessibilityLabel={isCollected ? '取消收藏' : '收藏'}
                  style={({ pressed }) => [styles.bottomActionBtn, { opacity: pressed ? 0.65 : 1 }]}
                >
                  <Ionicons
                    name={isCollected ? 'bookmark' : 'bookmark-outline'}
                    size={21}
                    color={isCollected ? colors.brand : colors.textSecondary}
                  />
                </Pressable>
                <Pressable
                  hitSlop={6}
                  disabled={isTopicFullyThanked || isThankingTopic}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    onThankTopic();
                  }}
                  accessibilityRole="button"
                  accessibilityLabel={
                    isTopicFullyThanked
                      ? '已点赞并加鸡腿'
                      : isTopicThanked
                        ? '继续点赞或加鸡腿'
                        : '点赞或加鸡腿'
                  }
                  style={({ pressed }) => [
                    styles.bottomActionBtn,
                    { opacity: pressed && !isTopicFullyThanked ? 0.65 : 1 },
                  ]}
                >
                  <DrumstickIcon
                    active={isTopicThanked}
                    size={22}
                    color={isTopicThanked ? colors.brand : colors.textSecondary}
                  />
                </Pressable>
              </View>
            </View>
          </View>
        )}
      </Animated.View>
      {modals}
    </>
  );
}
