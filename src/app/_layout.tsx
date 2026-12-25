import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { DarkTheme, DefaultTheme, Stack, ThemeProvider } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import React, { useEffect, useState } from 'react';
import { Platform } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { configureReanimatedLogger, ReanimatedLogLevel } from 'react-native-reanimated';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { isAbortError, NodeSeekApiError } from '@/api';
import { AgreementGate } from '@/components/AgreementGate';
import { Base64DecodeHost } from '@/components/Base64DecodeModal';
import { ClipboardLinkDetector } from '@/components/ClipboardLinkDetector';
import { CloudflareSilentVerifier } from '@/components/CloudflareSilentVerifier';
import { HomeSnapshotSync } from '@/components/HomeSnapshotSync';
import { MemberQuickCardHost } from '@/components/MemberQuickCardModal';
import { NodeSeekWebActionHost } from '@/components/NodeSeekWebActionHost';
import { UserListsSnapshotSync } from '@/components/UserListsSnapshotSync';
import { useDuo } from '@/hooks/useDuo';
import { useKeywordAlertForegroundCheck } from '@/hooks/useKeywordAlertForegroundCheck';
import { useNetworkRecovery } from '@/hooks/useNetworkRecovery';
import { useAutoCheckin } from '@/services/autoCheckin';
import { runLaunchHolidayWelcomeIfNeeded } from '@/services/holidayCelebration';
import { useImageCacheLimitOnLaunch } from '@/services/imageCacheLimit';
import { useLuckyDrawAutoCheck } from '@/services/luckyDrawAutoCheck';
import {
  useForegroundNotificationSync,
  useNotificationResponseHandler,
} from '@/services/backgroundNotifications';
import { useOneTimeStoreReviewPrompt } from '@/services/storeReview';
import { AuthProvider } from '@/store/AuthProvider';
import { BrowsingHistoryProvider } from '@/store/BrowsingHistoryProvider';
import { HomeTabsProvider } from '@/store/HomeTabsProvider';
import { ImageServiceProvider } from '@/store/ImageServiceProvider';
import { ModerationProvider } from '@/store/ModerationProvider';
import { NodeHistoryProvider } from '@/store/NodeHistoryProvider';
import { NodeImageProvider } from '@/store/NodeImageProvider';
import { ReadLaterProvider } from '@/store/readLater';
import { AppThemeProvider, useAppTheme } from '@/theme/ThemeProvider';
import { dismissNativeLaunchAnimation } from '@/utils/cookieBridge';
import { preloadHomeSnapshot } from '@/utils/homeSnapshotCache';
import { preloadUserListsSnapshot } from '@/utils/userListsSnapshotCache';
import { useHotTopicsWidgetSync, useNodeTopicsWidgetSync } from '@/widgets';

configureReanimatedLogger({
  level: ReanimatedLogLevel.warn,
  strict: false,
});

void SplashScreen.preventAutoHideAsync();
void preloadHomeSnapshot();
void preloadUserListsSnapshot();
SplashScreen.setOptions({
  fade: Platform.OS !== 'ios',
  duration: Platform.OS === 'ios' ? 0 : 220,
});

function AppBackgroundEffects() {
  useNetworkRecovery();
  useAutoCheckin();
  useLuckyDrawAutoCheck();
  useHotTopicsWidgetSync();
  useNodeTopicsWidgetSync();
  useNotificationResponseHandler();
  useForegroundNotificationSync();
  useKeywordAlertForegroundCheck();
  useOneTimeStoreReviewPrompt();
  useImageCacheLimitOnLaunch();
  return null;
}

