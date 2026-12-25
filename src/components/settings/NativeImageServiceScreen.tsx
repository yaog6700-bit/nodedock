import {
  Button,
  Form,
  HStack,
  Host,
  RNHostView,
  Section,
  Spacer,
  Text,
  TextField,
  Toggle,
  useNativeState,
} from '@expo/ui/swift-ui';
import {
  autocorrectionDisabled,
  disabled,
  font,
  foregroundStyle,
  keyboardType,
  lineLimit,
  textInputAutocapitalization,
  textSelection,
  tint,
} from '@expo/ui/swift-ui/modifiers';
import * as Haptics from 'expo-haptics';
import { Image } from 'expo-image';
import { Stack } from 'expo-router';
import React, { useState } from 'react';
import { ActivityIndicator, Alert, StyleSheet, Text as RNText, View } from 'react-native';

import { SafeScreen } from '@/components/SafeScreen';
import {
  getIosNativeFormScreenOptions,
  SettingsIcon,
  SettingsIconTitle,
} from '@/components/settings/SettingsRows';
import {
  buildTopicImageUrl,
  IMAGE_SERVICE_FORMAT_NOTES,
  TOPIC_ID_PLACEHOLDER,
  useImageService,
  validateImageServiceTemplate,
} from '@/store/ImageServiceProvider';
import { useAppTheme } from '@/theme/ThemeProvider';
import { toastError, toastSuccess } from '@/utils/toast';

const DEFAULT_SAMPLE_TOPIC_ID = '1262166';

