import { Form, Host, Picker, Section, Text } from '@expo/ui/swift-ui';
import {
  font,
  foregroundStyle,
  labelsHidden,
  pickerStyle,
  tag,
  textSelection,
  tint,
} from '@expo/ui/swift-ui/modifiers';
import * as Haptics from 'expo-haptics';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import React, { useState } from 'react';
import { StyleSheet } from 'react-native';

import { SafeScreen } from '@/components/SafeScreen';
import { getIosNativeFormScreenOptions, SettingsLinkRow } from '@/components/settings/SettingsRows';
import { PRIVACY_SECTIONS, TERMS_SECTIONS } from '@/constants/legalContent';
import { useAppTheme } from '@/theme/ThemeProvider';
import { openSupportForm, SUPPORT_FORM_URL } from '@/utils/moderationActions';

type LegalTab = 'privacy' | 'terms';

export function NativeLegalScreen() {
  const { tab } = useLocalSearchParams<{ tab?: string }>();
  const { colors } = useAppTheme();
  const [activeTab, setActiveTab] = useState<LegalTab>(tab === 'terms' ? 'terms' : 'privacy');

  const sections = activeTab === 'privacy' ? PRIVACY_SECTIONS : TERMS_SECTIONS;
  const title = activeTab === 'privacy' ? '隐私政策' : '用户协议与社区规范';

  return (
    <SafeScreen>
      <Stack.Screen options={getIosNativeFormScreenOptions(title, colors.isDark)} />
      <Stack.Toolbar placement="right">
        <Stack.Toolbar.Button variant="done" onPress={() => router.back()}>
          完成
        </Stack.Toolbar.Button>
      </Stack.Toolbar>

      <Host
        style={styles.host}
        colorScheme={colors.isDark ? 'dark' : 'light'}
        modifiers={[tint(colors.brand)]}
      >
        <Form>
          <Section>
            <Picker
              label="隐私与条款切换"
              selection={activeTab}
              onSelectionChange={(next: string) => {
                void Haptics.selectionAsync();
                setActiveTab(next as LegalTab);
              }}
              modifiers={[pickerStyle('segmented'), labelsHidden()]}
            >
              <Text modifiers={[tag('privacy')]}>隐私政策</Text>
              <Text modifiers={[tag('terms')]}>用户协议 (EULA)</Text>
            </Picker>
          </Section>

          {sections.map((section) => (
            <Section key={section.heading} title={section.heading}>
              <Text
                modifiers={[
                  font({ textStyle: 'subheadline' }),
                  foregroundStyle({ type: 'hierarchical', style: 'primary' }),
                  textSelection(true),
                ]}
              >
                {section.body}
              </Text>
            </Section>
          ))}

          <Section title="支持与举报">
            <SettingsLinkRow
              title="问题反馈与内容举报"
              subtitle={SUPPORT_FORM_URL}
              systemName="bubble.left.and.exclamationmark.bubble.right.fill"
              color="blue"
              external
              onPress={() => {
                void openSupportForm();
              }}
            />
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
});