function RootNavigator() {
  const { colors, isThemeReady } = useAppTheme();
  const { isDuo } = useDuo();
  const navigationBackgroundColor = isDuo ? colors.card : colors.canvas;

  useEffect(() => {
    if (isThemeReady) {
      const raf = requestAnimationFrame(() => {
        void SplashScreen.hideAsync();
        void dismissNativeLaunchAnimation();
      });
      const holidayTimer = setTimeout(() => {
        void runLaunchHolidayWelcomeIfNeeded();
      }, 950);
      return () => {
        cancelAnimationFrame(raf);
        clearTimeout(holidayTimer);
      };
    }
    // Safety fallback so launch never blocks if storage hydration stalls
    const fallbackTimer = setTimeout(() => {
      void SplashScreen.hideAsync();
      void dismissNativeLaunchAnimation();
    }, 450);
    return () => clearTimeout(fallbackTimer);
  }, [isThemeReady]);

  const navTheme = colors.isDark
    ? {
        ...DarkTheme,
        colors: {
          ...DarkTheme.colors,
          primary: colors.brand,
          background: navigationBackgroundColor,
          card: colors.tabBarBg,
          text: colors.textPrimary,
          border: colors.divider,
        },
      }
    : {
        ...DefaultTheme,
        colors: {
          ...DefaultTheme.colors,
          primary: colors.brand,
          background: navigationBackgroundColor,
          card: colors.tabBarBg,
          text: colors.textPrimary,
          border: colors.divider,
        },
      };

  return (
    <ThemeProvider value={navTheme}>
      <StatusBar style={colors.isDark ? 'light' : 'dark'} />
      <Stack
        screenOptions={{
          headerShadowVisible: false,
          headerStyle: { backgroundColor: colors.tabBarBg },
          headerTintColor: colors.textPrimary,
          contentStyle: { backgroundColor: navigationBackgroundColor },
        }}
      >
        <Stack.Screen name="(drawer)" options={{ headerShown: false }} />
        <Stack.Screen
          name="create-topic"
          options={{
            title: '发布新主题',
            presentation: 'modal',
          }}
        />
        <Stack.Screen
          name="nodeimage-config"
          options={{
            title: 'NodeImage 图床',
            presentation: 'modal',
          }}
        />
        <Stack.Screen
          name="app-icon"
          options={{
            title: '应用图标',
            ...(Platform.OS === 'ios'
              ? {
                  presentation: 'formSheet',
                  sheetAllowedDetents: [0.45, 0.75],
                  sheetGrabberVisible: true,
                }
              : {
                  headerBackButtonDisplayMode: 'minimal',
                }),
          }}
        />
        <Stack.Screen
          name="legal"
          options={{
            title: '隐私与条款',
            presentation: 'modal',
          }}
        />
        <Stack.Screen
          name="agreement"
          options={{
            title: '欢迎使用 NodeDock',
            headerShown: false,
            presentation: 'modal',
            gestureEnabled: false,
          }}
        />
        <Stack.Screen
          name="web-signin"
          options={{
            title: '登录 NodeSeek',
            presentation: 'modal',
          }}
        />
        <Stack.Screen
          name="in-app-browser"
          options={{
            headerShown: false,
            // Full-screen so scrolling a web page never triggers the sheet's swipe-to-dismiss.
            presentation: 'fullScreenModal',
          }}
        />
        <Stack.Screen
          name="edit-tabs"
          options={{
            title: '编辑首页标签',
            presentation: 'modal',
          }}
        />
      </Stack>
      <Base64DecodeHost />
      <MemberQuickCardHost />
      <NodeSeekWebActionHost />
      <CloudflareSilentVerifier />
      <AgreementGate />
      <ClipboardLinkDetector />
      <HomeSnapshotSync />
      <UserListsSnapshotSync />
      <AppBackgroundEffects />
    </ThemeProvider>
  );
}

export default function RootLayout() {
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            retry: (failureCount, error) => {
              if (isAbortError(error)) {
                return false;
              }
              if (error instanceof NodeSeekApiError) {
                if (
                  error.code === 'UNAUTHORIZED' ||
                  error.code === 'RATE_LIMITED' ||
                  error.code === 'CHALLENGE_REQUIRED'
                ) {
                  return false;
                }
                if (error.code === 'NETWORK_ERROR') {
                  return failureCount < 2;
                }
              }
              return failureCount < 1;
            },
            retryDelay: (attemptIndex) => Math.min(1000 * 2 ** attemptIndex, 2000),
            refetchOnWindowFocus: false,
          },
          mutations: {
            retry: false,
          },
        },
      }),
  );

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SafeAreaProvider>
        <QueryClientProvider client={queryClient}>
          <AuthProvider>
            <BrowsingHistoryProvider>
              <NodeHistoryProvider>
                <ReadLaterProvider>
                  <HomeTabsProvider>
                    <ImageServiceProvider>
                      <NodeImageProvider>
                        <ModerationProvider>
                          <AppThemeProvider>
                            <RootNavigator />
                          </AppThemeProvider>
                        </ModerationProvider>
                      </NodeImageProvider>
                    </ImageServiceProvider>
                  </HomeTabsProvider>
                </ReadLaterProvider>
              </NodeHistoryProvider>
            </BrowsingHistoryProvider>
          </AuthProvider>
        </QueryClientProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}
