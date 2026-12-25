import { router, Stack } from 'expo-router';
import React from 'react';
import { Platform, ScrollView, StyleSheet, View } from 'react-native';

import { AppIconPicker } from '@/components/app-icon-picker';
import { useAppTheme } from '@/theme/ThemeProvider';
import { radius, spacing } from '@/theme/tokens';

export default function AppIconScreen() {
  const { colors } = useAppTheme();

  return (
    <View style={Platform.OS === 'ios' ? undefined : styles.container}>
      <Stack.Screen options={{ title: '应用图标' }} />
      {Platform.OS === 'ios' ? (
        <Stack.Toolbar placement="right">
          <Stack.Toolbar.Button icon="xmark" onPress={() => router.back()}>
            完成
          </Stack.Toolbar.Button>
        </Stack.Toolbar>
      ) : null}
      <ScrollView
        style={Platform.OS === 'ios' ? undefined : styles.container}
        contentContainerStyle={styles.content}
        contentInsetAdjustmentBehavior="automatic"
      >
        <View style={[styles.card, { backgroundColor: colors.card }]}>
          <AppIconPicker />
        </View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  content: {
    padding: spacing.lg,
    paddingBottom: 40,
  },
  card: {
    borderRadius: radius.card,
    padding: spacing.lg,
  },
});
