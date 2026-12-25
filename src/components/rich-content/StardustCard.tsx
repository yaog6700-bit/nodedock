import Ionicons from '@react-native-vector-icons/ionicons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import React, { useState } from 'react';
import { ActivityIndicator, Platform, Pressable, StyleSheet, Text, View } from 'react-native';

import { fetchStardustReceiptStatus, memberAvatarUrl } from '@/api/account';
import { queryKeys } from '@/api/queryKeys';
import { AvatarImage } from '@/components/AvatarImage';
import { useAuth } from '@/store/AuthProvider';
import { useAppTheme } from '@/theme/ThemeProvider';
import { spacing } from '@/theme/tokens';
import type { StardustReceipt } from '@/utils/stardustMarker';
import { openStardustPaymentFlow } from '@/utils/stardustPayment';

interface StardustCardProps {
  receipt: StardustReceipt;
  topicId?: number;
  floor?: number;
  commentsPerPage?: number;
  compactTop?: boolean;
}

const COSMIC_CARD_GRADIENT =
  'radial-gradient(circle at 16% 18%, rgba(112, 206, 232, 0.34) 0%, rgba(112, 206, 232, 0) 56%), radial-gradient(circle at 86% 16%, rgba(202, 138, 252, 0.32) 0%, rgba(202, 138, 252, 0) 58%), linear-gradient(112deg, #334A53 0%, #4E3B64 52%, #483343 100%)';

function StardustOrbBadge() {
  return (
    <View style={styles.orbBadge}>
      {Platform.OS === 'ios' ? (
        <SymbolView name="sparkles" size={14} tintColor="#FFE38E" />
      ) : (
        <Ionicons name="sparkles" size={13} color="#FFE38E" />
      )}
    </View>
  );
}

