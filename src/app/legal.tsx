import Ionicons from '@react-native-vector-icons/ionicons';
import * as Haptics from 'expo-haptics';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import React, { useState } from 'react';
import { Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { NativeSegmentedControl } from '@/components/NativeSegmentedControl';
import { SafeScreen } from '@/components/SafeScreen';
import { NativeLegalScreen } from '@/components/settings/NativeLegalScreen';
import { PRIVACY_SECTIONS, TERMS_SECTIONS } from '@/constants/legalContent';
import { useAppTheme } from '@/theme/ThemeProvider';
import { radius, spacing, typography } from '@/theme/tokens';
import { openSupportForm, SUPPORT_FORM_URL } from '@/utils/moderationActions';

type LegalTab = 'privacy' | 'terms';

export default function LegalScreen() {
  if (Platform.OS === 'ios') {
    return <NativeLegalScreen />;
  }

  return <FallbackLegalScreen />;
}

function FallbackLegalScreen() {
  const { tab } = useLocalSearchParams<{ tab?: string }>();
  const { colors } = useAppTheme();
  const [activeTab, setActiveTab] = useState<LegalTab>(tab === 'terms' ? 'terms' : 'privacy');

  const sections = activeTab === 'privacy' ? PRIVACY_SECTIONS : TERMS_SECTIONS;

  return (
    <SafeScreen>
      <Stack.Screen
        options={{
          title: activeTab === 'privacy' ? '隐私政策' : '用户协议与社区规范',
        }}
      />
      {Platform.OS === 'ios' ? (
        <Stack.Toolbar placement="right">
          <Stack.Toolbar.Button icon="xmark" onPress={() => router.back()}>
            关闭
          </Stack.Toolbar.Button>
        </Stack.Toolbar>
      ) : null}

      <ScrollView contentInsetAdjustmentBehavior="automatic" contentContainerStyle={styles.content}>
        <NativeSegmentedControl
          accessibilityLabel="隐私与条款切换"
          value={activeTab}
          options={[
            { key: 'privacy', label: '隐私政策' },
            { key: 'terms', label: '用户协议 (EULA)' },
          ]}
          onChange={(next) => {
            void Haptics.selectionAsync();
            setActiveTab(next);
          }}
        />

        <View style={[styles.card, { backgroundColor: colors.card }]}>
          {sections.map((section, idx) => (
            <View key={section.heading} style={idx > 0 ? styles.sectionSpacing : undefined}>
              <Text
                style={[
                  typography.body,
                  { color: colors.textPrimary, fontWeight: '600', marginBottom: 6 },
                ]}
              >
                {section.heading}
              </Text>
              <Text style={[typography.body, { color: colors.textSecondary, lineHeight: 22 }]}>
                {section.body}
              </Text>
            </View>
          ))}
        </View>
        <Pressable
          onPress={() => {
            void Haptics.selectionAsync();
            void openSupportForm();
          }}
          style={({ pressed }) => [
            styles.supportCard,
            { backgroundColor: colors.card, opacity: pressed ? 0.7 : 1 },
          ]}
        >
          <Ionicons name="chatbox-ellipses-outline" size={18} color={colors.brand} />
          <View style={styles.supportMeta}>
            <Text style={[typography.body, { color: colors.textPrimary, fontWeight: '600' }]}>
              问题反馈与内容举报
            </Text>
            <Text style={[typography.metadata, { color: colors.textSecondary }]} numberOfLines={1}>
              {SUPPORT_FORM_URL}
            </Text>
          </View>
          <Ionicons name="open-outline" size={16} color={colors.textTertiary} />
        </Pressable>
      </ScrollView>
    </SafeScreen>
  );
}

const styles = StyleSheet.create({
  content: {
    padding: spacing.lg,
    paddingBottom: 40,
    gap: spacing.lg,
  },
  segmentWrap: {
    flexDirection: 'row',
    padding: 3,
    borderRadius: radius.pill,
  },
  segmentBtn: {
    flex: 1,
    height: 36,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  card: {
    borderRadius: radius.card,
    padding: spacing.lg,
  },
  sectionSpacing: {
    marginTop: spacing.lg,
  },
  supportCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    borderRadius: radius.card,
    padding: spacing.lg,
  },
  supportMeta: {
    flex: 1,
    gap: 2,
  },
});