export function NativeImageServiceScreen() {
  const { colors } = useAppTheme();
  const {
    enabled,
    useCustomServer,
    urlTemplate,
    hasBuiltInService,
    setEnabled,
    setUseCustomServer,
    setUrlTemplate,
  } = useImageService();

  const [draftTemplate, setDraftTemplate] = useState(urlTemplate);
  const nativeTemplate = useNativeState(urlTemplate);
  const [sampleTopicId, setSampleTopicId] = useState(DEFAULT_SAMPLE_TOPIC_ID);
  const [previewImageUrl, setPreviewImageUrl] = useState<string | null>(null);
  const [previewStatus, setPreviewStatus] = useState<'idle' | 'loading' | 'loaded' | 'error'>(
    'idle',
  );

  const validation = validateImageServiceTemplate(draftTemplate);
  const effectiveSampleId = sampleTopicId.trim() || DEFAULT_SAMPLE_TOPIC_ID;
  const resolvedPreviewUrl = buildTopicImageUrl(draftTemplate, effectiveSampleId);
  const hasUnsavedChanges = draftTemplate.trim() !== urlTemplate;

  const handleToggleEnabled = async (next: boolean) => {
    void Haptics.selectionAsync();
    await setEnabled(next);
  };

  const handleToggleCustomServer = async (next: boolean) => {
    void Haptics.selectionAsync();
    await setUseCustomServer(next);
    if (!next) {
      setPreviewImageUrl(null);
      setPreviewStatus('idle');
    }
  };

  const handleInsertPlaceholder = () => {
    void Haptics.selectionAsync();
    const next = `${draftTemplate}${TOPIC_ID_PLACEHOLDER}`;
    nativeTemplate.set(next);
    setDraftTemplate(next);
  };

  const handleSave = async () => {
    const check = validateImageServiceTemplate(draftTemplate);
    if (!check.valid) {
      Alert.alert('取图地址格式无效', check.error ?? '请检查地址格式');
      return;
    }
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    await setUrlTemplate(check.normalized);
    toastSuccess('生图服务配置已保存', {
      iosIcon: 'checkmark.circle.fill',
      iosIconColor: colors.brand,
    });
  };

  const handleTestPreview = () => {
    if (!resolvedPreviewUrl) {
      toastError('无法预览图片', validation.error ?? '请先输入有效的取图地址模板');
      return;
    }
    void Haptics.selectionAsync();
    setPreviewStatus('loading');
    setPreviewImageUrl(resolvedPreviewUrl);
  };

  return (
    <SafeScreen>
      <Stack.Screen options={getIosNativeFormScreenOptions('热议海报封面', colors.isDark)} />
      {enabled && useCustomServer && hasUnsavedChanges ? (
        <Stack.Toolbar placement="right">
          <Stack.Toolbar.Button
            variant="done"
            disabled={!validation.valid}
            onPress={() => void handleSave()}
          >
            保存
          </Stack.Toolbar.Button>
        </Stack.Toolbar>
      ) : null}

      <Host style={styles.host} colorScheme={colors.isDark ? 'dark' : 'light'}>
        <Form modifiers={[tint(colors.brand)]}>
          <Section
            title="服务开关"
            footer={
              <Text
                modifiers={[
                  font({ textStyle: 'footnote' }),
                  foregroundStyle({ type: 'hierarchical', style: 'secondary' }),
                ]}
              >
                {!enabled
                  ? '关闭后，首页今日热议仅展示纯文字卡片。'
                  : useCustomServer
                    ? '已开启自定义取图服务器地址。'
                    : hasBuiltInService
                      ? '默认使用内置生图服务，无需手动配置。'
                      : '默认使用内置「智能封面」（首图提取 + 板块质感渐变），无需配置外部服务器。'}
              </Text>
            }
          >
            <Toggle isOn={enabled} onIsOnChange={(next) => void handleToggleEnabled(next)}>
              <SettingsIconTitle
                title="启用热议海报封面"
                systemName="photo.artframe"
                color="pink"
              />
            </Toggle>

            {enabled ? (
              <Toggle
                isOn={useCustomServer}
                onIsOnChange={(next) => void handleToggleCustomServer(next)}
              >
                <SettingsIconTitle title="自定义取图地址" systemName="server.rack" color="indigo" />
              </Toggle>
            ) : null}
          </Section>

          {enabled && useCustomServer ? (
            <>
              <Section
                title="自定义取图地址模板"
                footer={
                  <Text
                    modifiers={[
                      font({ textStyle: 'footnote' }),
                      foregroundStyle(
                        !validation.valid && validation.error
                          ? '#FF3B30'
                          : { type: 'hierarchical', style: 'secondary' },
                      ),
                    ]}
                  >
                    {!validation.valid && validation.error
                      ? validation.error
                      : `使用 ${TOPIC_ID_PLACEHOLDER} 代表帖子 ID（iOS 远程地址需使用 https://）。`}
                  </Text>
                }
              >
                <TextField
                  text={nativeTemplate}
                  placeholder={`https://your-domain.com/images/${TOPIC_ID_PLACEHOLDER}`}
                  axis="vertical"
                  onTextChange={(text) => {
                    setDraftTemplate(text);
                    if (previewImageUrl) {
                      setPreviewImageUrl(null);
                      setPreviewStatus('idle');
                    }
                  }}
                  modifiers={[
                    lineLimit({ min: 2, max: 4 }),
                    font({ design: 'monospaced', textStyle: 'callout' }),
                    keyboardType('url'),
                    autocorrectionDisabled(true),
                    textInputAutocapitalization('never'),
                  ]}
                />

                <Button onPress={handleInsertPlaceholder}>
                  <HStack spacing={12}>
                    <SettingsIcon systemName="curlybraces" color="blue" />
                    <Text modifiers={[foregroundStyle(colors.brand)]}>
                      {`插入 ${TOPIC_ID_PLACEHOLDER} 占位符`}
                    </Text>
                    <Spacer />
                  </HStack>
                </Button>

                <Button onPress={() => void handleSave()} modifiers={[disabled(!validation.valid)]}>
                  <HStack spacing={12}>
                    <SettingsIcon systemName="checkmark.circle.fill" color="green" />
                    <Text
                      modifiers={[
                        foregroundStyle({ type: 'hierarchical', style: 'primary' }),
                        font({ weight: 'semibold' }),
                      ]}
                    >
                      {hasUnsavedChanges ? '保存取图配置' : '配置已保存'}
                    </Text>
                    <Spacer />
                  </HStack>
                </Button>
              </Section>

              <Section title="取图地址调试预览">
                <HStack spacing={12}>
                  <Text modifiers={[foregroundStyle({ type: 'hierarchical', style: 'secondary' })]}>
                    测试帖子 ID
                  </Text>
                  <Spacer />
                  <TextField
                    placeholder={DEFAULT_SAMPLE_TOPIC_ID}
                    onTextChange={setSampleTopicId}
                    modifiers={[
                      keyboardType('numeric'),
                      font({ design: 'monospaced', textStyle: 'body' }),
                    ]}
                  />
                </HStack>

                <Text
                  modifiers={[
                    font({ design: 'monospaced', textStyle: 'footnote' }),
                    foregroundStyle({ type: 'hierarchical', style: 'secondary' }),
                    textSelection(true),
                  ]}
                >
                  {resolvedPreviewUrl ?? '输入包含 {id} 的取图地址后显示预览'}
                </Text>

                <Button onPress={handleTestPreview} modifiers={[disabled(!resolvedPreviewUrl)]}>
                  <HStack spacing={12}>
                    <SettingsIcon systemName="eye.fill" color="cyan" />
                    <Text modifiers={[foregroundStyle(colors.brand)]}>请求测试预览图</Text>
                    <Spacer />
                  </HStack>
                </Button>

                {previewImageUrl ? (
                  <RNHostView matchContents={{ vertical: true }}>
                    <View style={[styles.previewWrap, { backgroundColor: colors.surface2 }]}>
                      <Image
                        source={{ uri: previewImageUrl }}
                        style={styles.previewImage}
                        contentFit="contain"
                        cachePolicy="none"
                        onLoad={() => setPreviewStatus('loaded')}
                        onError={() => setPreviewStatus('error')}
                      />
                      {previewStatus === 'loading' ? (
                        <View style={styles.previewOverlay}>
                          <ActivityIndicator color={colors.brand} />
                        </View>
                      ) : null}
                      {previewStatus === 'error' ? (
                        <View style={styles.previewOverlay}>
                          <RNText style={styles.previewError}>
                            图片加载失败，请检查服务器地址
                          </RNText>
                        </View>
                      ) : null}
                    </View>
                  </RNHostView>
                ) : null}
              </Section>

              <Section title="支持模板示例">
                {IMAGE_SERVICE_FORMAT_NOTES.map((note) => (
                  <Text
                    key={note}
                    modifiers={[
                      font({ design: 'monospaced', textStyle: 'footnote' }),
                      foregroundStyle({ type: 'hierarchical', style: 'secondary' }),
                      textSelection(true),
                    ]}
                  >
                    {note}
                  </Text>
                ))}
              </Section>
            </>
          ) : null}
        </Form>
      </Host>
    </SafeScreen>
  );
}

const styles = StyleSheet.create({
  host: {
    flex: 1,
  },
  previewWrap: {
    height: 160,
    borderRadius: 12,
    overflow: 'hidden',
    marginVertical: 6,
  },
  previewImage: {
    width: '100%',
    height: '100%',
  },
  previewOverlay: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    alignItems: 'center',
    justifyContent: 'center',
  },
  previewError: {
    color: '#FF3B30',
    fontSize: 12.5,
  },
});
