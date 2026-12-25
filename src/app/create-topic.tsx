import Ionicons from '@react-native-vector-icons/ionicons';
import { GlassView, isLiquidGlassAvailable } from 'expo-glass-effect';
import * as Haptics from 'expo-haptics';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ENABLE_IMAGE_UPLOAD, useAllNodes, useCreateTopic, NodeSeekApiError } from '@/api';
import { Base64EncodeModal } from '@/components/Base64EncodeModal';
import { EmptyState } from '@/components/EmptyState';
import { LinkInsertModal } from '@/components/LinkInsertModal';
import { MarkdownToolbar } from '@/components/MarkdownToolbar';
import type { MarkdownFormatAction } from '@/components/MarkdownToolbar.types';
import { NodePickerSheet } from '@/components/NodePickerSheet';
import { NodeSeekStickerPanel } from '@/components/NodeSeekStickerPanel';
import { SafeScreen } from '@/components/SafeScreen';
import { useNodeImageUpload } from '@/hooks/useNodeImageUpload';
import { prewarmNodeSeekActionPage } from '@/services/nodeseekWebActionBridge';
import { useAuth } from '@/store/AuthProvider';
import {
  clearTopicDraft,
  loadTopicDraft,
  saveTopicDraft,
  useDebouncedDraftSave,
} from '@/store/drafts';
import { useModeration } from '@/store/ModerationProvider';
import { useAppTheme } from '@/theme/ThemeProvider';
import { radius, spacing, typography } from '@/theme/tokens';
import { logger } from '@/utils/logger';
import {
  applyInlineWrap,
  applySmartNewline,
  insertAtSelection,
  insertCodeBlock,
  insertHorizontalRule,
  insertLink,
  toggleHeading,
  toggleLinePrefix,
  toggleOrderedList,
  type EditorMutation,
} from '@/utils/markdownEditorActions';
import { promptEulaConsent } from '@/utils/moderationActions';
import {
  insertNodeSeekStickerToken,
  type NodeSeekStickerItem,
  type TextSelectionRange,
} from '@/utils/nodeseekStickers';
import { toastError, toastSuccess } from '@/utils/toast';

const QUICK_NODES: { name: string; title: string }[] = [
  { name: 'daily', title: '日常' },
  { name: 'tech', title: '技术' },
  { name: 'info', title: '情报' },
  { name: 'review', title: '测评' },
  { name: 'trade', title: '交易' },
  { name: 'carpool', title: '拼车' },
  { name: 'dev', title: 'Dev' },
  { name: 'life', title: '生活' },
];

