import { usePathname } from 'expo-router';
import {
  Drawer,
  getDrawerStatusFromState,
  type DrawerContentComponentProps,
} from 'expo-router/drawer';
import React, { useCallback, useEffect, useState } from 'react';
import { View } from 'react-native';
import { useSharedValue } from 'react-native-reanimated';

import { AppDrawerContent } from '@/components/AppDrawerContent';
import { useAppTheme } from '@/theme/ThemeProvider';
import { configureDrawerGesture, DrawerPanContext, type DrawerPanRef } from '@/utils/drawerGesture';
import {
  onDrawerGestureEnd,
  onDrawerGestureStart,
  registerAppDrawerOpener,
} from '@/utils/drawerGestureGuard';
import { SWIPE_EDGE_WIDTH, SWIPE_MIN_DISTANCE, type SwipeStart } from '@/utils/drawerSwipe';

const TOP_LEVEL_TAB_PATHS = new Set(['/', '/nodes', '/notifications', '/me', '/search']);
const DRAWER_PREMOUNT_DELAY_MS = 1_200;

/**
 * 延迟抽屉重内容的冷启动首帧挂载：
 * 用户打开抽屉时立即同步挂载，或冷启动 1.2s 后静默预挂载，避免首帧额外渲染整棵抽屉子树。
 */
const DeferredDrawerContent = React.memo(function DeferredDrawerContent(
  props: DrawerContentComponentProps,
) {
  const { colors } = useAppTheme();
  const isOpen = getDrawerStatusFromState(props.state, 'closed') === 'open';
  const [mounted, setMounted] = useState(isOpen);

  if (isOpen && !mounted) {
    setMounted(true);
  }

  useEffect(() => {
    if (mounted) return;
    const timer = setTimeout(() => {
      setMounted(true);
    }, DRAWER_PREMOUNT_DELAY_MS);
    return () => clearTimeout(timer);
  }, [mounted]);

  if (!mounted) {
    return <View style={{ flex: 1, backgroundColor: colors.card }} />;
  }

  return <AppDrawerContent {...props} />;
});

export default function DrawerLayout() {
  const { colors } = useAppTheme();
  const pathname = usePathname();
  const isTopLevelTab = TOP_LEVEL_TAB_PATHS.has(pathname);
  const drawerPan = React.useRef<DrawerPanRef['current']>(undefined);
  const start = useSharedValue<SwipeStart>({ x: 0, y: 0, time: 0 });

  const drawerNavRef = React.useRef<{ dispatch: (action: { type: string }) => void } | null>(null);

  React.useEffect(() => {
    return registerAppDrawerOpener(() => {
      drawerNavRef.current?.dispatch({ type: 'OPEN_DRAWER' });
    });
  }, []);

  const renderDrawerContent = useCallback((props: DrawerContentComponentProps) => {
    drawerNavRef.current = props.navigation;
    return <DeferredDrawerContent {...props} />;
  }, []);

  return (
    <DrawerPanContext.Provider value={drawerPan}>
      <Drawer
        drawerContent={renderDrawerContent}
        screenListeners={{
          gestureStart: () => onDrawerGestureStart(),
          gestureEnd: () => onDrawerGestureEnd(),
          gestureCancel: () => onDrawerGestureEnd(),
          transitionStart: () => onDrawerGestureStart(),
          transitionEnd: () => onDrawerGestureEnd(),
        }}
        screenOptions={{
          headerShown: false,
          // Qingbo / X 1:1 push-aside drawer physics:
          // Main card stays full-height and slides right by 320pt with zero dark dimming overlay.
          sceneStyle: { backgroundColor: colors.card },
          drawerPosition: 'left',
          drawerType: 'slide',
          swipeEnabled: isTopLevelTab,
          swipeEdgeWidth: SWIPE_EDGE_WIDTH,
          swipeMinDistance: SWIPE_MIN_DISTANCE,
          overlayColor: 'transparent',
          drawerStyle: {
            left: 0,
            width: 320,
            backgroundColor: colors.card,
            borderRightWidth: 0,
          },
        }}
      >
        <Drawer.Screen
          name="(tabs)"
          options={({ navigation }) => {
            const openFromFeed = () => {
              // 分页先识别时 Drawer 不会发出 gestureEnd，仍需拦截松手时的卡片点击。
              onDrawerGestureEnd();
              navigation.dispatch({ type: 'OPEN_DRAWER' });
            };
            return {
              title: 'NodeDock',
              configureGestureHandler: (gesture) =>
                configureDrawerGesture(
                  gesture,
                  start,
                  drawerPan,
                  pathname === '/' ? openFromFeed : undefined,
                ),
            };
          }}
        />
      </Drawer>
    </DrawerPanContext.Provider>
  );
}
