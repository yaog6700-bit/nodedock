import Ionicons, { type IoniconsIconName } from '@react-native-vector-icons/ionicons';
import * as Haptics from 'expo-haptics';
import React from 'react';
import { Pressable, Text, View } from 'react-native';

import { useAppTheme } from '@/theme/ThemeProvider';

import { styles } from './styles';

export interface QingboMenuRowProps {
  icon: IoniconsIconName;
  title: string;
  badge?: string;
  onPress: () => void;
}

export function QingboMenuRow({ icon, title, badge, onPress }: QingboMenuRowProps) {
  const { colors } = useAppTheme();

  return (
    <Pressable
      onPress={() => {
        void Haptics.selectionAsync();
        onPress();
      }}
      style={({ pressed }) => [styles.xMenuRow, pressed && { backgroundColor: colors.surface2 }]}
    >
      <View style={styles.xMenuIconBox}>
        <Ionicons name={icon} size={22} color={colors.textPrimary} />
      </View>
      <Text style={[styles.xMenuTitle, { color: colors.textPrimary }]} numberOfLines={1}>
        {title}
      </Text>
      <View style={styles.flexSpacer} />
      {badge ? (
        <View style={[styles.unreadBadge, { backgroundColor: colors.brand }]}>
          <Text style={styles.unreadBadgeText} allowFontScaling={false}>
            {badge}
          </Text>
        </View>
      ) : null}
    </Pressable>
  );
}
