import Ionicons from '@react-native-vector-icons/ionicons';
import * as Haptics from 'expo-haptics';
import React, { useMemo, useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';

import type { NodeSummary } from '@/api';
import { useAppTheme } from '@/theme/ThemeProvider';
import { radius, spacing } from '@/theme/tokens';

export interface NodePickerSheetProps {
  visible: boolean;
  nodes: NodeSummary[];
  selectedNodeName: string;
  onSelect: (node: { name: string; title: string }) => void;
  onClose: () => void;
}

export function NodePickerSheet({
  visible,
  nodes,
  selectedNodeName,
  onSelect,
  onClose,
}: NodePickerSheetProps) {
  const { colors, typography } = useAppTheme();
  const [search, setSearch] = useState('');

  const filteredNodes = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return nodes.slice(0, 60);
    return nodes
      .filter((n) => n.title.toLowerCase().includes(q) || n.name.toLowerCase().includes(q))
      .slice(0, 60);
  }, [nodes, search]);

  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={onClose}
    >
      <View style={[styles.modalRoot, { backgroundColor: colors.canvas }]}>
        <View
          style={[
            styles.modalHeader,
            { backgroundColor: colors.card, borderBottomColor: colors.divider },
          ]}
        >
          <Text style={[typography.navTitle, { color: colors.textPrimary }]}>选择发布节点</Text>
          <Pressable hitSlop={8} onPress={onClose}>
            <Ionicons name="close" size={22} color={colors.textSecondary} />
          </Pressable>
        </View>

        <View
          style={[
            styles.modalSearchWrap,
            { backgroundColor: colors.card, borderBottomColor: colors.divider },
          ]}
        >
          <View style={[styles.modalSearchBox, { backgroundColor: colors.surface2 }]}>
            <Ionicons name="search" size={16} color={colors.textTertiary} />
            <TextInput
              value={search}
              onChangeText={setSearch}
              placeholder="搜索节点名称或英文标识..."
              placeholderTextColor={colors.textTertiary}
              autoCapitalize="none"
              autoCorrect={false}
              style={[styles.modalSearchInput, { color: colors.textPrimary }]}
            />
          </View>
        </View>

        <ScrollView keyboardShouldPersistTaps="handled">
          {filteredNodes.map((node) => {
            const active = selectedNodeName === node.name;
            return (
              <Pressable
                key={node.name}
                onPress={() => {
                  void Haptics.selectionAsync();
                  onSelect({ name: node.name, title: node.title || node.name });
                  onClose();
                }}
                style={({ pressed }) => [
                  styles.modalNodeRow,
                  {
                    backgroundColor: pressed ? colors.surface2 : colors.card,
                    borderBottomColor: colors.divider,
                  },
                ]}
              >
                <View style={styles.flex}>
                  <Text style={[typography.body, { color: colors.textPrimary, fontWeight: '600' }]}>
                    {node.title || node.name}
                  </Text>
                  <Text style={[typography.metadata, { color: colors.textTertiary }]}>
                    /{node.name}
                  </Text>
                </View>
                {active ? <Ionicons name="checkmark" size={18} color={colors.brand} /> : null}
              </Pressable>
            );
          })}
        </ScrollView>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  flex: {
    flex: 1,
  },
  modalRoot: {
    flex: 1,
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.lg,
    paddingVertical: 14,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  modalSearchWrap: {
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  modalSearchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    height: 38,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
  },
  modalSearchInput: {
    flex: 1,
    fontSize: 15,
    paddingVertical: 0,
  },
  modalNodeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing.lg,
    paddingVertical: 13,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
});
