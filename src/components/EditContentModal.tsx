import Ionicons from '@react-native-vector-icons/ionicons';
import { GlassView, isLiquidGlassAvailable } from 'expo-glass-effect';
import * as Haptics from 'expo-haptics';
import { SymbolView } from 'expo-symbols';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActionSheetIOS,
  ActivityIndicator,
  Alert,
  Keyboard,
  LayoutAnimation,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ENABLE_IMAGE_UPLOAD } from '@/api';
import { Base64EncodeModal } from '@/components/Base64EncodeModal';
import { LinkInsertModal } from '@/components/LinkInsertModal';
import { MarkdownToolbar } from '@/components/MarkdownToolbar';
import type { MarkdownFormatAction } from '@/components/MarkdownToolbar.types';
import { NodeSeekStickerPanel } from '@/components/NodeSeekStickerPanel';
import { useNodeImageUpload } from '@/hooks/useNodeImageUpload';
import { useAppTheme } from '@/theme/ThemeProvider';
import { radius, spacing } from '@/theme/tokens';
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
import {
  insertNodeSeekStickerToken,
  type NodeSeekStickerItem,
  type TextSelectionRange,
} from '@/utils/nodeseekStickers';

export interface EditContentModalTarget {
  mode: 'reply' | 'topic';
  commentId?: number;
  floor: number;
  initialTitle?: string;
  initialContent: string;
}

interface EditContentModalProps {
  target: EditContentModalTarget | null;
  submitting: boolean;
  onClose: () => void;
  onSubmit: (payload: { title?: string; content: string }) => void;
}

const MAX_HISTORY_STEPS = 60;

