import {
  BottomSheet,
  Button,
  HStack,
  Host,
  Image,
  List,
  NavigationStack,
  Spacer,
  Text,
  Toolbar,
  ToolbarItem,
  useNativeState,
  VStack,
} from '@expo/ui/swift-ui';
import {
  font,
  foregroundStyle,
  navigationBarTitleDisplayMode,
  navigationTitle,
  presentationDetents,
  presentationDragIndicator,
  searchable,
  tint,
} from '@expo/ui/swift-ui/modifiers';
import * as Haptics from 'expo-haptics';
import React, { useMemo, useState } from 'react';
import { StyleSheet } from 'react-native';

import type { NodePickerSheetProps } from './NodePickerSheet';

import { SettingsIcon } from '@/components/settings/SettingsRows';
import { useAppTheme } from '@/theme/ThemeProvider';

export type { NodePickerSheetProps };

function NodePickerSheetBody({
  nodes,
  selectedNodeName,
  brandColor,
  onSelect,
  onClose,
}: Omit<NodePickerSheetProps, 'visible'> & { brandColor: string }) {
  const [filterText, setFilterText] = useState('');
  const queryState = useNativeState('');

  const filteredNodes = useMemo(() => {
    const q = filterText.trim().toLowerCase();
    if (!q) return nodes.slice(0, 60);
    return nodes
      .filter((n) => n.title.toLowerCase().includes(q) || n.name.toLowerCase().includes(q))
      .slice(0, 60);
  }, [filterText, nodes]);

  return (
    <NavigationStack
      modifiers={[
        presentationDetents(['medium', 'large']),
        presentationDragIndicator('visible'),
        tint(brandColor),
      ]}
    >
      <Toolbar>
        <List
          modifiers={[
            navigationTitle('选择发布板块'),
            navigationBarTitleDisplayMode('inline'),
            searchable(queryState, {
              placement: 'navigationBarDrawer',
              prompt: '搜索板块名称或英文标识...',
              onChange: setFilterText,
            }),
          ]}
        >
          {filteredNodes.map((node) => {
            const active = selectedNodeName === node.name;
            return (
              <Button
                key={node.name}
                onPress={() => {
                  void Haptics.selectionAsync();
                  onSelect({ name: node.name, title: node.title || node.name });
                  onClose();
                }}
              >
                <HStack spacing={12}>
                  <SettingsIcon
                    systemName="square.grid.2x2.fill"
                    color={active ? 'orange' : 'blue'}
                  />
                  <VStack alignment="leading" spacing={2}>
                    <Text
                      modifiers={[
                        font({ weight: active ? 'semibold' : 'regular' }),
                        foregroundStyle({ type: 'hierarchical', style: 'primary' }),
                      ]}
                    >
                      {node.title || node.name}
                    </Text>
                    <Text
                      modifiers={[
                        font({ textStyle: 'caption', design: 'monospaced' }),
                        foregroundStyle({ type: 'hierarchical', style: 'secondary' }),
                      ]}
                    >
                      {`/${node.name}`}
                    </Text>
                  </VStack>
                  <Spacer />
                  {active ? <Image systemName="checkmark" size={15} color={brandColor} /> : null}
                </HStack>
              </Button>
            );
          })}
        </List>

        <Toolbar.Content>
          <ToolbarItem placement="topBarTrailing">
            <Button role="close" onPress={onClose} />
          </ToolbarItem>
        </Toolbar.Content>
      </Toolbar>
    </NavigationStack>
  );
}

export function NodePickerSheet({
  visible,
  nodes,
  selectedNodeName,
  onSelect,
  onClose,
}: NodePickerSheetProps) {
  const { colors } = useAppTheme();

  return (
    <Host style={styles.sheetHost} colorScheme={colors.isDark ? 'dark' : 'light'}>
      <BottomSheet
        isPresented={visible}
        onIsPresentedChange={(open) => {
          if (!open) onClose();
        }}
      >
        <NodePickerSheetBody
          nodes={nodes}
          selectedNodeName={selectedNodeName}
          brandColor={colors.brand}
          onSelect={onSelect}
          onClose={onClose}
        />
      </BottomSheet>
    </Host>
  );
}

const styles = StyleSheet.create({
  sheetHost: {
    position: 'absolute',
    width: 0,
    height: 0,
  },
});
