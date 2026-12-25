import {
  Button as SwiftUIButton,
  Host as SwiftUIHost,
  HStack as SwiftUIHStack,
  Image as SwiftUIImage,
  Menu as SwiftUIMenu,
  ProgressView as SwiftUIProgressView,
  Text as SwiftUIText,
} from '@expo/ui/swift-ui';
import {
  buttonStyle,
  contentShape,
  disabled,
  font,
  foregroundStyle,
  frame,
  lineLimit,
  menuOrder,
  padding,
  shapes,
} from '@expo/ui/swift-ui/modifiers';
import { GlassContainer, GlassView, isLiquidGlassAvailable } from 'expo-glass-effect';
import * as Haptics from 'expo-haptics';
import { SymbolView } from 'expo-symbols';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Dimensions,
  Keyboard,
  Platform,
  Pressable,
  StyleSheet,
  View,
  type KeyboardEvent,
  type KeyboardMetrics,
} from 'react-native';
import Animated, {
  Easing,
  KeyboardState,
  useAnimatedKeyboard,
  useAnimatedReaction,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import type {
  MarkdownFormatAction,
  MarkdownToolbarProps,
} from '@/components/MarkdownToolbar.types';
import { useAppTheme } from '@/theme/ThemeProvider';
import { spacing } from '@/theme/tokens';

const TOOLBAR_HEIGHT = 44;
const KEYBOARD_EASING = Easing.bezier(0.22, 1, 0.36, 1);

function getKeyboardOverlapHeight(metrics: KeyboardMetrics | null | undefined): number {
  if (!metrics || metrics.height <= 0) {
    return 0;
  }
  const windowHeight = Dimensions.get('window').height;
  return Math.max(0, Math.min(metrics.height, windowHeight - metrics.screenY));
}

function IosFloatingBarBody({
  onAction,
  onUploadImage,
  isUploadingImage = false,
  showUploadImage = false,
  onToggleStickerPanel,
  stickerPanelOpen = false,
  onOpenBase64,
  onUndo,
  onRedo,
  canUndo,
  canRedo,
  onDismissKeyboard,
  keyboardVisible,
}: MarkdownToolbarProps & { keyboardVisible: boolean }) {
  const { colors } = useAppTheme();
  const useLiquidGlass = isLiquidGlassAvailable();
  const glassColorScheme = colors.isDark ? 'dark' : 'light';

  const triggerAction = useCallback(
    (action: MarkdownFormatAction) => {
      void Haptics.selectionAsync();
      onAction(action);
    },
    [onAction],
  );

  const handleUploadImage = useCallback(() => {
    if (!onUploadImage || isUploadingImage) return;
    void Haptics.selectionAsync();
    onUploadImage();
  }, [isUploadingImage, onUploadImage]);

  const handleToggleStickers = useCallback(() => {
    if (!onToggleStickerPanel) return;
    onToggleStickerPanel();
  }, [onToggleStickerPanel]);

  const handleOpenBase64 = useCallback(() => {
    void Haptics.selectionAsync();
    onOpenBase64();
  }, [onOpenBase64]);

  const handleUndo = useCallback(() => {
    if (!canUndo) return;
    void Haptics.selectionAsync();
    onUndo();
  }, [canUndo, onUndo]);

  const handleRedo = useCallback(() => {
    if (!canRedo) return;
    void Haptics.selectionAsync();
    onRedo();
  }, [canRedo, onRedo]);

  const itemFrameModifiers = useMemo(
    () => [
      frame({ height: TOOLBAR_HEIGHT }),
      frame({ maxWidth: Infinity }),
      contentShape(shapes.rectangle()),
    ],
    [],
  );

  const plainButtonModifiers = useMemo(
    () => [buttonStyle('plain'), ...itemFrameModifiers],
    [itemFrameModifiers],
  );

  const menuModifiers = useMemo(
    () => [...itemFrameModifiers, menuOrder('fixed')],
    [itemFrameModifiers],
  );

  const undoMenuModifiers = useMemo(
    () => [...itemFrameModifiers, menuOrder('fixed'), disabled(!canUndo && !canRedo)],
    [canRedo, canUndo, itemFrameModifiers],
  );

  const swiftContent = (
    <SwiftUIHost ignoreSafeArea="all" colorScheme={glassColorScheme} style={styles.swiftHost}>
      <SwiftUIHStack
        spacing={0}
        alignment="center"
        modifiers={[
          frame({ height: TOOLBAR_HEIGHT }),
          frame({ maxWidth: Infinity }),
          padding({ horizontal: 6 }),
        ]}
      >
        {showUploadImage && onUploadImage ? (
          isUploadingImage ? (
            <SwiftUIProgressView modifiers={itemFrameModifiers} />
          ) : (
            <SwiftUIButton modifiers={plainButtonModifiers} onPress={handleUploadImage}>
              <SwiftUIImage
                systemName="photo"
                size={16}
                color={colors.brand}
                modifiers={itemFrameModifiers}
              />
            </SwiftUIButton>
          )
        ) : null}

        {onToggleStickerPanel ? (
          <SwiftUIButton modifiers={plainButtonModifiers} onPress={handleToggleStickers}>
            <SwiftUIImage
              systemName={stickerPanelOpen ? 'keyboard' : 'face.smiling'}
              size={16}
              color={colors.brand}
              modifiers={itemFrameModifiers}
            />
          </SwiftUIButton>
        ) : null}

        <SwiftUIMenu
          modifiers={menuModifiers}
          label={
            <SwiftUIText
              modifiers={[
                font({ size: 15, weight: 'bold' }),
                foregroundStyle(colors.textPrimary),
                ...itemFrameModifiers,
              ]}
            >
              H
            </SwiftUIText>
          }
        >
          <SwiftUIButton
            label="一级标题"
            systemImage="textformat.size.larger"
            onPress={() => triggerAction('heading-1')}
          />
          <SwiftUIButton
            label="二级标题"
            systemImage="textformat.size"
            onPress={() => triggerAction('heading-2')}
          />
          <SwiftUIButton
            label="三级标题"
            systemImage="textformat.size.smaller"
            onPress={() => triggerAction('heading-3')}
          />
        </SwiftUIMenu>

        <SwiftUIMenu
          modifiers={menuModifiers}
          label={
            <SwiftUIImage
              systemName="list.bullet"
              size={16}
              color={colors.textPrimary}
              modifiers={itemFrameModifiers}
            />
          }
        >
          <SwiftUIButton
            label="无序列表"
            systemImage="list.bullet"
            onPress={() => triggerAction('unordered-list')}
          />
          <SwiftUIButton
            label="有序列表"
            systemImage="list.number"
            onPress={() => triggerAction('ordered-list')}
          />
        </SwiftUIMenu>

        <SwiftUIMenu
          modifiers={menuModifiers}
          label={
            <SwiftUIText
              modifiers={[
                font({ size: 14, weight: 'semibold' }),
                foregroundStyle(colors.textPrimary),
                ...itemFrameModifiers,
              ]}
            >
              Aa
            </SwiftUIText>
          }
        >
          <SwiftUIButton label="粗体" systemImage="bold" onPress={() => triggerAction('bold')} />
          <SwiftUIButton
            label="斜体"
            systemImage="italic"
            onPress={() => triggerAction('italic')}
          />
          <SwiftUIButton
            label="删除线"
            systemImage="strikethrough"
            onPress={() => triggerAction('strikethrough')}
          />
        </SwiftUIMenu>

        <SwiftUIMenu
          modifiers={menuModifiers}
          label={
            <SwiftUIImage
              systemName="chevron.left.forwardslash.chevron.right"
              size={14}
              color={colors.textPrimary}
              modifiers={itemFrameModifiers}
            />
          }
        >
          <SwiftUIButton
            label="行内代码"
            systemImage="chevron.left.forwardslash.chevron.right"
            onPress={() => triggerAction('code')}
          />
          <SwiftUIButton
            label="代码块"
            systemImage="terminal"
            onPress={() => triggerAction('codeblock')}
          />
        </SwiftUIMenu>

        <SwiftUIButton modifiers={plainButtonModifiers} onPress={() => triggerAction('quote')}>
          <SwiftUIImage
            systemName="quote.opening"
            size={15}
            color={colors.textPrimary}
            modifiers={itemFrameModifiers}
          />
        </SwiftUIButton>

        <SwiftUIButton modifiers={plainButtonModifiers} onPress={() => triggerAction('divider')}>
          <SwiftUIImage
            systemName="minus"
            size={15}
            color={colors.textPrimary}
            modifiers={itemFrameModifiers}
          />
        </SwiftUIButton>

        <SwiftUIButton modifiers={plainButtonModifiers} onPress={() => triggerAction('link')}>
          <SwiftUIImage
            systemName="link"
            size={16}
            color={colors.textPrimary}
            modifiers={itemFrameModifiers}
          />
        </SwiftUIButton>

        <SwiftUIButton modifiers={plainButtonModifiers} onPress={handleOpenBase64}>
          <SwiftUIText
            modifiers={[
              font({ size: 11, weight: 'bold', design: 'monospaced' }),
              lineLimit(1),
              foregroundStyle(colors.brand),
              ...itemFrameModifiers,
            ]}
          >
            B64
          </SwiftUIText>
        </SwiftUIButton>

        <SwiftUIMenu
          onPrimaryAction={canUndo ? handleUndo : undefined}
          modifiers={undoMenuModifiers}
          label={
            <SwiftUIImage
              systemName="arrow.uturn.backward"
              size={15}
              color={!canUndo && !canRedo ? colors.textTertiary : colors.textPrimary}
              modifiers={itemFrameModifiers}
            />
          }
        >
          <SwiftUIButton
            label="撤销"
            systemImage="arrow.uturn.backward"
            modifiers={[disabled(!canUndo)]}
            onPress={handleUndo}
          />
          <SwiftUIButton
            label="重做"
            systemImage="arrow.uturn.forward"
            modifiers={[disabled(!canRedo)]}
            onPress={handleRedo}
          />
        </SwiftUIMenu>
      </SwiftUIHStack>
    </SwiftUIHost>
  );

  const mainPill = useLiquidGlass ? (
    <GlassView
      glassEffectStyle="regular"
      isInteractive
      colorScheme={glassColorScheme}
      style={styles.glassPill}
    >
      {swiftContent}
    </GlassView>
  ) : (
    <View
      style={[styles.fallbackPill, { backgroundColor: colors.card, borderColor: colors.divider }]}
    >
      {swiftContent}
    </View>
  );

  const dismissBtnContent = (
    <Pressable
      onPress={() => {
        void Haptics.selectionAsync();
        onDismissKeyboard();
      }}
      accessibilityRole="button"
      accessibilityLabel="收起键盘"
      style={({ pressed }) => [styles.dismissPress, { opacity: pressed ? 0.65 : 1 }]}
    >
      <SymbolView name="keyboard.chevron.compact.down" size={18} tintColor={colors.textSecondary} />
    </Pressable>
  );

  const dismissCircle = keyboardVisible ? (
    useLiquidGlass ? (
      <GlassView
        glassEffectStyle="regular"
        isInteractive
        colorScheme={glassColorScheme}
        style={styles.glassCircle}
      >
        {dismissBtnContent}
      </GlassView>
    ) : (
      <View
        style={[
          styles.fallbackCircle,
          { backgroundColor: colors.card, borderColor: colors.divider },
        ]}
      >
        {dismissBtnContent}
      </View>
    )
  ) : null;

  if (useLiquidGlass) {
    return (
      <GlassContainer spacing={8} style={styles.floatingRow}>
        {mainPill}
        {dismissCircle}
      </GlassContainer>
    );
  }

  return (
    <View style={styles.floatingRow}>
      {mainPill}
      {dismissCircle}
    </View>
  );
}

function IphoneAnimatedFloatingToolbar(
  props: MarkdownToolbarProps & { keyboardVisible: boolean; bottomSafeInset: number },
) {
  const keyboard = useAnimatedKeyboard();
  const initialKbHeight = getKeyboardOverlapHeight(Keyboard.metrics());
  const reportedHeight = useSharedValue(initialKbHeight);
  const isKeyboardOpen = useSharedValue(initialKbHeight > 0);
  const keyboardEventGen = useSharedValue(0);
  const animatedOpenBaseline = useSharedValue(0);
  const isInteractiveDragging = useSharedValue(false);
  const targetHeightRef = useRef(initialKbHeight);
  const genRef = useRef(0);

  useEffect(() => {
    const bumpGen = () => {
      genRef.current += 1;
      keyboardEventGen.set(genRef.current);
    };

    const syncToMetrics = (metrics: KeyboardMetrics | null | undefined, durationMs: number) => {
      const nextHeight = getKeyboardOverlapHeight(metrics);
      targetHeightRef.current = nextHeight;
      isKeyboardOpen.set(nextHeight > 0);
      bumpGen();
      reportedHeight.set(
        withTiming(nextHeight, {
          duration: durationMs,
          easing: KEYBOARD_EASING,
        }),
      );
    };

    const handleWillShowOrChangeFrame = (event: KeyboardEvent) => {
      const duration = event.duration > 0 ? event.duration : 250;
      syncToMetrics(event.endCoordinates, duration);
    };

    const handleDidShowOrChangeFrame = (event: KeyboardEvent) => {
      const nextHeight = getKeyboardOverlapHeight(event.endCoordinates);
      isKeyboardOpen.set(nextHeight > 0);
      if (Math.abs(targetHeightRef.current - nextHeight) > 0.5) {
        syncToMetrics(event.endCoordinates, 120);
      }
    };

    const handleWillHide = (event: KeyboardEvent) => {
      const duration = event.duration > 0 ? event.duration : 250;
      targetHeightRef.current = 0;
      isKeyboardOpen.set(false);
      bumpGen();
      if ('startCoordinates' in event) {
        const startHeight = getKeyboardOverlapHeight(event.startCoordinates);
        if (startHeight > 0 && startHeight < reportedHeight.get()) {
          reportedHeight.set(startHeight);
        }
      }
      reportedHeight.set(
        withTiming(0, {
          duration,
          easing: KEYBOARD_EASING,
        }),
      );
    };

    const handleDidHide = () => {
      targetHeightRef.current = 0;
      isKeyboardOpen.set(false);
      bumpGen();
      reportedHeight.set(0);
    };

    const subscriptions = [
      Keyboard.addListener('keyboardWillShow', handleWillShowOrChangeFrame),
      Keyboard.addListener('keyboardWillChangeFrame', handleWillShowOrChangeFrame),
      Keyboard.addListener('keyboardDidShow', handleDidShowOrChangeFrame),
      Keyboard.addListener('keyboardDidChangeFrame', handleDidShowOrChangeFrame),
      Keyboard.addListener('keyboardWillHide', handleWillHide),
      Keyboard.addListener('keyboardDidHide', handleDidHide),
    ];

    return () => {
      for (const sub of subscriptions) {
        sub.remove();
      }
    };
  }, [isKeyboardOpen, keyboardEventGen, reportedHeight]);

  useAnimatedReaction(
    () => ({
      state: keyboard.state.value,
      height: keyboard.height.value,
      open: isKeyboardOpen.value,
      gen: keyboardEventGen.value,
    }),
    (curr, prev) => {
      if (!curr.open || curr.state === KeyboardState.CLOSED) {
        isInteractiveDragging.set(false);
        animatedOpenBaseline.set(0);
      } else if (curr.gen !== prev?.gen) {
        isInteractiveDragging.set(false);
        if (curr.state === KeyboardState.OPEN) {
          animatedOpenBaseline.set(curr.height > 0 ? curr.height : 0);
        }
      } else if (curr.state === KeyboardState.OPEN) {
        isInteractiveDragging.set(false);
        animatedOpenBaseline.set(curr.height > 0 ? curr.height : 0);
      } else if (curr.state === KeyboardState.CLOSING && animatedOpenBaseline.value > 0) {
        isInteractiveDragging.set(true);
      }
    },
  );

  const animatedStyle = useAnimatedStyle(() => {
    let kbHeight = reportedHeight.value;
    if (
      isKeyboardOpen.value &&
      isInteractiveDragging.value &&
      animatedOpenBaseline.value > 0 &&
      keyboard.height.value < animatedOpenBaseline.value
    ) {
      const dragDelta = animatedOpenBaseline.value - keyboard.height.value;
      kbHeight = Math.max(0, reportedHeight.value - dragDelta);
    }
    const gap = Math.min(1, kbHeight / 24) * spacing.sm;
    return {
      bottom: Math.max(props.bottomSafeInset, kbHeight + gap),
    };
  }, [props.bottomSafeInset]);

  return (
    <Animated.View pointerEvents="box-none" style={[styles.floatingOverlay, animatedStyle]}>
      <IosFloatingBarBody {...props} />
    </Animated.View>
  );
}

export function MarkdownToolbar(props: MarkdownToolbarProps) {
  const insets = useSafeAreaInsets();
  const [keyboardVisible, setKeyboardVisible] = useState(
    () => getKeyboardOverlapHeight(Keyboard.metrics()) > 0,
  );

  useEffect(() => {
    const handleShow = () => setKeyboardVisible(true);
    const handleHide = () => setKeyboardVisible(false);
    const handleChangeFrame = (event: KeyboardEvent) => {
      setKeyboardVisible(getKeyboardOverlapHeight(event.endCoordinates) > 0);
    };
    const subscriptions = [
      Keyboard.addListener('keyboardWillShow', handleShow),
      Keyboard.addListener('keyboardDidShow', handleShow),
      Keyboard.addListener('keyboardWillChangeFrame', handleChangeFrame),
      Keyboard.addListener('keyboardWillHide', handleHide),
      Keyboard.addListener('keyboardDidHide', handleHide),
    ];
    return () => {
      for (const sub of subscriptions) {
        sub.remove();
      }
    };
  }, []);

  const bottomSafeInset = Math.max(insets.bottom, spacing.sm);
  const isPad = Platform.OS === 'ios' && Platform.isPad;

  if (!isPad) {
    return (
      <IphoneAnimatedFloatingToolbar
        {...props}
        keyboardVisible={keyboardVisible}
        bottomSafeInset={bottomSafeInset}
      />
    );
  }

  return (
    <View
      pointerEvents="box-none"
      style={[styles.floatingOverlay, { bottom: keyboardVisible ? spacing.sm : bottomSafeInset }]}
    >
      <IosFloatingBarBody {...props} keyboardVisible={keyboardVisible} />
    </View>
  );
}

const styles = StyleSheet.create({
  floatingOverlay: {
    position: 'absolute',
    left: 0,
    right: 0,
    paddingHorizontal: spacing.md,
    paddingTop: spacing.xs,
  },
  floatingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  glassPill: {
    flex: 1,
    height: TOOLBAR_HEIGHT,
    borderRadius: TOOLBAR_HEIGHT / 2,
    overflow: 'hidden',
  },
  fallbackPill: {
    flex: 1,
    height: TOOLBAR_HEIGHT,
    borderRadius: TOOLBAR_HEIGHT / 2,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
    shadowColor: '#000',
    shadowOpacity: 0.1,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 2 },
  },
  swiftHost: {
    flex: 1,
    height: TOOLBAR_HEIGHT,
  },
  glassCircle: {
    width: TOOLBAR_HEIGHT,
    height: TOOLBAR_HEIGHT,
    borderRadius: TOOLBAR_HEIGHT / 2,
    overflow: 'hidden',
  },
  fallbackCircle: {
    width: TOOLBAR_HEIGHT,
    height: TOOLBAR_HEIGHT,
    borderRadius: TOOLBAR_HEIGHT / 2,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
    shadowColor: '#000',
    shadowOpacity: 0.1,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 2 },
  },
  dismissPress: {
    width: TOOLBAR_HEIGHT,
    height: TOOLBAR_HEIGHT,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