export function EditContentModal({ target, submitting, onClose, onSubmit }: EditContentModalProps) {
  const { colors, typography } = useAppTheme();
  const insets = useSafeAreaInsets();
  const bodyInputRef = useRef<React.ComponentRef<typeof TextInput>>(null);

  const [draftTitle, setDraftTitle] = useState('');
  const [draftContent, setDraftContent] = useState('');
  const draftContentRef = useRef('');
  const [stickerPanelOpen, setStickerPanelOpen] = useState(false);
  const [linkModalOpen, setLinkModalOpen] = useState(false);
  const [linkInitialLabel, setLinkInitialLabel] = useState('');
  const [base64ModalOpen, setBase64ModalOpen] = useState(false);
  const bodySelectionRef = useRef<TextSelectionRange | null>(null);

  const historyStackRef = useRef<string[]>(['']);
  const historyIndexRef = useRef(0);
  const [historyFlags, setHistoryFlags] = useState({ canUndo: false, canRedo: false });

  const pushHistory = useCallback((nextText: string) => {
    const stack = historyStackRef.current;
    const idx = historyIndexRef.current;
    if (stack[idx] === nextText) return;
    const sliced = stack.slice(0, idx + 1);
    sliced.push(nextText);
    if (sliced.length > MAX_HISTORY_STEPS) {
      sliced.shift();
    }
    historyStackRef.current = sliced;
    const newIdx = sliced.length - 1;
    historyIndexRef.current = newIdx;
    setHistoryFlags({
      canUndo: newIdx > 0,
      canRedo: false,
    });
  }, []);

  const commitContent = useCallback(
    (nextText: string, nextSelection?: TextSelectionRange) => {
      draftContentRef.current = nextText;
      setDraftContent(nextText);
      pushHistory(nextText);
      if (nextSelection) {
        bodySelectionRef.current = nextSelection;
        requestAnimationFrame(() => {
          bodyInputRef.current?.setNativeProps({ selection: nextSelection });
        });
      }
    },
    [pushHistory],
  );

  useEffect(() => {
    if (target) {
      const initBody = target.initialContent ?? '';
      setDraftTitle(target.initialTitle ?? '');
      setDraftContent(initBody);
      draftContentRef.current = initBody;
      historyStackRef.current = [initBody];
      historyIndexRef.current = 0;
      setHistoryFlags({ canUndo: false, canRedo: false });
      setStickerPanelOpen(false);
      setLinkModalOpen(false);
      setBase64ModalOpen(false);
      bodySelectionRef.current = null;
    }
  }, [target]);

  const handleBodyChangeText = useCallback(
    (nextText: string) => {
      const smart = applySmartNewline(draftContentRef.current, nextText);
      if (smart) {
        commitContent(smart.text, smart.selection);
        return;
      }
      draftContentRef.current = nextText;
      setDraftContent(nextText);
      pushHistory(nextText);
    },
    [commitContent, pushHistory],
  );

  const handleUndo = useCallback(() => {
    const idx = historyIndexRef.current;
    if (idx <= 0) return;
    const nextIdx = idx - 1;
    const prevText = historyStackRef.current[nextIdx] ?? '';
    historyIndexRef.current = nextIdx;
    draftContentRef.current = prevText;
    setDraftContent(prevText);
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
    draftContentRef.current = nextText;
    setDraftContent(nextText);
    setHistoryFlags({
      canUndo: nextIdx > 0,
      canRedo: nextIdx < stack.length - 1,
    });
  }, []);

  const handleMarkdownAction = useCallback(
    (action: MarkdownFormatAction) => {
      const current = draftContentRef.current;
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
        default:
          return;
      }

      commitContent(mutation.text, mutation.selection);
    },
    [commitContent],
  );

  const handleSelectSticker = useCallback(
    (item: NodeSeekStickerItem) => {
      const next = insertNodeSeekStickerToken(
        draftContentRef.current,
        item.token,
        bodySelectionRef.current,
      );
      commitContent(next.text, { start: next.caretOffset, end: next.caretOffset });
    },
    [commitContent],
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

  const handleImageUploaded = useCallback(
    (markdownSnippet: string) => {
      const prev = draftContentRef.current;
      const next = !prev
        ? markdownSnippet
        : prev.endsWith('\n')
          ? `${prev}${markdownSnippet}`
          : `${prev}\n${markdownSnippet}`;
      commitContent(next, { start: next.length, end: next.length });
      setTimeout(() => bodyInputRef.current?.focus(), 60);
    },
    [commitContent],
  );

  const { isUploading, pickAndUpload } = useNodeImageUpload({
    onUploaded: handleImageUploaded,
  });

  const visible = Boolean(target);

  const [keyboardHeight, setKeyboardHeight] = useState(0);
  useEffect(() => {
    if (!visible) {
      setKeyboardHeight(0);
      return;
    }
    const showEvent = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvent = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';
    const animate = (duration?: number) => {
      LayoutAnimation.configureNext({
        duration: duration && duration > 0 ? duration : 250,
        update: { type: LayoutAnimation.Types.keyboard },
      });
    };
    const showSub = Keyboard.addListener(showEvent, (e) => {
      animate(e.duration);
      setKeyboardHeight(e.endCoordinates.height);
    });
    const hideSub = Keyboard.addListener(hideEvent, (e) => {
      animate(e.duration);
      setKeyboardHeight(0);
    });
    return () => {
      showSub.remove();
      hideSub.remove();
    };
  }, [visible]);

  const isTopicMode = target?.mode === 'topic';
  const canSave =
    !submitting &&
    !isUploading &&
    draftContent.trim().length > 0 &&
    (!isTopicMode || draftTitle.trim().length > 0);

  const headerTitle = isTopicMode
    ? '编辑主题'
    : target?.floor
      ? `编辑回复 #${target.floor}`
      : '编辑回复';

  const isDirty = Boolean(
    target &&
    (draftContent !== (target.initialContent ?? '') ||
      (isTopicMode && draftTitle !== (target.initialTitle ?? ''))),
  );

  const requestClose = () => {
    if (submitting) return;
    if (!isDirty) {
      onClose();
      return;
    }
    if (Platform.OS === 'ios') {
      ActionSheetIOS.showActionSheetWithOptions(
        {
          options: ['放弃修改', '继续编辑'],
          destructiveButtonIndex: 0,
          cancelButtonIndex: 1,
        },
        (idx) => {
          if (idx === 0) onClose();
        },
      );
      return;
    }
    Alert.alert('放弃修改？', '未保存的内容将丢失', [
      { text: '继续编辑', style: 'cancel' },
      { text: '放弃修改', style: 'destructive', onPress: onClose },
    ]);
  };

  const hasLiquidGlass = Platform.OS === 'ios' && isLiquidGlassAvailable();

  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={requestClose}
    >
      <View
        style={[
          styles.root,
          {
            backgroundColor: colors.card,
            paddingBottom: Platform.OS === 'ios' ? 0 : keyboardHeight,
          },
        ]}
      >
        {Platform.OS === 'ios' ? (
          <View style={styles.grabberWrap}>
            <View
              style={[
                styles.grabberPill,
                {
                  backgroundColor: colors.isDark
                    ? 'rgba(255, 255, 255, 0.24)'
                    : 'rgba(60, 60, 67, 0.24)',
                },
              ]}
            />
          </View>
        ) : null}

        <View
          style={[
            styles.header,
            {
              borderBottomColor: colors.divider,
              paddingTop: Platform.OS === 'android' ? Math.max(insets.top, 12) : 6,
            },
          ]}
        >
          <Pressable
            hitSlop={10}
            disabled={submitting}
            onPress={requestClose}
            accessibilityRole="button"
            accessibilityLabel="取消编辑"
            style={({ pressed }) => [pressed && { opacity: 0.65 }]}
          >
            {hasLiquidGlass ? (
              <GlassView
                glassEffectStyle="regular"
                isInteractive
                colorScheme={colors.isDark ? 'dark' : 'light'}
                style={styles.iosCircleToolbarBtn}
              >
                <SymbolView name="xmark" size={15} tintColor={colors.textPrimary} />
              </GlassView>
            ) : Platform.OS === 'ios' ? (
              <View style={[styles.iosCircleToolbarBtn, { backgroundColor: colors.surface2 }]}>
                <SymbolView name="xmark" size={15} tintColor={colors.textSecondary} />
              </View>
            ) : (
              <View style={styles.sideBtn}>
                <Text style={[typography.body, { color: colors.textSecondary }]}>取消</Text>
              </View>
            )}
          </Pressable>

          <Text style={[typography.navTitle, { color: colors.textPrimary }]}>{headerTitle}</Text>

          <Pressable
            hitSlop={10}
            disabled={!canSave}
            accessibilityRole="button"
            accessibilityLabel="保存修改"
            accessibilityState={{ disabled: !canSave, busy: submitting }}
            onPress={() => {
              void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
              onSubmit({
                title: isTopicMode ? draftTitle.trim() : undefined,
                content: draftContent,
              });
            }}
            style={({ pressed }) => [
              styles.savePill,
              {
                backgroundColor: canSave
                  ? pressed
                    ? colors.brandPressed
                    : colors.brand
                  : colors.surface2,
              },
            ]}
          >
            {submitting ? (
              <ActivityIndicator size="small" color="#FFFFFF" />
            ) : Platform.OS === 'ios' ? (
              <View style={styles.iosSaveInner}>
                <SymbolView
                  name="checkmark"
                  size={13}
                  weight="bold"
                  tintColor={canSave ? '#FFFFFF' : colors.textTertiary}
                />
                <Text
                  style={[
                    typography.button,
                    {
                      fontSize: 14,
                      color: canSave ? '#FFFFFF' : colors.textTertiary,
                    },
                  ]}
                >
                  保存
                </Text>
              </View>
            ) : (
              <Text
                style={[
                  typography.button,
                  {
                    fontSize: 14,
                    color: canSave ? '#FFFFFF' : colors.textTertiary,
                  },
                ]}
              >
                保存
              </Text>
            )}
          </Pressable>
        </View>

        {isTopicMode ? (
          <View style={[styles.titleBox, { borderBottomColor: colors.divider }]}>
            <TextInput
              value={draftTitle}
              onChangeText={setDraftTitle}
              onFocus={() => setStickerPanelOpen(false)}
              editable={!submitting}
              placeholder="主题标题"
              placeholderTextColor={colors.textTertiary}
              maxLength={120}
              style={[typography.postTitle, styles.titleInput, { color: colors.textPrimary }]}
            />
          </View>
        ) : null}

        <TextInput
          ref={bodyInputRef}
          autoFocus
          multiline
          editable={!submitting}
          value={draftContent}
          onChangeText={handleBodyChangeText}
          onFocus={() => setStickerPanelOpen(false)}
          onSelectionChange={(e) => {
            bodySelectionRef.current = e.nativeEvent.selection;
          }}
          placeholder={isTopicMode ? '编辑主题正文（支持 Markdown）...' : '修改你的回复内容...'}
          placeholderTextColor={colors.textTertiary}
          textAlignVertical="top"
          style={[
            typography.body,
            styles.bodyInput,
            {
              color: colors.textPrimary,
              paddingBottom:
                Platform.OS === 'ios'
                  ? keyboardHeight > 0
                    ? keyboardHeight + 68
                    : 88
                  : spacing.md,
            },
          ]}
        />

        {/* iOS 真原生液态玻璃悬浮 Markdown 工具栏（与发布新主题完全统一） */}
        <MarkdownToolbar
          onAction={handleMarkdownAction}
          showUploadImage={ENABLE_IMAGE_UPLOAD}
          isUploadingImage={isUploading}
          onUploadImage={() => void pickAndUpload()}
          onToggleStickerPanel={handleToggleStickerPanel}
          stickerPanelOpen={stickerPanelOpen}
          onOpenBase64={() => setBase64ModalOpen(true)}
          onUndo={handleUndo}
          onRedo={handleRedo}
          canUndo={historyFlags.canUndo}
          canRedo={historyFlags.canRedo}
          onDismissKeyboard={() => {
            Keyboard.dismiss();
            setStickerPanelOpen(false);
          }}
        />

        {stickerPanelOpen ? (
          <NodeSeekStickerPanel
            onSelectSticker={handleSelectSticker}
            onClose={() => setStickerPanelOpen(false)}
            bottomInset={Math.max(insets.bottom, 10)}
          />
        ) : null}

        <LinkInsertModal
          visible={linkModalOpen}
          initialLabel={linkInitialLabel}
          onClose={() => setLinkModalOpen(false)}
          onConfirm={(label, url) => {
            const mut = insertLink(draftContentRef.current, bodySelectionRef.current, label, url);
            commitContent(mut.text, mut.selection);
            setLinkModalOpen(false);
          }}
        />

        <Base64EncodeModal
          visible={base64ModalOpen}
          onClose={() => setBase64ModalOpen(false)}
          onConfirm={(encoded) => {
            const mut = insertAtSelection(
              draftContentRef.current,
              bodySelectionRef.current,
              encoded,
            );
            commitContent(mut.text, mut.selection);
            setBase64ModalOpen(false);
          }}
        />
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  grabberWrap: {
    alignItems: 'center',
    paddingTop: 7,
    paddingBottom: 2,
  },
  grabberPill: {
    width: 36,
    height: 5,
    borderRadius: 2.5,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.lg,
    paddingBottom: 11,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  iosCircleToolbarBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  iosSaveInner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  sideBtn: {
    minWidth: 52,
    minHeight: 44,
    justifyContent: 'center',
  },
  savePill: {
    minWidth: 64,
    height: 34,
    paddingHorizontal: 14,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  titleBox: {
    paddingHorizontal: spacing.lg,
    paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  titleInput: {
    paddingVertical: 2,
  },
  bodyInput: {
    flex: 1,
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.md,
    lineHeight: 23,
  },
});
