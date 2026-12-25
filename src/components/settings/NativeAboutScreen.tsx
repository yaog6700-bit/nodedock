import {
  Button,
  Form,
  HStack,
  Host,
  Image,
  RNHostView,
  Section,
  Spacer,
  Text,
  VStack,
} from '@expo/ui/swift-ui';
import { bold, font, foregroundStyle, listRowBackground, tint } from '@expo/ui/swift-ui/modifiers';
import Constants from 'expo-constants';
import * as Haptics from 'expo-haptics';
import { Image as ExpoImage } from 'expo-image';
import { Stack } from 'expo-router';
import React from 'react';
import { StyleSheet, View } from 'react-native';

import { AvatarImage } from '@/components/AvatarImage';
import { getCurrentAppIconAsset } from '@/components/app-icon-picker';
import { SafeScreen } from '@/components/SafeScreen';
import { getIosNativeFormScreenOptions } from '@/components/settings/SettingsRows';
import { getCurrentUpdateLabel } from '@/services/appUpdates';
import { useAppTheme } from '@/theme/ThemeProvider';
import { openExternalUrl } from '@/utils/externalLink';

export interface CreditEntry {
  key: string;
  name: string;
  desc: string;
  url: string;
  avatarUrl: string;
  isSquareIcon?: boolean;
}

export const ABOUT_CREDITS: CreditEntry[] = [
  {
    key: 'lusfern',
    name: 'lusfern',
    desc: 'v2pal（上游开源基础项目 · MIT 协议）',
    url: 'https://github.com/lusfern/v2pal',
    avatarUrl: 'https://github.com/lusfern.png',
  },
  {
    key: 'tyrad',
    name: 'tyrad',
    desc: 'nodeseek（三档热榜、邮箱、测评标签排版、终端报告与双栏思路致谢 · MIT）',
    url: 'https://github.com/tyrad/nodeseek',
    avatarUrl: 'https://github.com/tyrad.png',
  },
  {
    key: 'ns_hotlist',
    name: 'NodeSeek 热榜',
    desc: '社区开源实时 / 日榜 / 周榜热度数据支持（MIT 协议）',
    url: 'https://greasyfork.org/zh-CN/scripts/560065',
    avatarUrl: 'https://www.nodeseek.com/avatar/10539.png',
  },
  {
    key: 'weishiair',
    name: 'weishiair',
    desc: 'nodyssey（阅读体验与社区功能思路致谢）',
    url: 'https://github.com/weishiair/nodyssey',
    avatarUrl: 'https://github.com/weishiair.png',
  },
  {
    key: 'moliango',
    name: 'moliango',
    desc: 'doer（客户端实用功能与交互思路致谢）',
    url: 'https://github.com/moliango/doer',
    avatarUrl: 'https://github.com/moliango.png',
  },
  {
    key: 'zhdsmy',
    name: 'zhdsmy',
    desc: 'NodeSeek 社区功能、解析与图标设计参考',
    url: 'https://github.com/zhdsmy',
    avatarUrl: 'https://github.com/zhdsmy.png',
  },
  {
    key: 'altgallery',
    name: 'AltGallery',
    desc: '精选开源项目画廊',
    url: 'https://dododook.github.io/AltGallery/',
    avatarUrl: 'https://dododook.github.io/AltGallery/icon.png',
    isSquareIcon: true,
  },
  {
    key: 'mbakis',
    name: 'mbakis',
    desc: 'Odysseus（原生列表、诊断反馈与通知交互灵感）',
    url: 'https://github.com/mirazbakis',
    avatarUrl: 'https://github.com/mirazbakis.png',
  },
  {
    key: 'xtermjs',
    name: 'xterm.js',
    desc: '离线 ANSI 彩色终端渲染组件（MIT 协议）',
    url: 'https://github.com/xtermjs/xterm.js',
    avatarUrl: 'https://github.com/xtermjs.png',
    isSquareIcon: true,
  },
  {
    key: 'nodedock',
    name: 'NodeDock',
    desc: '开源仓库与问题追踪',
    url: 'https://github.com/yaog6700-bit/nodedock',
    avatarUrl: 'https://github.com/yaog6700-bit.png',
  },
];

