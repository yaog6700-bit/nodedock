import Ionicons from '@react-native-vector-icons/ionicons';
import * as Haptics from 'expo-haptics';
import { router, Stack, useNavigation } from 'expo-router';
import { useVerticalBarEdgeIOS } from 'expo-status-bar';
import { SymbolView } from 'expo-symbols';
import React, { useCallback, useEffect, useMemo } from 'react';
import { Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { Tabs, useHeaderScrollY, type TabBarRenderProps } from 'react-native-collapsible-tab';
import Animated, { Extrapolation, interpolate, useAnimatedStyle } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useCurrentMember, type TopicSummary } from '@/api';
import { AvatarImage } from '@/components/AvatarImage';
import { FeedTabPanel } from '@/components/FeedTabPanel';
import { OfflineBanner } from '@/components/OfflineBanner';
import { HotTopicsHeader } from '@/components/HotTopicsHeader';
import { LiquidGlassTabBar } from '@/components/LiquidGlassTabBar';
import { SafeScreen } from '@/components/SafeScreen';
import { TopicListSkeleton } from '@/components/TopicListSkeleton';
import { useDuo } from '@/hooks/useDuo';
import { useHeaderlessScreenOptions } from '@/hooks/useHeaderlessScreenOptions';
import { useAuth } from '@/store/AuthProvider';
import { useDevicePrefs } from '@/store/devicePrefs';
import { useHomeTabs } from '@/store/HomeTabsProvider';
import { useAppTheme } from '@/theme/ThemeProvider';
import { spacing } from '@/theme/tokens';
import { triggerOpenAppDrawer } from '@/utils/drawerGestureGuard';
import {
  matchMemberForUsername,
  shouldFetchCurrentMemberForHome,
} from '@/utils/memberProfilePolicy';
import { scheduleTabBarScrollSync } from '@/utils/tabBarScrollSync';

const HOME_TAB_WINDOW_CONFIG = { ahead: 1, behind: 1 };
const HOME_HEADER_HEIGHT = 44;

function CollapsibleHomeTopBar({ children }: { children: React.ReactNode }) {
  const headerScrollY = useHeaderScrollY();
  const fadeStyle = useAnimatedStyle(() => ({
    opacity: interpolate(
      headerScrollY.value,
      [0, HOME_HEADER_HEIGHT * 0.85],
      [1, 0],
      Extrapolation.CLAMP,
    ),
  }));

  return <Animated.View style={fadeStyle}>{children}</Animated.View>;
}

interface HomeFeedContentProps {
  mode?: 'screen' | 'split-primary';
  selectedTopicId?: number | null;
  onSelectTopic?: (topic: TopicSummary) => void;
}

