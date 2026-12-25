import {
  Button,
  Form,
  HStack,
  Host,
  Picker,
  RNHostView,
  Section,
  Spacer,
  Text,
} from '@expo/ui/swift-ui';
import {
  disabled,
  font,
  foregroundStyle,
  pickerStyle,
  tag,
  tint,
} from '@expo/ui/swift-ui/modifiers';
import { useQueryClient } from '@tanstack/react-query';
import * as Haptics from 'expo-haptics';
import { router, Stack, useFocusEffect } from 'expo-router';
import React, { useCallback, useMemo, useState } from 'react';
import { Alert, StyleSheet, Text as RNText, View } from 'react-native';

import { SafeScreen } from '@/components/SafeScreen';
import {
  getIosNativeFormScreenOptions,
  SettingsIcon,
  SettingsIconTitle,
} from '@/components/settings/SettingsRows';
import { useAuth } from '@/store/AuthProvider';
import { enforceImageCacheLimit } from '@/services/imageCacheLimit';
import { useBrowsingHistoryActions } from '@/store/BrowsingHistoryProvider';
import {
  IMAGE_CACHE_LIMIT_OPTIONS,
  setImageCacheLimitMB,
  useDevicePrefs,
} from '@/store/devicePrefs';
import { useHomeTabs } from '@/store/HomeTabsProvider';
import { useNodeHistoryActions } from '@/store/NodeHistoryProvider';
import { useAppTheme } from '@/theme/ThemeProvider';
import {
  clearAllCaches,
  clearImageCache,
  clearOtherCache,
  clearQueryCache,
  formatBytes,
  inspectAppStorage,
  type StorageBreakdown,
} from '@/utils/storageCache';
import { toastSuccess } from '@/utils/toast';

type CleaningTarget = 'all' | 'image' | 'other' | 'query' | null;

const COLOR_OTHER = '#FF9F0A';
const COLOR_QUERY = '#30D158';