export const ABOUT_INTRO_TEXT =
  'NodeDock 是由 dododook 开发维护的 NodeSeek 第三方原生社区客户端。基于上游开源项目 v2pal（MIT 协议）独立构建，部分功能设计与交互思路致敬 tyrad、nodyssey、doer、Odysseus 与 zhdsmy 的探索成果。';

export function NativeAboutScreen() {
  const { colors } = useAppTheme();
  const appVersion = Constants.expoConfig?.version ?? '1.0.8';
  const updateLabel = getCurrentUpdateLabel();
  const currentAppIcon = getCurrentAppIconAsset();

  return (
    <SafeScreen>
      <Stack.Screen options={getIosNativeFormScreenOptions('关于与鸣谢', colors.isDark)} />
      <Host style={styles.host} colorScheme={colors.isDark ? 'dark' : 'light'}>
        <Form modifiers={[tint(colors.brand)]}>
          {/* 1. Odysseus AboutView Hero Header (AppIcon 72pt + Bold Accent LargeTitle + Footnote Version) */}
          <Section modifiers={[listRowBackground('transparent')]}>
            <HStack>
              <Spacer />
              <VStack alignment="center" spacing={6}>
                <RNHostView matchContents>
                  <View style={styles.heroIconWrap}>
                    <ExpoImage
                      source={currentAppIcon.source}
                      style={[styles.heroIcon, { borderColor: colors.divider }]}
                      contentFit="cover"
                    />
                  </View>
                </RNHostView>

                <Text
                  modifiers={[
                    font({ textStyle: 'largeTitle' }),
                    bold(),
                    foregroundStyle(colors.brand),
                  ]}
                >
                  NodeDock
                </Text>

                <Text
                  modifiers={[
                    font({ textStyle: 'footnote' }),
                    foregroundStyle({ type: 'hierarchical', style: 'secondary' }),
                  ]}
                >
                  {`版本 v${appVersion}${updateLabel ? ` (${updateLabel})` : ''}`}
                </Text>
              </VStack>
              <Spacer />
            </HStack>
          </Section>

          {/* 2. Odysseus AboutView Open-Source Intro Block */}
          <Section>
            <Text
              modifiers={[
                font({ textStyle: 'footnote' }),
                foregroundStyle({ type: 'hierarchical', style: 'secondary' }),
              ]}
            >
              {ABOUT_INTRO_TEXT}
            </Text>
          </Section>

          {/* 3. Odysseus AboutView Credits Section (FRIconCellView 45pt Avatar + Title/Subtitle + arrow.up.right) */}
          <Section title="鸣谢">
            {ABOUT_CREDITS.map((credit) => (
              <Button
                key={credit.key}
                onPress={() => {
                  void Haptics.selectionAsync();
                  void openExternalUrl(credit.url);
                }}
              >
                <HStack spacing={16}>
                  <RNHostView matchContents>
                    <AvatarImage
                      uri={credit.avatarUrl}
                      style={[
                        credit.isSquareIcon ? styles.creditIconRounded : styles.creditIconCircle,
                        {
                          backgroundColor: colors.surface2,
                          borderColor: colors.divider,
                        },
                      ]}
                      iconSize={20}
                    />
                  </RNHostView>

                  <VStack alignment="leading" spacing={3}>
                    <Text
                      modifiers={[
                        font({ textStyle: 'body', weight: 'semibold' }),
                        foregroundStyle({ type: 'hierarchical', style: 'primary' }),
                      ]}
                    >
                      {credit.name}
                    </Text>
                    <Text
                      modifiers={[
                        font({ textStyle: 'subheadline' }),
                        foregroundStyle({ type: 'hierarchical', style: 'secondary' }),
                      ]}
                    >
                      {credit.desc}
                    </Text>
                  </VStack>

                  <Spacer />

                  <Image
                    systemName="arrow.up.right"
                    size={13}
                    modifiers={[foregroundStyle({ type: 'hierarchical', style: 'tertiary' })]}
                  />
                </HStack>
              </Button>
            ))}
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
  heroIconWrap: {
    paddingTop: 4,
    paddingBottom: 2,
  },
  heroIcon: {
    width: 72,
    height: 72,
    borderRadius: 17,
    borderWidth: StyleSheet.hairlineWidth,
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
});
