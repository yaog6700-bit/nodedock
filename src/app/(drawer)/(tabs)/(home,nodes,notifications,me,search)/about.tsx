import Ionicons from '@react-native-vector-icons/ionicons';
import Constants from 'expo-constants';
import * as Haptics from 'expo-haptics';
import { Image } from 'expo-image';
import { Stack } from 'expo-router';
import React from 'react';
import { Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { AvatarImage } from '@/components/AvatarImage';
import { getCurrentAppIconAsset } from '@/components/app-icon-picker';
import { SafeScreen } from '@/components/SafeScreen';
import {
  ABOUT_CREDITS,
  ABOUT_INTRO_TEXT,
  NativeAboutScreen,
} from '@/components/settings/NativeAboutScreen';
import { getCurrentUpdateLabel } from '@/services/appUpdates';
import { useAppTheme } from '@/theme/ThemeProvider';
import { radius, spacing, typography } from '@/theme/tokens';
import { openExternalUrl } from '@/utils/externalLink';

export default function AboutScreen() {
  if (Platform.OS === 'ios') {
    return <NativeAboutScreen />;
  }
  return <LegacyAboutScreen />;
}

function LegacyAboutScreen() {
  const { colors } = useAppTheme();
  const appVersion = Constants.expoConfig?.version ?? '1.0.8';
  const updateLabel = getCurrentUpdateLabel();
  const currentAppIcon = getCurrentAppIconAsset();

  return (
    <SafeScreen>
      <Stack.Screen options={{ title: '关于与鸣谢' }} />
      <ScrollView contentContainerStyle={styles.content}>
        <View style={styles.hero}>
          <Image
            source={currentAppIcon.source}
            style={[styles.heroIcon, { borderColor: colors.divider }]}
            contentFit="cover"
          />
          <Text style={[styles.heroTitle, { color: colors.brand }]}>NodeDock</Text>
          <Text style={[typography.metadata, { color: colors.textSecondary }]}>
            {`版本 v${appVersion}${updateLabel ? ` (${updateLabel})` : ''}`}
          </Text>
        </View>

        <View style={[styles.card, { backgroundColor: colors.card }]}>
          <Text style={[typography.metadata, { color: colors.textSecondary, lineHeight: 20 }]}>
            {ABOUT_INTRO_TEXT}
          </Text>
        </View>

        <Text
          style={[typography.sectionHeader, styles.sectionTitle, { color: colors.textSecondary }]}
        >
          鸣谢
        </Text>
        <View style={[styles.card, { backgroundColor: colors.card, paddingVertical: 4 }]}>
          {ABOUT_CREDITS.map((credit, index) => (
            <React.Fragment key={credit.key}>
              {index > 0 ? (
                <View style={[styles.divider, { backgroundColor: colors.divider }]} />
              ) : null}
              <Pressable
                onPress={() => {
                  void Haptics.selectionAsync();
                  void openExternalUrl(credit.url);
                }}
                style={({ pressed }) => [styles.creditRow, pressed && { opacity: 0.65 }]}
              >
                <AvatarImage
                  uri={credit.avatarUrl}
                  style={[
                    credit.isSquareIcon ? styles.creditIconRounded : styles.creditIconCircle,
                    { backgroundColor: colors.surface2, borderColor: colors.divider },
                  ]}
                  iconSize={20}
                />
                <View style={styles.creditBody}>
                  <Text style={[typography.body, { color: colors.textPrimary, fontWeight: '600' }]}>
                    {credit.name}
                  </Text>
                  <Text style={[typography.metadata, { color: colors.textSecondary }]}>
                    {credit.desc}
                  </Text>
                </View>
                <Ionicons name="open-outline" size={16} color={colors.textTertiary} />
              </Pressable>
            </React.Fragment>
          ))}
        </View>
      </ScrollView>
    </SafeScreen>
  );
}

const styles = StyleSheet.create({
  content: {
    padding: spacing.lg,
    gap: spacing.md,
    paddingBottom: 40,
  },
  hero: {
    alignItems: 'center',
    paddingVertical: spacing.md,
    gap: 6,
  },
  heroIcon: {
    width: 72,
    height: 72,
    borderRadius: 17,
    borderWidth: StyleSheet.hairlineWidth,
  },
  heroTitle: {
    fontSize: 30,
    fontWeight: '800',
    letterSpacing: -0.4,
  },
  sectionTitle: {
    marginLeft: spacing.xs,
    marginTop: spacing.xs,
  },
  card: {
    borderRadius: radius.card,
    padding: spacing.lg,
  },
  divider: {
    height: StyleSheet.hairlineWidth,
  },
  creditRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    paddingVertical: 12,
  },
  creditIconCircle: {
    width: 45,
    height: 45,
    borderRadius: 22.5,
    borderWidth: StyleSheet.hairlineWidth,
  },
  creditIconRounded: {
    width: 45,
    height: 45,
    borderRadius: 11,
    borderWidth: StyleSheet.hairlineWidth,
  },
  creditBody: {
    flex: 1,
    gap: 2,
  },
});
