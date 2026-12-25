import Ionicons from '@react-native-vector-icons/ionicons';
import React from 'react';
import { StyleSheet, Text, View } from 'react-native';

import type { TopicSummary } from '@/api';
import { MAX_IMAGE_HEIGHT } from '@/components/rich-content/types';
import { TopicCard } from '@/components/TopicCard';
import {
  useAppTheme,
  type ContentImageMode,
  type FontSizeMode,
  type ViewMode,
} from '@/theme/ThemeProvider';
import { FONT_SIZE_SCALE, getScaledTypography, radius, spacing } from '@/theme/tokens';

const LONG_IMAGE_RATIO = 1 / 2;

const SAMPLE_TOPIC: TopicSummary = {
  id: 0,
  title: '使用 NodeDock 浏览 NodeSeek 主机与极客技术社区',
  content: '支持实时预览卡片或经典紧凑列表、主题摘要开关、正文图片模式与文字大小。',
  created: 0,
  replies: 24,
  member: { username: 'nodedock' },
  node: { name: 'daily', title: '日常' },
};

export interface ReadingPreviewProps {
  viewMode?: ViewMode;
  showTopicPreview?: boolean;
  contentImageMode?: ContentImageMode;
  fontSizeMode?: FontSizeMode;
}

export function ReadingPreview({
  viewMode: viewModeProp,
  showTopicPreview: showTopicPreviewProp,
  contentImageMode: contentImageModeProp,
  fontSizeMode: fontSizeModeProp,
}: ReadingPreviewProps = {}) {
  const theme = useAppTheme();
  const colors = theme.colors;
  const viewMode = viewModeProp ?? theme.viewMode;
  const showTopicPreview = showTopicPreviewProp ?? theme.showTopicPreview;
  const contentImageMode = contentImageModeProp ?? theme.contentImageMode;
  const typography = fontSizeModeProp
    ? getScaledTypography(FONT_SIZE_SCALE[fontSizeModeProp])
    : theme.typography;
  const isCard = viewMode === 'card';

  return (
    <View style={styles.wrap}>
      <View style={styles.heading}>
        <Text style={[typography.sectionHeader, { color: colors.textSecondary }]}>实时预览</Text>
      </View>
      <View
        pointerEvents="none"
        style={[styles.frame, { backgroundColor: colors.card, borderColor: colors.divider }]}
      >
        <View
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          style={isCard ? [styles.cardList, { backgroundColor: colors.canvas }] : undefined}
        >
          <TopicCard
            topic={SAMPLE_TOPIC}
            timestampLabel="5 分钟前"
            dimWhenRead={false}
            onPress={() => {}}
            typographyOverride={typography}
            viewModeOverride={viewMode}
            showTopicPreviewOverride={showTopicPreview}
          />
        </View>
        <View style={[styles.article, { borderTopColor: colors.divider }]}>
          {contentImageMode === 'none' ? (
            <View
              style={[
                styles.noImagePlaceholder,
                { backgroundColor: colors.surface2, borderColor: colors.divider },
              ]}
            >
              <Ionicons name="eye-off-outline" size={18} color={colors.iconInactive} />
              <Text style={[typography.metadata, { color: colors.textSecondary }]}>
                无图省流模式：点击占位框才按需加载正文图片
              </Text>
            </View>
          ) : (
            <View
              style={[
                styles.picture,
                {
                  width: contentImageMode === 'full' ? '100%' : MAX_IMAGE_HEIGHT * LONG_IMAGE_RATIO,
                  height: contentImageMode === 'full' ? 140 : 120,
                  backgroundColor: colors.surface2,
                },
              ]}
            >
              <Ionicons name="image-outline" size={22} color={colors.iconInactive} />
              <Text style={[typography.metadata, { color: colors.textSecondary }]}>
                {contentImageMode === 'full' ? '等比铺满正文宽度' : '限高缩略预览'}
              </Text>
            </View>
          )}
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    gap: spacing.xs,
  },
  heading: {
    marginTop: spacing.xs,
    paddingHorizontal: 2,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  frame: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radius.card,
    overflow: 'hidden',
  },
  cardList: {
    paddingVertical: spacing.sm,
  },
  article: {
    padding: spacing.md,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  picture: {
    alignSelf: 'center',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.xs,
    maxWidth: '100%',
    borderRadius: radius.md,
  },
  noImagePlaceholder: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.md,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
  },
});