export function NativeStorageScreen() {
  const { colors, resetTheme } = useAppTheme();
  const { resetAppAuth } = useAuth();
  const { clearHistory } = useBrowsingHistoryActions();
  const { clearNodeHistory } = useNodeHistoryActions();
  const { resetTabs } = useHomeTabs();
  const queryClient = useQueryClient();

  const [breakdown, setBreakdown] = useState<StorageBreakdown>(() =>
    inspectAppStorage(queryClient),
  );
  const [cleaning, setCleaning] = useState<CleaningTarget>(null);
  const [resettingApp, setResettingApp] = useState(false);
  const { imageCacheLimitMB } = useDevicePrefs();

  const reloadStats = useCallback(() => {
    setBreakdown(inspectAppStorage(queryClient));
  }, [queryClient]);

  useFocusEffect(
    useCallback(() => {
      reloadStats();
    }, [reloadStats]),
  );

  const segments = useMemo(() => {
    const total = breakdown.imageCacheBytes + breakdown.otherCacheBytes + breakdown.queryCacheBytes;
    const items = [
      { key: 'image', label: '图片', bytes: breakdown.imageCacheBytes, color: colors.brand },
      { key: 'other', label: '临时', bytes: breakdown.otherCacheBytes, color: COLOR_OTHER },
      { key: 'query', label: '接口', bytes: breakdown.queryCacheBytes, color: COLOR_QUERY },
    ];
    return {
      total,
      items: items.map((item) => ({
        ...item,
        ratio: total > 0 ? item.bytes / total : 0,
      })),
    };
  }, [breakdown, colors.brand]);

  const canClearAll =
    (breakdown.clearableBytes > 0 || breakdown.queryCacheCount > 0) &&
    cleaning === null &&
    !resettingApp;

  const handleClearAll = () => {
    if (!canClearAll) return;
    Alert.alert(
      '一键清理缓存',
      `将清理图片缓存、临时文件与接口内存缓存（约 ${formatBytes(breakdown.clearableBytes)}），不会影响你的登录状态与个性化设置。`,
      [
        { text: '取消', style: 'cancel' },
        {
          text: '确认清理',
          style: 'destructive',
          onPress: async () => {
            setCleaning('all');
            try {
              await clearAllCaches(queryClient);
              toastSuccess('缓存已清理', { iosIcon: 'sparkles' });
            } finally {
              reloadStats();
              setCleaning(null);
            }
          },
        },
      ],
    );
  };

  const handleClearSingle = async (target: Exclude<CleaningTarget, null | 'all'>) => {
    void Haptics.selectionAsync();
    setCleaning(target);
    try {
      if (target === 'image') {
        await clearImageCache();
        toastSuccess('已清理图片缓存', { iosIcon: 'sparkles' });
      } else if (target === 'other') {
        clearOtherCache();
        toastSuccess('已清理临时缓存', { iosIcon: 'trash' });
      } else if (target === 'query') {
        clearQueryCache(queryClient);
        toastSuccess('已清理接口缓存', { iosIcon: 'sparkles' });
      }
    } finally {
      reloadStats();
      setCleaning(null);
    }
  };

  const handleResetApp = () => {
    if (resettingApp || cleaning !== null) return;
    Alert.alert(
      '重置应用',
      '此操作将清空所有本地存储、Cookie、登录信息、已保存账号及全部缓存，并将主题和首页标签恢复为默认设置。确定要继续吗？',
      [
        { text: '取消', style: 'cancel' },
        {
          text: '确认重置',
          style: 'destructive',
          onPress: async () => {
            setResettingApp(true);
            try {
              await resetAppAuth();
              await clearHistory();
              await clearNodeHistory();
              await clearAllCaches(queryClient);
              resetTheme();
              await resetTabs();
              reloadStats();
              void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
              Alert.alert('已重置', '应用数据已全部清空并恢复默认设置', [
                {
                  text: '好的',
                  onPress: () => router.replace('/'),
                },
              ]);
            } catch (err) {
              void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
              Alert.alert('重置失败', err instanceof Error ? err.message : '请稍后重试');
            } finally {
              setResettingApp(false);
            }
          },
        },
      ],
    );
  };

  return (
    <SafeScreen>
      <Stack.Screen options={getIosNativeFormScreenOptions('储存空间与缓存', colors.isDark)} />
      <Host style={styles.host} colorScheme={colors.isDark ? 'dark' : 'light'}>
        <Form modifiers={[tint(colors.brand)]}>
          <Section title="储存空间概览">
            <RNHostView matchContents={{ vertical: true }}>
              <View style={styles.barCard}>
                <View style={styles.barHeaderRow}>
                  <RNText style={[styles.barTitle, { color: colors.textPrimary }]}>
                    NodeDock 缓存占用
                  </RNText>
                  <RNText style={[styles.barBytes, { color: colors.textSecondary }]}>
                    {formatBytes(breakdown.clearableBytes)}
                  </RNText>
                </View>

                <View style={[styles.barTrack, { backgroundColor: colors.surface2 }]}>
                  {segments.total > 0
                    ? segments.items.map((seg) =>
                        seg.bytes > 0 ? (
                          <View
                            key={seg.key}
                            style={{
                              flex: Math.max(seg.ratio, 0.04),
                              backgroundColor: seg.color,
                            }}
                          />
                        ) : null,
                      )
                    : null}
                </View>

                <View style={styles.legendRow}>
                  {segments.items.map((seg) => (
                    <View key={seg.key} style={styles.legendItem}>
                      <View style={[styles.legendDot, { backgroundColor: seg.color }]} />
                      <RNText style={[styles.legendLabel, { color: colors.textSecondary }]}>
                        {seg.label} {formatBytes(seg.bytes)}
                      </RNText>
                    </View>
                  ))}
                </View>
              </View>
            </RNHostView>

            <Button
              role="destructive"
              onPress={handleClearAll}
              modifiers={[disabled(!canClearAll)]}
            >
              <HStack spacing={12}>
                <SettingsIcon systemName="trash.fill" color={canClearAll ? 'red' : 'gray'} />
                <Text
                  modifiers={[
                    foregroundStyle(
                      canClearAll ? '#FF3B30' : { type: 'hierarchical', style: 'tertiary' },
                    ),
                    font({ weight: 'semibold' }),
                  ]}
                >
                  {cleaning === 'all'
                    ? '正在清理缓存...'
                    : canClearAll
                      ? '一键清理全部缓存'
                      : '当前无需清理'}
                </Text>
                <Spacer />
              </HStack>
            </Button>
          </Section>

          <Section
            title="图片缓存上限"
            footer={
              <Text
                modifiers={[
                  font({ textStyle: 'footnote' }),
                  foregroundStyle({ type: 'hierarchical', style: 'secondary' }),
                ]}
              >
                超过上限时，在启动和切换设置时自动删除最久没用到的图片缓存。
              </Text>
            }
          >
            <Picker
              label={
                <SettingsIconTitle
                  title="上限"
                  systemName="externaldrive.badge.timemachine"
                  color="purple"
                />
              }
              selection={String(imageCacheLimitMB)}
              onSelectionChange={(next: string) => {
                void Haptics.selectionAsync();
                setImageCacheLimitMB(Number(next));
                void enforceImageCacheLimit().then((freed) => {
                  if (freed > 0) toastSuccess(`已清理 ${formatBytes(freed)} 旧图片缓存`);
                  reloadStats();
                });
              }}
              modifiers={[pickerStyle('menu')]}
            >
              {IMAGE_CACHE_LIMIT_OPTIONS.map((mb) => (
                <Text key={mb} modifiers={[tag(String(mb))]}>
                  {mb === 0 ? '不限' : mb >= 1000 ? `${mb / 1000} GB` : `${mb} MB`}
                </Text>
              ))}
            </Picker>
          </Section>

          <Section
            title="单项缓存明细（点击即可清理）"
            footer={
              <Text
                modifiers={[
                  font({ textStyle: 'footnote' }),
                  foregroundStyle({ type: 'hierarchical', style: 'secondary' }),
                ]}
              >
                清理缓存不会影响你的 NodeSeek 登录状态、收藏记录或外观偏好。
              </Text>
            }
          >
            <Button
              onPress={() => void handleClearSingle('image')}
              modifiers={[disabled(cleaning !== null || breakdown.imageCacheBytes <= 0)]}
            >
              <HStack spacing={12}>
                <SettingsIconTitle
                  title="图片磁盘缓存"
                  subtitle="头像、帖子插图等离线缓存文件"
                  systemName="photo.on.rectangle.angled"
                  color="purple"
                />
                <Spacer />
                <Text modifiers={[foregroundStyle({ type: 'hierarchical', style: 'secondary' })]}>
                  {formatBytes(breakdown.imageCacheBytes)}
                </Text>
              </HStack>
            </Button>

            <Button
              onPress={() => void handleClearSingle('other')}
              modifiers={[disabled(cleaning !== null || breakdown.otherCacheBytes <= 0)]}
            >
              <HStack spacing={12}>
                <SettingsIconTitle
                  title="临时与网络缓存"
                  subtitle="网页视图、网络请求等系统临时文件"
                  systemName="folder.fill"
                  color="orange"
                />
                <Spacer />
                <Text modifiers={[foregroundStyle({ type: 'hierarchical', style: 'secondary' })]}>
                  {formatBytes(breakdown.otherCacheBytes)}
                </Text>
              </HStack>
            </Button>

            <Button
              onPress={() => void handleClearSingle('query')}
              modifiers={[disabled(cleaning !== null || breakdown.queryCacheCount <= 0)]}
            >
              <HStack spacing={12}>
                <SettingsIconTitle
                  title="接口内存缓存"
                  subtitle={`已缓存 ${breakdown.queryCacheCount} 条主题与回复接口数据`}
                  systemName="externaldrive.fill.badge.icloud"
                  color="green"
                />
                <Spacer />
                <Text modifiers={[foregroundStyle({ type: 'hierarchical', style: 'secondary' })]}>
                  {formatBytes(breakdown.queryCacheBytes)}
                </Text>
              </HStack>
            </Button>
          </Section>

          <Section
            title="重置"
            footer={
              <Text
                modifiers={[
                  font({ textStyle: 'footnote' }),
                  foregroundStyle({ type: 'hierarchical', style: 'secondary' }),
                ]}
              >
                重置应用会清空所有本地登录凭证、Cookie、浏览记录与自定义设置。
              </Text>
            }
          >
            <Button
              role="destructive"
              onPress={handleResetApp}
              modifiers={[disabled(resettingApp || cleaning !== null)]}
            >
              <HStack spacing={12}>
                <SettingsIcon systemName="arrow.counterclockwise.circle.fill" color="red" />
                <Text modifiers={[foregroundStyle('#FF3B30')]}>
                  {resettingApp ? '正在重置应用...' : '重置应用全部数据'}
                </Text>
                <Spacer />
              </HStack>
            </Button>
          </Section>
        </Form>
      </Host>
    </SafeScreen>
  );
}

const styles = StyleSheet.create({
  host: {
    flex: 1,
  },
  barCard: {
    paddingVertical: 8,
    gap: 10,
  },
  barHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'baseline',
  },
  barTitle: {
    fontSize: 15,
    fontWeight: '600',
  },
  barBytes: {
    fontSize: 14,
    fontWeight: '500',
  },
  barTrack: {
    height: 14,
    borderRadius: 7,
    overflow: 'hidden',
    flexDirection: 'row',
    gap: 1.5,
  },
  legendRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 14,
  },
  legendItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  legendDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  legendLabel: {
    fontSize: 12,
  },
});