export function HomeFeedContent({
  mode = 'screen',
  selectedTopicId = null,
  onSelectTopic,
}: HomeFeedContentProps) {
  const isSplitPrimary = mode === 'split-primary';
  const screenOptions = useHeaderlessScreenOptions('首页', !isSplitPrimary);
  const { colors, typography, viewMode, showHotTopics } = useAppTheme();
  const { isDuo } = useDuo();
  const insets = useSafeAreaInsets();
  const verticalBarEdge = useVerticalBarEdgeIOS();
  const usesDuoRail = !isSplitPrimary && isDuo && verticalBarEdge !== null;
  const { isAuthenticated, webSession } = useAuth();
  const { listSwipeActions } = useDevicePrefs();
  const { tabs, defaultTabKey, isLoaded } = useHomeTabs();
  const localAvatar = webSession?.avatar;
  const { data: rawMember } = useCurrentMember({
    enabled: shouldFetchCurrentMemberForHome(localAvatar),
    deferOnColdStart: true,
  });
  const member = matchMemberForUsername(rawMember, webSession?.username);
  const memberAvatar = member?.avatar ?? localAvatar;
  const navigation = useNavigation();

  const tabsSignature = useMemo(() => tabs.map((t) => t.key).join('|'), [tabs]);

  useEffect(() => {
    if (isSplitPrimary || !isLoaded) return;
    scheduleTabBarScrollSync();
  }, [isLoaded, isSplitPrimary]);

  const handleOpenDrawer = useCallback(() => {
    void Haptics.selectionAsync();
    if (!triggerOpenAppDrawer()) {
      navigation.dispatch({ type: 'OPEN_DRAWER' });
    }
  }, [navigation]);

  const handleOpenEditTabs = useCallback(() => {
    void Haptics.selectionAsync();
    router.push('/edit-tabs');
  }, []);

  const handleCreateTopic = useCallback(() => {
    void Haptics.selectionAsync();
    router.push('/create-topic');
  }, []);

  const useCenteredHeaderTitle = !isSplitPrimary && !usesDuoRail && Platform.OS === 'ios';

  const homeHeaderRow = useMemo(
    () => (
      <View
        style={[
          styles.homeHeader,
          {
            backgroundColor: colors.card,
          },
        ]}
      >
        <Pressable
          hitSlop={8}
          onPress={handleOpenDrawer}
          accessibilityRole="button"
          accessibilityLabel={isAuthenticated ? '打开用户菜单' : '登录和用户菜单'}
          style={({ pressed }) => [styles.headerActionButton, pressed && { opacity: 0.7 }]}
        >
          {isAuthenticated && memberAvatar ? (
            <AvatarImage
              uri={memberAvatar}
              style={[
                styles.avatarImage,
                { backgroundColor: colors.surface2, borderColor: colors.divider },
              ]}
              iconSize={15}
              transition={150}
            />
          ) : Platform.OS === 'ios' ? (
            <SymbolView name="person.crop.circle" size={26} tintColor={colors.textPrimary} />
          ) : (
            <Ionicons name="person-circle-outline" size={28} color={colors.textPrimary} />
          )}
        </Pressable>
        {useCenteredHeaderTitle ? (
          <>
            <Text
              pointerEvents="none"
              style={[
                typography.navTitle,
                styles.homeHeaderCenteredTitle,
                { color: colors.textPrimary },
              ]}
            >
              首页
            </Text>
            <View style={styles.homeHeaderSpacer} />
          </>
        ) : (
          <Text style={[typography.navTitle, styles.duoHeaderTitle, { color: colors.textPrimary }]}>
            首页
          </Text>
        )}
        {isAuthenticated ? (
          <Pressable
            hitSlop={8}
            onPress={handleCreateTopic}
            accessibilityRole="button"
            accessibilityLabel="发布新主题"
            style={({ pressed }) => [styles.headerActionButton, pressed && { opacity: 0.7 }]}
          >
            {Platform.OS === 'ios' ? (
              <SymbolView name="square.and.pencil" size={22} tintColor={colors.textPrimary} />
            ) : (
              <Ionicons name="create-outline" size={22} color={colors.textPrimary} />
            )}
          </Pressable>
        ) : null}
      </View>
    ),
    [
      colors.card,
      colors.divider,
      colors.surface2,
      colors.textPrimary,
      handleCreateTopic,
      handleOpenDrawer,
      isAuthenticated,
      memberAvatar,
      typography.navTitle,
      useCenteredHeaderTitle,
    ],
  );

  const renderHeader = useCallback(
    () => (
      <View style={{ backgroundColor: colors.card }}>
        <CollapsibleHomeTopBar>{homeHeaderRow}</CollapsibleHomeTopBar>
        {showHotTopics ? (
          <HotTopicsHeader onSelectTopic={isSplitPrimary ? onSelectTopic : undefined} />
        ) : null}
      </View>
    ),
    [colors.card, homeHeaderRow, isSplitPrimary, onSelectTopic, showHotTopics],
  );

  const renderTabBar = useCallback(
    (props: TabBarRenderProps) => (
      <LiquidGlassTabBar {...props} onPressEditTabs={handleOpenEditTabs} />
    ),
    [handleOpenEditTabs],
  );

  const feedBody = !isLoaded ? (
    <View style={styles.loadingBody}>
      {homeHeaderRow}
      <View style={[styles.loadingBody, { backgroundColor: colors.canvas }]}>
        <TopicListSkeleton
          count={6}
          style={viewMode === 'card' ? styles.loadingSkeletonCard : undefined}
        />
      </View>
    </View>
  ) : (
    <Tabs.Container
      key={tabsSignature}
      initialTabName={defaultTabKey}
      lazy
      windowConfig={HOME_TAB_WINDOW_CONFIG}
      pagerProps={{ scrollEnabled: !listSwipeActions }}
      renderHeader={renderHeader}
      renderTabBar={renderTabBar}
      headerBackgroundColor={colors.card}
      headerContainerStyle={[styles.headerContainer, { backgroundColor: colors.card }]}
      onTabChange={() => {
        void Haptics.selectionAsync();
        if (!isSplitPrimary) {
          scheduleTabBarScrollSync();
        }
      }}
    >
      {tabs.map((tab) => (
        <Tabs.Tab key={tab.key} name={tab.key} label={tab.label}>
          <FeedTabPanel
            feedKey={tab.key}
            selectedTopicId={isSplitPrimary ? selectedTopicId : null}
            onSelectTopic={isSplitPrimary ? onSelectTopic : undefined}
          />
        </Tabs.Tab>
      ))}
    </Tabs.Container>
  );

  if (isSplitPrimary) {
    return (
      <View style={[styles.splitContainer, { backgroundColor: colors.canvas }]}>{feedBody}</View>
    );
  }

  return (
    <SafeScreen>
      <Stack.Screen options={screenOptions} />
      <View style={{ height: insets.top, backgroundColor: colors.card }} />
      <OfflineBanner />
      {feedBody}
    </SafeScreen>
  );
}

const styles = StyleSheet.create({
  loadingBody: {
    flex: 1,
  },
  loadingSkeletonCard: {
    paddingTop: spacing.sm,
  },
  splitContainer: {
    flex: 1,
  },
  homeHeader: {
    height: HOME_HEADER_HEIGHT,
    flexDirection: 'row',
    alignItems: 'center',
    paddingLeft: 8,
    paddingRight: 8,
    gap: 6,
  },
  headerActionButton: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  duoHeaderTitle: {
    flex: 1,
  },
  homeHeaderCenteredTitle: {
    position: 'absolute',
    left: 56,
    right: 56,
    textAlign: 'center',
  },
  homeHeaderSpacer: {
    flex: 1,
  },
  avatarImage: {
    width: 28,
    height: 28,
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
  },
  headerContainer: {
    shadowOpacity: 0,
    elevation: 0,
  },
  tabBarRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  tabBarFlex: {
    flex: 1,
    overflow: 'hidden',
  },
  tabEditDivider: {
    width: StyleSheet.hairlineWidth,
    height: 18,
  },
  tabEditButton: {
    width: 42,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tabItem: {
    paddingHorizontal: 14,
  },
  tabLabel: {
    fontSize: 14,
    fontWeight: '600',
  },
});