export default function CreateTopicScreen() {
  const { colors } = useAppTheme();
  const { hasWebSession, accountKey } = useAuth();
  const { eulaAccepted, acceptEula } = useModeration();
  const insets = useSafeAreaInsets();

  const params = useLocalSearchParams<{
    nodeName?: string | string[];
    nodeTitle?: string | string[];
  }>();
  const rawInitialNodeName = Array.isArray(params.nodeName) ? params.nodeName[0] : params.nodeName;
  const rawInitialNodeTitle = Array.isArray(params.nodeTitle)
    ? params.nodeTitle[0]
    : params.nodeTitle;
  const initialNodeParam = useMemo<{ name: string; title: string } | null>(() => {
    const name = rawInitialNodeName?.trim() ?? '';
    if (!name) return null;
    const quickMatched = QUICK_NODES.find((item) => item.name.toLowerCase() === name.toLowerCase());
    const title = rawInitialNodeTitle?.trim() || quickMatched?.title || name;
    return { name: quickMatched?.name ?? name, title };
  }, [rawInitialNodeName, rawInitialNodeTitle]);

  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [selectedNodeState, setSelectedNode] = useState<{ name: string; title: string }>(
    () => initialNodeParam ?? QUICK_NODES[0],
  );
  const [syntax, setSyntax] = useState<'default' | 'markdown'>('markdown');
  const [nodePickerVisible, setNodePickerVisible] = useState(false);
  const [encodeModalOpen, setEncodeModalOpen] = useState(false);
  const [linkModalOpen, setLinkModalOpen] = useState(false);
  const [linkInitialLabel, setLinkInitialLabel] = useState('');
  const [stickerPanelOpen, setStickerPanelOpen] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [historyFlags, setHistoryFlags] = useState({ canUndo: false, canRedo: false });

  const { data: allNodes = [] } = useAllNodes();
  const createTopicMutation = useCreateTopic();

  const selectedNode = useMemo<{ name: string; title: string }>(() => {
    if (allNodes.length === 0) return selectedNodeState;
    const matched = allNodes.find(
      (item) => item.name.toLowerCase() === selectedNodeState.name.toLowerCase(),
    );
    if (!matched) return selectedNodeState;
    const canonicalTitle = matched.title?.trim() || matched.name;
    if (selectedNodeState.name === matched.name && selectedNodeState.title === canonicalTitle) {
      return selectedNodeState;
    }
    return { name: matched.name, title: canonicalTitle };
  }, [allNodes, selectedNodeState]);
  const isPublishing = isSubmitting || createTopicMutation.isPending;
  const useLiquidGlass = Platform.OS === 'ios' && isLiquidGlassAvailable();
  const submittingRef = useRef(false);
  const bodyInputRef = useRef<React.ComponentRef<typeof TextInput>>(null);
  const bodySelectionRef = useRef<TextSelectionRange | null>(null);
  const contentRef = useRef('');
  const historyStackRef = useRef<string[]>(['']);
  const historyIndexRef = useRef(0);

  // MARK: 草稿自动保存（按账号存一份，发布成功或主动删除后清除）
  const [draftReadyKey, setDraftReadyKey] = useState<string | null>(null);
  const draftDisabledRef = useRef(false);

  useEffect(() => {
    let active = true;
    void loadTopicDraft(accountKey).then((draft) => {
      if (!active) return;
      if (draft) {
        setTitle((prev) => prev || draft.title);
        if (!contentRef.current) {
          contentRef.current = draft.content;
          historyStackRef.current = [draft.content];
          historyIndexRef.current = 0;
          setContent(draft.content);
        }
        const node =
          initialNodeParam ??
          QUICK_NODES.find((item) => item.name === draft.nodeName) ??
          (draft.nodeName
            ? { name: draft.nodeName, title: draft.nodeTitle || draft.nodeName }
            : null);
        if (node) setSelectedNode(node);
        setSyntax(draft.syntax);
        toastSuccess('已恢复上次未发布的草稿', { iosIcon: 'doc.text.fill' });
      }
      setDraftReadyKey(accountKey);
    });
    return () => {
      active = false;
    };
  }, [accountKey, initialNodeParam]);

  const draftValue = useMemo(
    () => ({
      title,
      content,
      nodeName: selectedNode.name,
      nodeTitle: selectedNode.title,
      syntax,
    }),
    [content, selectedNode.name, selectedNode.title, syntax, title],
  );

  const persistDraft = useCallback(
    (value: typeof draftValue) => {
      if (draftDisabledRef.current) return;
      void saveTopicDraft(accountKey, { ...value, updatedAt: Date.now() });
    },
    [accountKey],
  );

  useDebouncedDraftSave(draftReadyKey === accountKey ? accountKey : null, draftValue, persistDraft);

  const discardDraft = useCallback(() => {
    draftDisabledRef.current = true;
    void clearTopicDraft(accountKey);
  }, [accountKey]);

  const pushHistorySnapshot = useCallback((nextText: string) => {
    const stack = historyStackRef.current;
    const idx = historyIndexRef.current;
    if (stack[idx] === nextText) return;
    const truncated = stack.slice(0, idx + 1);
    truncated.push(nextText);
    if (truncated.length > 60) {
      truncated.shift();
    }
    historyStackRef.current = truncated;
    historyIndexRef.current = truncated.length - 1;
    setHistoryFlags({
      canUndo: historyIndexRef.current > 0,
      canRedo: false,
    });
  }, []);

  const applyBodySelection = useCallback((start: number, end: number) => {
    bodySelectionRef.current = { start, end };
    requestAnimationFrame(() => {
      const input = bodyInputRef.current as
        | (React.ComponentRef<typeof TextInput> & {
            setSelection?: (s: number, e: number) => void;
          })
        | null;
      if (typeof input?.setSelection === 'function') {
        input.setSelection(start, end);
      } else {
        input?.setNativeProps?.({ selection: { start, end } });
      }
    });
  }, []);

  const commitBodyMutation = useCallback(
    (mutation: EditorMutation, focusEditor = true) => {
      contentRef.current = mutation.text;
      setContent(mutation.text);
      pushHistorySnapshot(mutation.text);
      if (focusEditor) {
        bodyInputRef.current?.focus();
      }
      applyBodySelection(mutation.selection.start, mutation.selection.end);
    },
    [applyBodySelection, pushHistorySnapshot],
  );

  const handleChangeBodyText = useCallback(
    (nextText: string) => {
      if (syntax === 'markdown') {
        const smart = applySmartNewline(contentRef.current, nextText);
        if (smart) {
          commitBodyMutation(smart, false);
          return;
        }
      }
      contentRef.current = nextText;
      setContent(nextText);
      pushHistorySnapshot(nextText);
    },
    [commitBodyMutation, pushHistorySnapshot, syntax],
  );

  const handleUndo = useCallback(() => {
    const idx = historyIndexRef.current;
    if (idx <= 0) return;
    const nextIdx = idx - 1;
    const nextText = historyStackRef.current[nextIdx] ?? '';
    historyIndexRef.current = nextIdx;
    contentRef.current = nextText;
    setContent(nextText);
    setHistoryFlags({
      canUndo: nextIdx > 0,
      canRedo: nextIdx < historyStackRef.current.length - 1,
    });
  }, []);

  const handleRedo = useCallback(() => {
    const idx = historyIndexRef.current;
    const stack = historyStackRef.current;
    if (idx >= stack.length - 1) return;
    const nextIdx = idx + 1;
    const nextText = stack[nextIdx] ?? '';
    historyIndexRef.current = nextIdx;
    contentRef.current = nextText;
    setContent(nextText);
    setHistoryFlags({
      canUndo: nextIdx > 0,
      canRedo: nextIdx < stack.length - 1,
    });
  }, []);

  const handleMarkdownAction = useCallback(
    (action: MarkdownFormatAction) => {
      const current = contentRef.current;
      const sel = bodySelectionRef.current;

      if (action === 'link') {
        const selectedLabel =
          sel && sel.end > sel.start ? current.slice(sel.start, sel.end).trim() : '';
        setLinkInitialLabel(selectedLabel);
        setLinkModalOpen(true);
        return;
      }

      let mutation: EditorMutation;
      switch (action) {
        case 'heading-1':
          mutation = toggleHeading(current, sel, 1);
          break;
        case 'heading-2':
          mutation = toggleHeading(current, sel, 2);
          break;
        case 'heading-3':
          mutation = toggleHeading(current, sel, 3);
          break;
        case 'bold':
          mutation = applyInlineWrap(current, sel, '**', '**', '粗体文字');
          break;
        case 'italic':
          mutation = applyInlineWrap(current, sel, '*', '*', '斜体文字');
          break;
        case 'strikethrough':
          mutation = applyInlineWrap(current, sel, '~~', '~~', '删除线文字');
          break;
        case 'code':
          mutation = applyInlineWrap(current, sel, '`', '`', 'code');
          break;
        case 'codeblock':
          mutation = insertCodeBlock(current, sel);
          break;
        case 'quote':
          mutation = toggleLinePrefix(current, sel, '> ');
          break;
        case 'divider':
          mutation = insertHorizontalRule(current, sel);
          break;
        case 'unordered-list':
          mutation = toggleLinePrefix(current, sel, '- ');
          break;
        case 'ordered-list':
          mutation = toggleOrderedList(current, sel);
          break;
      }
      commitBodyMutation(mutation);
    },
    [commitBodyMutation],
  );

  const handleSelectSticker = useCallback(
    (item: NodeSeekStickerItem) => {
      const next = insertNodeSeekStickerToken(
        contentRef.current,
        item.token,
        bodySelectionRef.current,
      );
      contentRef.current = next.text;
      setContent(next.text);
      pushHistorySnapshot(next.text);
      bodySelectionRef.current = { start: next.caretOffset, end: next.caretOffset };
    },
    [pushHistorySnapshot],
  );

  const handleToggleStickerPanel = useCallback(() => {
    void Haptics.selectionAsync();
    if (stickerPanelOpen) {
      setStickerPanelOpen(false);
      setTimeout(() => bodyInputRef.current?.focus(), 40);
    } else {
      Keyboard.dismiss();
      setStickerPanelOpen(true);
    }
  }, [stickerPanelOpen]);

  useEffect(() => {
    if (hasWebSession) {
      prewarmNodeSeekActionPage('/new-discussion');
    }
  }, [hasWebSession]);

  const handleImageUploaded = useCallback(
    (imageUrl: string) => {
      const current = contentRef.current;
      const nextText = !current
        ? imageUrl
        : current.endsWith('\n')
          ? `${current}${imageUrl}`
          : `${current}\n${imageUrl}`;
      contentRef.current = nextText;
      setContent(nextText);
      pushHistorySnapshot(nextText);
    },
    [pushHistorySnapshot],
  );

  const { isUploading: isUploadingImage, pickAndUpload: pickAndUploadImage } = useNodeImageUpload({
    onUploaded: handleImageUploaded,
  });

  const hasUnsavedDraft = title.trim().length > 0 || content.trim().length > 0;

  const canSubmit =
    hasWebSession && title.trim().length > 0 && Boolean(selectedNode?.name) && !isPublishing;

  const handleClose = () => {
    if (submittingRef.current || isPublishing) return;
    if (hasUnsavedDraft) {
      Alert.alert('关闭编辑？', '内容尚未发布，已自动保存为草稿，下次发帖时会恢复。', [
        { text: '继续编辑', style: 'cancel' },
        { text: '保留草稿', onPress: () => router.back() },
        {
          text: '删除草稿',
          style: 'destructive',
          onPress: () => {
            discardDraft();
            router.back();
          },
        },
      ]);
      return;
    }
    router.back();
  };

  const submitTopicNow = async (trimmedTitle: string) => {
    if (submittingRef.current || isPublishing) return;
    Keyboard.dismiss();
    setStickerPanelOpen(false);
    submittingRef.current = true;
    setIsSubmitting(true);
    try {
      const result = await createTopicMutation.mutateAsync({
        title: trimmedTitle,
        content,
        nodeName: selectedNode.name,
        syntax,
      });
      discardDraft();
      toastSuccess('主题已发布', { iosIcon: 'paperplane.fill' });
      if (result.topicId) {
        const targetId = String(result.topicId);
        if (router.canDismiss()) {
          router.dismiss();
          setTimeout(
            () => {
              router.push({ pathname: '/topic/[id]', params: { id: targetId } });
            },
            Platform.OS === 'ios' ? 360 : 140,
          );
        } else {
          router.replace({ pathname: '/topic/[id]', params: { id: targetId } });
        }
      } else {
        router.back();
      }
    } catch (err) {
      submittingRef.current = false;
      setIsSubmitting(false);
      if (
        err instanceof NodeSeekApiError &&
        (err.code === 'CHALLENGE_REQUIRED' || err.code === 'UNAUTHORIZED')
      ) {
        Alert.alert('需要验证登录态', err.message, [
          { text: '取消', style: 'cancel' },
          { text: '前往验证', onPress: () => router.push('/web-signin') },
        ]);
      } else {
        toastError('发布失败', err instanceof Error ? err.message : '请稍后重试');
      }
    }
  };

  const handleSubmit = async () => {
    if (submittingRef.current || isPublishing) return;
    const trimmedTitle = title.trim();
    if (!trimmedTitle) {
      Alert.alert('提示', '请输入主题标题');
      return;
    }
    if (!selectedNode?.name) {
      Alert.alert('提示', '请选择发布节点');
      return;
    }
    if (!hasWebSession) {
      Alert.alert('需要登录', '发布主题需要先登录 NodeSeek 账号。', [
        { text: '取消', style: 'cancel' },
        { text: '去登录', onPress: () => router.push('/web-signin') },
      ]);
      return;
    }

    if (!eulaAccepted) {
      promptEulaConsent(
        () => {
          void acceptEula()
            .then(() => submitTopicNow(trimmedTitle))
            .catch((err) => {
              // submitTopicNow 内部已弹窗提示错误，此处仅重置提交锁避免按钮卡死
              logger.warn('[create-topic] EULA consent + submit failed:', err);
              submittingRef.current = false;
            });
        },
        () => {
          router.push({ pathname: '/legal', params: { tab: 'terms' } });
        },
      );
      return;
    }

    await submitTopicNow(trimmedTitle);
  };

  if (!hasWebSession) {
    return (
      <SafeScreen>
        <Stack.Screen options={{ title: '发布新主题' }} />
        {Platform.OS === 'ios' ? (
          <Stack.Toolbar placement="left">
            <Stack.Toolbar.Button icon="xmark" onPress={() => router.back()}>
              取消
            </Stack.Toolbar.Button>
          </Stack.Toolbar>
        ) : null}
        <EmptyState
          icon="create-outline"
          title="发帖需要登录 NodeSeek"
          description="完成 NodeSeek 登录后即可直接在 App 内选择板块并发布 Markdown 新主题。"
          actionLabel="登录 NodeSeek"
          onAction={() => router.push('/web-signin')}
        />
      </SafeScreen>
    );
  }

  return (
    <SafeScreen>
      <Stack.Screen
        options={{ title: '发布新主题', gestureEnabled: !hasUnsavedDraft && !isPublishing }}
      />
      {Platform.OS === 'ios' ? (
        <Stack.Toolbar placement="left">
          <Stack.Toolbar.Button icon="xmark" disabled={isPublishing} onPress={handleClose}>
            取消
          </Stack.Toolbar.Button>
        </Stack.Toolbar>
      ) : null}
      <Stack.Toolbar placement="right">
        <Stack.Toolbar.Button
          icon="paperplane.fill"
          disabled={!canSubmit}
          onPress={() => void handleSubmit()}
        >
          {isPublishing ? '发布中' : '发布'}
        </Stack.Toolbar.Button>
      </Stack.Toolbar>

      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        keyboardVerticalOffset={Platform.OS === 'ios' ? 92 : 0}
      >
        <ScrollView
          style={styles.flex}
          contentContainerStyle={[
            styles.scrollContent,
            {
              paddingBottom:
                Math.max(insets.bottom, spacing.xl) +
                spacing.lg +
                (Platform.OS === 'ios' && syntax === 'markdown' ? 56 : 0),
            },
          ]}
          keyboardShouldPersistTaps="handled"
        >
          {/* Node Picker Card */}
          <View style={[styles.card, { backgroundColor: colors.card }]}>
            <View style={styles.rowBetween}>
              <Text style={[typography.sectionHeader, { color: colors.textSecondary }]}>
                发布节点
              </Text>
              <Pressable
                hitSlop={8}
                onPress={() => {
                  void Haptics.selectionAsync();
                  setNodePickerVisible(true);
                }}
                style={styles.moreNodeBtn}
              >
                <Text style={[typography.metadata, { color: colors.brand, fontWeight: '600' }]}>
                  全部节点
                </Text>
                <Ionicons name="chevron-forward" size={14} color={colors.brand} />
              </Pressable>
            </View>

            <Pressable
              onPress={() => {
                void Haptics.selectionAsync();
                setNodePickerVisible(true);
              }}
              style={[
                styles.selectedNodeBar,
                { backgroundColor: colors.surface2, borderColor: colors.divider },
              ]}
            >
              <Ionicons name="pricetag-outline" size={16} color={colors.brand} />
              <Text
                style={[typography.body, styles.selectedNodeTitle, { color: colors.textPrimary }]}
              >
                {selectedNode.title}
              </Text>
              <Text style={[typography.metadata, { color: colors.textTertiary }]}>
                /{selectedNode.name}
              </Text>
              <View style={styles.flex} />
              <Ionicons name="chevron-down" size={16} color={colors.textTertiary} />
            </Pressable>

            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.quickNodeRow}
            >
              {QUICK_NODES.map((node) => {
                const active = selectedNode.name === node.name;
                return (
                  <Pressable
                    key={node.name}
                    onPress={() => {
                      void Haptics.selectionAsync();
                      setSelectedNode(node);
                    }}
                    style={[
                      styles.quickNodePill,
                      {
                        backgroundColor: active ? colors.brand : colors.surface2,
                      },
                    ]}
                  >
                    <Text
                      style={[
                        typography.nodePill,
                        { color: active ? '#FFFFFF' : colors.textSecondary },
                      ]}
                      maxFontSizeMultiplier={1.35}
                    >
                      {node.title}
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>
          </View>

          {/* Title & Body Card */}
          <View style={[styles.card, { backgroundColor: colors.card }]}>
            <View style={styles.rowBetween}>
              <Text style={[typography.sectionHeader, { color: colors.textSecondary }]}>
                主题内容
              </Text>
              <View style={styles.syntaxToggle}>
                {ENABLE_IMAGE_UPLOAD ? (
                  <Pressable
                    onPress={() => void pickAndUploadImage()}
                    disabled={isUploadingImage}
                    hitSlop={6}
                    accessibilityRole="button"
                    accessibilityLabel="上传图片"
                    style={({ pressed }) => [
                      styles.encodeIconBtn,
                      {
                        backgroundColor: `${colors.brand}16`,
                        opacity: isUploadingImage ? 0.6 : pressed ? 0.7 : 1,
                      },
                    ]}
                  >
                    {isUploadingImage ? (
                      <ActivityIndicator size="small" color={colors.brand} />
                    ) : (
                      <Ionicons name="image-outline" size={15} color={colors.brand} />
                    )}
                  </Pressable>
                ) : null}
                <Pressable
                  onPress={handleToggleStickerPanel}
                  hitSlop={6}
                  accessibilityRole="button"
                  accessibilityLabel={stickerPanelOpen ? '切换键盘' : '插入表情'}
                  style={({ pressed }) => [
                    styles.encodeIconBtn,
                    {
                      backgroundColor: stickerPanelOpen ? colors.brand : `${colors.brand}16`,
                      opacity: pressed ? 0.7 : 1,
                    },
                  ]}
                >
                  <Ionicons
                    name={stickerPanelOpen ? 'keypad-outline' : 'happy-outline'}
                    size={15}
                    color={stickerPanelOpen ? '#FFFFFF' : colors.brand}
                  />
                </Pressable>
                <Pressable
                  onPress={() => {
                    void Haptics.selectionAsync();
                    setEncodeModalOpen(true);
                  }}
                  hitSlop={6}
                  accessibilityRole="button"
                  accessibilityLabel="Base64 编码插入"
                  style={({ pressed }) => [
                    styles.encodeIconBtn,
                    {
                      backgroundColor: `${colors.brand}16`,
                      opacity: pressed ? 0.7 : 1,
                    },
                  ]}
                >
                  <Ionicons name="lock-closed-outline" size={15} color={colors.brand} />
                </Pressable>
                {(
                  [
                    { key: 'default', label: '纯文本' },
                    { key: 'markdown', label: 'Markdown' },
                  ] as const
                ).map((item) => {
                  const active = syntax === item.key;
                  return (
                    <Pressable
                      key={item.key}
                      onPress={() => {
                        void Haptics.selectionAsync();
                        setSyntax(item.key);
                      }}
                      style={[
                        styles.syntaxPill,
                        { backgroundColor: active ? colors.brand : colors.surface2 },
                      ]}
                    >
                      <Text
                        style={[
                          styles.syntaxText,
                          { color: active ? '#FFFFFF' : colors.textSecondary },
                        ]}
                        maxFontSizeMultiplier={1.35}
                      >
                        {item.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>

            <TextInput
              value={title}
              onChangeText={setTitle}
              onFocus={() => setStickerPanelOpen(false)}
              placeholder="输入主题标题（必填）"
              placeholderTextColor={colors.textTertiary}
              maxLength={120}
              multiline
              style={[
                styles.titleInput,
                {
                  color: colors.textPrimary,
                  borderBottomColor: colors.divider,
                },
              ]}
            />

            <TextInput
              ref={bodyInputRef}
              value={content}
              onChangeText={handleChangeBodyText}
              onFocus={() => setStickerPanelOpen(false)}
              onSelectionChange={(e) => {
                bodySelectionRef.current = e.nativeEvent.selection;
              }}
              placeholder={
                syntax === 'markdown'
                  ? '输入正文内容（选填，支持 Markdown 语法）...'
                  : '输入正文内容（选填）...'
              }
              placeholderTextColor={colors.textTertiary}
              multiline
              textAlignVertical="top"
              style={[styles.bodyInput, { color: colors.textPrimary }]}
            />
          </View>

          {/* Submit Button */}
          <Pressable
            onPress={() => void handleSubmit()}
            disabled={!canSubmit}
            style={({ pressed }) => [
              styles.submitBtn,
              {
                backgroundColor: !canSubmit
                  ? colors.surface2
                  : pressed
                    ? colors.brandPressed
                    : colors.brand,
              },
            ]}
          >
            {isPublishing ? (
              <ActivityIndicator size="small" color="#FFFFFF" />
            ) : (
              <>
                <Ionicons
                  name="paper-plane-outline"
                  size={17}
                  color={canSubmit ? '#FFFFFF' : colors.textTertiary}
                />
                <Text
                  style={[
                    typography.button,
                    { color: canSubmit ? '#FFFFFF' : colors.textTertiary },
                  ]}
                >
                  发布主题
                </Text>
              </>
            )}
          </Pressable>
        </ScrollView>
        {stickerPanelOpen ? (
          <NodeSeekStickerPanel
            onSelectSticker={handleSelectSticker}
            onClose={() => setStickerPanelOpen(false)}
            bottomInset={Math.max(insets.bottom, 8)}
          />
        ) : Platform.OS !== 'ios' && syntax === 'markdown' ? (
          <MarkdownToolbar
            onAction={handleMarkdownAction}
            onUploadImage={ENABLE_IMAGE_UPLOAD ? () => void pickAndUploadImage() : undefined}
            isUploadingImage={isUploadingImage}
            showUploadImage={ENABLE_IMAGE_UPLOAD}
            onToggleStickerPanel={handleToggleStickerPanel}
            stickerPanelOpen={stickerPanelOpen}
            onOpenBase64={() => setEncodeModalOpen(true)}
            onUndo={handleUndo}
            onRedo={handleRedo}
            canUndo={historyFlags.canUndo}
            canRedo={historyFlags.canRedo}
            onDismissKeyboard={() => Keyboard.dismiss()}
          />
        ) : null}
        {encodeModalOpen ? (
          <Base64EncodeModal
            visible={encodeModalOpen}
            onClose={() => setEncodeModalOpen(false)}
            onConfirm={(encoded) => {
              commitBodyMutation(
                insertAtSelection(contentRef.current, bodySelectionRef.current, encoded),
              );
            }}
          />
        ) : null}
        <LinkInsertModal
          visible={linkModalOpen}
          initialLabel={linkInitialLabel}
          onClose={() => setLinkModalOpen(false)}
          onConfirm={(label, url) => {
            commitBodyMutation(
              insertLink(contentRef.current, bodySelectionRef.current, label, url),
            );
          }}
        />
      </KeyboardAvoidingView>

      {Platform.OS === 'ios' && syntax === 'markdown' && !stickerPanelOpen ? (
        <MarkdownToolbar
          onAction={handleMarkdownAction}
          onUploadImage={ENABLE_IMAGE_UPLOAD ? () => void pickAndUploadImage() : undefined}
          isUploadingImage={isUploadingImage}
          showUploadImage={ENABLE_IMAGE_UPLOAD}
          onToggleStickerPanel={handleToggleStickerPanel}
          stickerPanelOpen={stickerPanelOpen}
          onOpenBase64={() => setEncodeModalOpen(true)}
          onUndo={handleUndo}
          onRedo={handleRedo}
          canUndo={historyFlags.canUndo}
          canRedo={historyFlags.canRedo}
          onDismissKeyboard={() => Keyboard.dismiss()}
        />
      ) : null}

      <NodePickerSheet
        visible={nodePickerVisible}
        nodes={allNodes}
        selectedNodeName={selectedNode.name}
        onSelect={(node) => setSelectedNode(node)}
        onClose={() => setNodePickerVisible(false)}
      />

      {isPublishing ? (
        <View
          accessibilityViewIsModal
          accessibilityLabel="正在发布主题"
          style={[
            StyleSheet.absoluteFill,
            styles.submittingOverlay,
            { backgroundColor: colors.isDark ? 'rgba(0, 0, 0, 0.36)' : 'rgba(0, 0, 0, 0.16)' },
          ]}
        >
          {useLiquidGlass ? (
            <GlassView
              glassEffectStyle="regular"
              colorScheme={colors.isDark ? 'dark' : 'light'}
              style={styles.submittingHudGlass}
            >
              <ActivityIndicator size="small" color={colors.textPrimary} />
              <Text
                style={[typography.body, styles.submittingLabel, { color: colors.textPrimary }]}
              >
                正在发布主题...
              </Text>
            </GlassView>
          ) : (
            <View
              style={[
                styles.submittingHudCard,
                { backgroundColor: colors.card, borderColor: colors.divider },
              ]}
            >
              <ActivityIndicator size="small" color={colors.brand} />
              <Text
                style={[typography.body, styles.submittingLabel, { color: colors.textPrimary }]}
              >
                正在发布主题...
              </Text>
            </View>
          )}
        </View>
      ) : null}
    </SafeScreen>
  );
}

const styles = StyleSheet.create({
  flex: {
    flex: 1,
  },
  scrollContent: {
    padding: spacing.lg,
    gap: spacing.md,
  },
  card: {
    borderRadius: radius.card,
    padding: spacing.lg,
    gap: spacing.md,
  },
  rowBetween: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  moreNodeBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
  },
  selectedNodeBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: 10,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
  },
  selectedNodeTitle: {
    fontWeight: '600',
  },
  quickNodeRow: {
    gap: spacing.sm,
  },
  quickNodePill: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: radius.pill,
  },
  syntaxToggle: {
    flexDirection: 'row',
    gap: 6,
  },
  syntaxPill: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: radius.pill,
  },
  encodeIconBtn: {
    width: 28,
    height: 24,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  syntaxText: {
    fontSize: 11,
    fontWeight: '600',
  },
  titleInput: {
    fontSize: 17,
    fontWeight: '600',
    lineHeight: 24,
    paddingBottom: spacing.md,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  bodyInput: {
    fontSize: 15,
    lineHeight: 22,
    minHeight: 180,
    paddingTop: spacing.xs,
  },
  submitBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    height: 46,
    borderRadius: radius.pill,
    marginTop: spacing.xs,
  },
  modalRoot: {
    flex: 1,
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  modalSearchWrap: {
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  modalSearchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    height: 36,
    borderRadius: radius.pill,
    paddingHorizontal: spacing.md,
  },
  modalSearchInput: {
    flex: 1,
    fontSize: 14,
    paddingVertical: 0,
  },
  modalNodeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  submittingOverlay: {
    zIndex: 50,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing.xl,
  },
  submittingHudGlass: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingHorizontal: spacing.xl,
    paddingVertical: spacing.md,
    borderRadius: radius.pill,
    overflow: 'hidden',
  },
  submittingHudCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingHorizontal: spacing.xl,
    paddingVertical: spacing.md,
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    shadowColor: '#000',
    shadowOpacity: 0.12,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 4 },
    elevation: 6,
  },
  submittingLabel: {
    fontWeight: '600',
  },
});
