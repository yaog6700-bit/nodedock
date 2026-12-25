import { createContext, type RefObject } from 'react';
import { Platform } from 'react-native';
import {
  State,
  type GestureType,
  type LegacyPanGesture,
  type PanGesture,
} from 'react-native-gesture-handler';
import type { SharedValue } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import {
  drawerReleaseDistance,
  isMissedFeedSwipe,
  SWIPE_VERTICAL_TOLERANCE,
  type SwipeStart,
} from './drawerSwipe';

export type DrawerPanRef = RefObject<GestureType | undefined>;
export const DrawerPanContext = createContext<DrawerPanRef | null>(null);

export function configureDrawerGesture<T extends LegacyPanGesture | PanGesture>(
  gesture: T,
  start: SharedValue<SwipeStart>,
  drawerPan: DrawerPanRef,
  openFromFeed?: () => void,
): T {
  // SDK 58 的 Drawer 类型声明为 RNGH 3，实际使用 Gesture.Pan() 构建手势。
  if (!('failOffsetY' in gesture)) return gesture;

  if (Platform.OS === 'ios') gesture.withRef(drawerPan);

  // 只有抽屉关闭时才限定边缘宽度。左滑交给横向分页。
  const { hitSlop } = gesture.config;
  if (!hitSlop || typeof hitSlop !== 'object' || !('width' in hitSlop) || hitSlop.width == null) {
    return gesture;
  }

  gesture
    .activeOffsetX([-5, 3])
    .failOffsetX(-4)
    .failOffsetY([-SWIPE_VERTICAL_TOLERANCE, SWIPE_VERTICAL_TOLERANCE]);
  if (Platform.OS !== 'ios') return gesture;

  const { onBegin, onEnd } = gesture.handlers;
  gesture
    .onBegin((event) => {
      'worklet';
      start.set({ x: event.absoluteX, y: event.absoluteY, time: Date.now() });
      onBegin?.(event);
    })
    .onEnd((event, success) => {
      'worklet';
      const translationX = success ? drawerReleaseDistance(start.get(), event) : event.translationX;
      onEnd?.(translationX === event.translationX ? event : { ...event, translationX }, success);
    });

  if (openFromFeed) {
    gesture.onFinalize((event) => {
      'worklet';
      if (event.state === State.FAILED && isMissedFeedSwipe(start.get(), event, Date.now())) {
        scheduleOnRN(openFromFeed);
      }
    });
  }
  return gesture;
}
