import { Stack } from 'expo-router';
import React from 'react';

import { useDuo } from '@/hooks/useDuo';
import { useAppTheme } from '@/theme/ThemeProvider';

export function TabStackLayout() {
  const { colors } = useAppTheme();
  const { isDuo } = useDuo();

  return (
    <Stack
      screenOptions={{
        headerShadowVisible: false,
        headerStyle: { backgroundColor: colors.tabBarBg },
        headerTintColor: colors.textPrimary,
        headerTitleStyle: { color: colors.textPrimary },
        contentStyle: { backgroundColor: isDuo ? colors.card : colors.canvas },
      }}
    >
      <Stack.Screen
        name="topic/[id]"
        options={{
          title: '主题详情',
          headerBackButtonDisplayMode: 'minimal',
        }}
      />
      <Stack.Screen
        name="node/[name]"
        options={{
          title: '节点',
          headerBackButtonDisplayMode: 'minimal',
        }}
      />
      <Stack.Screen
        name="member/[username]"
        options={{
          title: '用户主页',
          headerBackButtonDisplayMode: 'minimal',
        }}
      />
      <Stack.Screen
        name="settings"
        options={{
          title: '设置',
          headerBackButtonDisplayMode: 'minimal',
        }}
      />
      <Stack.Screen
        name="message/[uid]"
        options={{
          title: '私信',
          headerBackButtonDisplayMode: 'minimal',
        }}
      />
      <Stack.Screen
        name="profile"
        options={{
          title: '个人主页',
          headerBackButtonDisplayMode: 'minimal',
        }}
      />
      <Stack.Screen
        name="history"
        options={{
          title: '浏览历史',
          headerBackButtonDisplayMode: 'minimal',
        }}
      />
      <Stack.Screen
        name="read-later"
        options={{
          title: '稍后阅读',
          headerBackButtonDisplayMode: 'minimal',
        }}
      />
      <Stack.Screen
        name="storage"
        options={{
          title: '清理缓存',
          headerBackButtonDisplayMode: 'minimal',
        }}
      />
      <Stack.Screen
        name="moderation"
        options={{
          title: '屏蔽管理',
          headerBackButtonDisplayMode: 'minimal',
        }}
      />
      <Stack.Screen
        name="keyword-alerts"
        options={{
          title: '关键词提醒',
          headerBackButtonDisplayMode: 'minimal',
        }}
      />
      <Stack.Screen
        name="checkin-stats"
        options={{
          title: '签到统计',
          headerBackButtonDisplayMode: 'minimal',
        }}
      />
      <Stack.Screen
        name="credit-history"
        options={{
          title: '鸡腿明细',
          headerBackButtonDisplayMode: 'minimal',
        }}
      />
      <Stack.Screen
        name="stardust-history"
        options={{
          title: '星辰账簿',
          headerBackButtonDisplayMode: 'minimal',
        }}
      />
      <Stack.Screen
        name="connections"
        options={{
          title: '关注与粉丝',
          headerBackButtonDisplayMode: 'minimal',
        }}
      />
      <Stack.Screen
        name="profile-edit"
        options={{
          title: '编辑资料',
          headerBackButtonDisplayMode: 'minimal',
        }}
      />
      <Stack.Screen
        name="hot-list"
        options={{
          title: '社区热榜',
          headerBackButtonDisplayMode: 'minimal',
        }}
      />
      <Stack.Screen
        name="lucky-assistant"
        options={{
          title: '抽奖助手',
          headerBackButtonDisplayMode: 'minimal',
        }}
      />
    </Stack>
  );
}
