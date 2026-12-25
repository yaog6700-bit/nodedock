import { StyleSheet } from 'react-native';

import type { ThemeMode, ViewMode } from '@/theme/ThemeProvider';
import { radius, spacing } from '@/theme/tokens';

export const APPEARANCE_OPTIONS: { key: ThemeMode; label: string }[] = [
  { key: 'light', label: '日间纯白' },
  { key: 'dark', label: '纯黑夜间 (OLED)' },
  { key: 'system', label: '跟随系统' },
];

export const VIEW_MODE_CARDS: { key: ViewMode; title: string; subtitle: string }[] = [
  { key: 'card', title: '卡片视图', subtitle: '圆角分区 · 层级清晰' },
  { key: 'classic', title: '经典紧凑', subtitle: '通栏列表 · 高效密度' },
];

export const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  scrollContent: {
    paddingHorizontal: 0,
    paddingBottom: spacing.xl,
  },
  accountHeader: {
    paddingHorizontal: 24,
    paddingTop: 10,
    paddingBottom: 18,
  },
  headerTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  avatar: {
    width: 42,
    height: 42,
    borderRadius: 21,
  },
  guestAvatar: {
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: StyleSheet.hairlineWidth,
  },
  checkinSpinner: {
    transform: [{ scale: 0.68 }],
  },
  identityBlock: {
    marginTop: 11,
    gap: 4,
  },
  screenNameRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
  },
  nameAndLevelTap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexShrink: 1,
  },
  screenName: {
    fontSize: 18.5,
    fontWeight: '800',
    letterSpacing: -0.2,
    flexShrink: 1,
  },
  levelBadge: {
    height: 22,
    paddingHorizontal: 8,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  levelBadgeText: {
    fontSize: 11.5,
    fontWeight: '700',
  },
  inlineCheckinBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3.5,
    height: 22,
    paddingHorizontal: 8.5,
    borderRadius: radius.pill,
    flexShrink: 0,
  },
  inlineCheckinText: {
    fontSize: 11.5,
    fontWeight: '700',
  },
  reloginBanner: {
    marginTop: 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
  },
  reloginBannerText: {
    flex: 1,
    fontSize: 12.5,
    fontWeight: '600',
  },
  bioText: {
    fontSize: 14.5,
    lineHeight: 20,
    fontWeight: '400',
  },
  statsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 16,
    marginTop: 11,
  },
  statItem: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 4,
  },
  statNumber: {
    fontSize: 14.5,
    fontWeight: '700',
  },
  statLabel: {
    fontSize: 14.5,
    fontWeight: '400',
  },
  guestLoginCapsule: {
    alignSelf: 'flex-start',
    marginTop: 12,
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: radius.pill,
  },
  guestLoginText: {
    fontSize: 13.5,
    fontWeight: '700',
  },
  guestCardWrap: {
    paddingHorizontal: 16,
    paddingTop: 8,
    paddingBottom: 16,
  },
  guestCard: {
    padding: 16,
    borderRadius: 18,
    borderCurve: 'continuous',
    borderWidth: StyleSheet.hairlineWidth,
    gap: 10,
  },
  guestCardTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  guestIconBadge: {
    width: 42,
    height: 42,
    borderRadius: 13,
    borderCurve: 'continuous',
    alignItems: 'center',
    justifyContent: 'center',
  },
  guestCardTitle: {
    fontSize: 17.5,
    fontWeight: '800',
    letterSpacing: -0.2,
  },
  guestCardDesc: {
    fontSize: 13,
    lineHeight: 18.5,
    fontWeight: '400',
  },
  guestPerksRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginTop: 2,
  },
  guestPerkChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 3.5,
    borderRadius: radius.pill,
  },
  guestPerkText: {
    fontSize: 11.5,
    fontWeight: '600',
  },
  guestPrimaryBtn: {
    marginTop: 4,
    height: 40,
    borderRadius: radius.pill,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  guestPrimaryBtnText: {
    color: '#FFFFFF',
    fontSize: 14.5,
    fontWeight: '700',
  },
  insetDivider: {
    height: StyleSheet.hairlineWidth,
    marginHorizontal: 24,
  },
  xMenuContainer: {
    paddingVertical: 12,
    paddingHorizontal: 14,
    gap: 2,
  },
  xMenuRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 18,
    paddingHorizontal: 10,
    paddingVertical: 13.5,
    borderRadius: radius.md,
    borderCurve: 'continuous',
  },
  xMenuIconBox: {
    width: 26,
    alignItems: 'center',
    justifyContent: 'center',
  },
  xMenuTitle: {
    fontSize: 19,
    fontWeight: '700',
    letterSpacing: -0.2,
  },
  flexSpacer: {
    flex: 1,
  },
  unreadBadge: {
    minWidth: 22,
    height: 22,
    paddingHorizontal: 7,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
  },
  unreadBadgeText: {
    color: '#FFFFFF',
    fontSize: 11.5,
    fontWeight: '700',
  },
  bottomBarWrap: {
    paddingTop: 4,
  },
  bottomBar: {
    height: 49,
    paddingHorizontal: 18,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  sunMoonBtn: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  personaCapsule: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    padding: 3,
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
  },
  personaOption: {
    minWidth: 48,
    minHeight: 32,
    paddingHorizontal: 13,
    paddingVertical: 6,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  personaOptionText: {
    fontSize: 12.5,
  },
  sheetBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.4)',
    justifyContent: 'flex-end',
  },
  bottomSheet: {
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderCurve: 'continuous',
    paddingTop: 10,
  },
  sheetGrabber: {
    alignSelf: 'center',
    width: 38,
    height: 4.5,
    borderRadius: 2.5,
  },
  sheetTitle: {
    fontSize: 18,
    fontWeight: '800',
    textAlign: 'center',
    marginTop: 14,
    marginBottom: 14,
  },
  sheetAccountRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 22,
    paddingVertical: 12,
  },
  sheetAccountMeta: {
    flex: 1,
    gap: 2,
  },
  sheetAccountName: {
    fontSize: 15.5,
    fontWeight: '700',
  },
  sheetAccountSub: {
    fontSize: 13.5,
  },
  sheetButtonGroup: {
    paddingHorizontal: 20,
    marginTop: 10,
    gap: 10,
  },
  sheetOutlineCapsule: {
    paddingVertical: 12.5,
    borderRadius: radius.pill,
    borderWidth: 1.2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sheetOutlineCapsuleText: {
    fontSize: 15,
    fontWeight: '700',
  },
  sheetDestructiveBtn: {
    paddingVertical: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sheetDestructiveText: {
    fontSize: 14.5,
    fontWeight: '600',
  },
  personaCardsRow: {
    flexDirection: 'row',
    gap: 10,
    paddingHorizontal: 20,
    marginBottom: 12,
  },
  personaCard: {
    flex: 1,
    padding: 12,
    borderRadius: 14,
    borderCurve: 'continuous',
    gap: 5,
  },
  personaCardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  personaCardTitle: {
    fontSize: 14.5,
    fontWeight: '700',
  },
  personaCardSub: {
    fontSize: 12,
  },
  appearanceList: {
    marginBottom: 14,
  },
  appearanceRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 24,
    paddingVertical: 11,
  },
  appearanceRowLabel: {
    fontSize: 15.5,
    fontWeight: '600',
  },
  swatchesRow: {
    paddingHorizontal: 24,
    gap: 14,
    paddingVertical: 4,
  },
  swatchCircle: {
    width: 30,
    height: 30,
    borderRadius: 15,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