export function StardustCard({
  receipt,
  topicId,
  floor,
  commentsPerPage,
  compactTop = false,
}: StardustCardProps) {
  const { colors } = useAppTheme();
  const { hasWebSession, webSession, accountKey } = useAuth();
  const queryClient = useQueryClient();
  const [openingPayment, setOpeningPayment] = useState(false);

  const statusQueryKey = queryKeys.stardustReceiptStatus(
    accountKey,
    receipt.memberId,
    receipt.refId,
  );

  const {
    data: status,
    isLoading,
    isError,
    refetch,
  } = useQuery({
    queryKey: statusQueryKey,
    queryFn: ({ signal }) =>
      fetchStardustReceiptStatus(receipt.memberId, receipt.refId, webSession?.uid, signal),
    enabled: hasWebSession,
    staleTime: 45 * 1000,
    retry: 1,
  });

  const handlePressCard = async () => {
    if (openingPayment) return;
    void Haptics.selectionAsync();

    if (!hasWebSession) {
      router.push('/web-signin');
      return;
    }

    setOpeningPayment(true);
    try {
      await openStardustPaymentFlow(receipt, {
        topicId,
        floor,
        commentsPerPage,
        cookieHeader: webSession?.cookie ?? null,
      });
      void queryClient.invalidateQueries({ queryKey: statusQueryKey });
      void queryClient.invalidateQueries({ queryKey: queryKeys.balance() });
      void queryClient.invalidateQueries({ queryKey: [...queryKeys.all, 'stardust'] });
    } finally {
      setOpeningPayment(false);
    }
  };

  const handlePressFooter = () => {
    void Haptics.selectionAsync();
    if (!hasWebSession) {
      router.push('/web-signin');
      return;
    }
    if (isError) {
      void refetch();
      return;
    }
    router.push({
      pathname: '/in-app-browser',
      params: { url: receipt.ledgerUrl },
    });
  };

  const noteText = receipt.description.trim() || 'Pay with Stardust';
  const isCompletedOneTime = Boolean(status?.paid && receipt.oneTime);
  const countLabel = status ? `${status.count}${status.hasMore ? '+' : ''}` : '0';
  const totalLabel = status ? `${status.total}${status.hasMore ? '+' : ''}` : '0';
  const greenHighlight = colors.isDark ? '#32D74B' : '#1E9E3E';

  return (
    <View style={[styles.wrap, compactTop ? styles.wrapCompactTop : styles.wrapSpacedTop]}>
      <Pressable
        onPress={() => void handlePressCard()}
        disabled={openingPayment}
        accessibilityRole="button"
        accessibilityLabel={`星辰互动 ${receipt.amount} 星辰，${noteText}，编号 ${receipt.refId}${
          receipt.oneTime ? '，单次' : ''
        }`}
        style={({ pressed }) => [
          styles.card,
          {
            experimental_backgroundImage: COSMIC_CARD_GRADIENT,
            opacity: pressed || openingPayment ? 0.88 : 1,
            transform: [{ scale: pressed ? 0.992 : 1 }],
          },
        ]}
      >
        <View pointerEvents="none" style={styles.cardInnerBorder} />

        <AvatarImage
          uri={memberAvatarUrl(receipt.memberId)}
          style={styles.avatar}
          iconSize={20}
          transition={120}
        />

        <View style={styles.detailsCol}>
          <View style={styles.topRow}>
            <View style={styles.amountGroup}>
              <Text style={styles.amountText} maxFontSizeMultiplier={1.25}>
                {receipt.amount}
              </Text>
              <StardustOrbBadge />
              <Text style={styles.unitLabel} maxFontSizeMultiplier={1.2}>
                星辰
              </Text>
            </View>

            <View style={styles.metaCol}>
              <Text style={styles.refText} maxFontSizeMultiplier={1.2}>
                Ref ID {receipt.refId}
              </Text>
              {receipt.oneTime ? (
                <View style={styles.oneTimePill}>
                  <Text style={styles.oneTimeText} maxFontSizeMultiplier={1.15}>
                    Onetime
                  </Text>
                </View>
              ) : null}
            </View>
          </View>

          <View style={styles.bottomRow}>
            <Text style={styles.noteText} numberOfLines={2} maxFontSizeMultiplier={1.25}>
              {noteText}
            </Text>

            <View style={[styles.actionPill, isCompletedOneTime ? styles.actionPillDone : null]}>
              {openingPayment ? (
                <ActivityIndicator size="small" color="#FFFFFF" />
              ) : (
                <>
                  {isCompletedOneTime ? (
                    <Ionicons name="checkmark-circle" size={12.5} color="#7AF29B" />
                  ) : null}
                  <Text style={styles.actionPillText} maxFontSizeMultiplier={1.15}>
                    {isCompletedOneTime ? '已参与' : '星辰收付'}
                  </Text>
                  {!isCompletedOneTime ? (
                    <Ionicons name="chevron-forward" size={11} color="rgba(255, 255, 255, 0.85)" />
                  ) : null}
                </>
              )}
            </View>
          </View>
        </View>
      </Pressable>

      <Pressable
        hitSlop={6}
        onPress={handlePressFooter}
        accessibilityRole="button"
        style={({ pressed }) => [styles.footerBtn, pressed && { opacity: 0.65 }]}
      >
        {!hasWebSession ? (
          <Text style={[styles.footerText, { color: colors.textSecondary }]}>
            登录后可查看流水状态与参与星辰互动
          </Text>
        ) : isLoading && !status ? (
          <View style={styles.footerInlineRow}>
            <ActivityIndicator
              size="small"
              color={colors.textTertiary}
              style={styles.footerSpinner}
            />
            <Text style={[styles.footerText, { color: colors.textTertiary }]}>
              正在读取星辰流水…
            </Text>
          </View>
        ) : isError ? (
          <View style={styles.footerInlineRow}>
            <Ionicons name="refresh-outline" size={12.5} color={colors.textSecondary} />
            <Text style={[styles.footerText, { color: colors.textSecondary }]}>
              读取星辰流水失败，轻点重试
            </Text>
          </View>
        ) : status ? (
          <View style={styles.footerInlineRow}>
            <Text style={[styles.footerText, { color: colors.textSecondary }]}>
              {status.paid ? '已参与 · ' : '未参与 · '}共{' '}
              <Text style={[styles.footerCountHighlight, { color: greenHighlight }]}>
                {countLabel}
              </Text>{' '}
              笔，累计 {totalLabel} 🌌
            </Text>
            <Ionicons name="chevron-forward" size={12} color={colors.textTertiary} />
          </View>
        ) : null}
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    width: '100%',
    maxWidth: 380,
    alignSelf: 'flex-start',
  },
  wrapSpacedTop: {
    marginTop: spacing.sm,
  },
  wrapCompactTop: {
    marginTop: 2,
  },
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    paddingHorizontal: 14,
    paddingVertical: 13,
    borderRadius: 12,
    borderCurve: 'continuous',
    backgroundColor: '#37354A',
    overflow: 'hidden',
  },
  cardInnerBorder: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    borderRadius: 12,
    borderCurve: 'continuous',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255, 255, 255, 0.22)',
  },
  avatar: {
    width: 50,
    height: 50,
    borderRadius: 11,
    backgroundColor: 'rgba(255, 255, 255, 0.14)',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255, 255, 255, 0.26)',
  },
  detailsCol: {
    flex: 1,
    gap: 6,
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 8,
  },
  amountGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  amountText: {
    color: '#FFFFFF',
    fontSize: 22,
    lineHeight: 26,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  orbBadge: {
    width: 22,
    height: 22,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(255, 227, 142, 0.16)',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255, 227, 142, 0.38)',
  },
  unitLabel: {
    color: 'rgba(255, 255, 255, 0.78)',
    fontSize: 12,
    fontWeight: '600',
    marginLeft: 1,
  },
  metaCol: {
    alignItems: 'flex-end',
    gap: 3,
  },
  refText: {
    color: 'rgba(255, 255, 255, 0.76)',
    fontSize: 10.5,
    fontWeight: '500',
    fontVariant: ['tabular-nums'],
  },
  oneTimePill: {
    paddingHorizontal: 6,
    paddingVertical: 1.5,
    borderRadius: 999,
    backgroundColor: 'rgba(255, 255, 255, 0.15)',
  },
  oneTimeText: {
    color: 'rgba(255, 255, 255, 0.92)',
    fontSize: 9.5,
    fontWeight: '600',
    letterSpacing: 0.2,
  },
  bottomRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  noteText: {
    flex: 1,
    color: 'rgba(255, 255, 255, 0.92)',
    fontSize: 12.5,
    lineHeight: 17,
    fontWeight: '500',
  },
  actionPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 999,
    backgroundColor: 'rgba(255, 255, 255, 0.18)',
  },
  actionPillDone: {
    backgroundColor: 'rgba(122, 242, 155, 0.18)',
  },
  actionPillText: {
    color: '#FFFFFF',
    fontSize: 11.5,
    fontWeight: '600',
  },
  footerBtn: {
    paddingTop: 6,
    paddingBottom: 2,
    paddingHorizontal: 4,
    alignSelf: 'flex-start',
  },
  footerInlineRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  footerSpinner: {
    transform: [{ scale: 0.78 }],
  },
  footerText: {
    fontSize: 12,
    lineHeight: 16,
  },
  footerCountHighlight: {
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
});
