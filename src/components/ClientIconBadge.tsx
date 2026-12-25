import * as Haptics from 'expo-haptics';
import { Image } from 'expo-image';
import React from 'react';
import { Pressable, StyleSheet } from 'react-native';

import { toastInfo } from '@/utils/toast';

const NODEDOCK_BADGE_STAR = require('@/assets/icons/nodedock-badge-star.png');

export interface ClientIconBadgeProps {
  /** 异形星芒徽章尺寸（默认 16.5pt，与昵称及等级胶囊视觉等高） */
  size?: number;
  /** 保留兼容属性（透明异形勋章自带高光内描边，深浅底与彩色封面均自适应） */
  onCover?: boolean;
}

/**
 * 纯图标形式的 NodeDock 客户端专属徽章（方案 2：琉璃星芒勋章）：
 * 透明异形八角宝石双星微章，无方形边框，轻点可弹出「NodeDock 客户端专属徽章」提示。
 */
export function ClientIconBadge({ size = 16.5 }: ClientIconBadgeProps) {
  return (
    <Pressable
      hitSlop={5}
      accessibilityRole="imagebutton"
      accessibilityLabel="NodeDock 客户端专属徽章"
      onPress={(e) => {
        e.stopPropagation?.();
        void Haptics.selectionAsync();
        toastInfo('NodeDock 客户端专属徽章');
      }}
      style={({ pressed }) => [
        styles.wrap,
        {
          width: size,
          height: size,
          opacity: pressed ? 0.72 : 1,
        },
      ]}
    >
      <Image
        source={NODEDOCK_BADGE_STAR}
        style={styles.icon}
        contentFit="contain"
        cachePolicy="memory-disk"
      />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  wrap: {
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  icon: {
    width: '100%',
    height: '100%',
  },
});
