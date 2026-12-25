import { getDevicePrefs, loadDevicePrefs } from '@/store/devicePrefs';
import { getPrefItem, setPrefItem, STORAGE_KEYS } from '@/store/storage';
import { playNativeHolidayEffect, stopNativeHolidayEffect } from '@/utils/cookieBridge';
import {
  detectActiveHoliday,
  HOLIDAY_PREVIEW_OPTIONS,
  type ActiveHolidayInfo,
  type HolidayTheme,
} from '@/utils/holidayEffects';
import { toastSuccess } from '@/utils/toast';

let launchHolidayPlayedInSession = false;

/**
 * 冷启动进入主界面后检查今天是否为节日：
 * - 若开启了「节日氛围彩蛋」，播放一次 4.2 秒轻盈迎宾飘落特效；
 * - 同一自然日首次打开时附带一句温馨节日祝福轻提示。
 */
export async function runLaunchHolidayWelcomeIfNeeded(): Promise<void> {
  if (launchHolidayPlayedInSession) return;
  const prefs = await loadDevicePrefs();
  if (!prefs.holidayEffects) return;

  const holiday = detectActiveHoliday(new Date());
  if (!holiday) return;

  launchHolidayPlayedInSession = true;
  await playNativeHolidayEffect(holiday.theme, 'burst');

  const lastGreetDay = await getPrefItem(STORAGE_KEYS.HOLIDAY_LAST_GREET_DAY);
  if (lastGreetDay !== holiday.dateKey) {
    await setPrefItem(STORAGE_KEYS.HOLIDAY_LAST_GREET_DAY, holiday.dateKey);
    toastSuccess(holiday.welcomeTitle, {
      message: holiday.welcomeMessage,
      iosIcon: 'sparkles',
    });
  }
}

/**
 * 每日签到成功时触发节日庆典粒子雨，并返回节日专属签到标题（非节日或关闭开关时返回 null）。
 */
export function triggerCheckinHolidayCelebration(): ActiveHolidayInfo | null {
  if (!getDevicePrefs().holidayEffects) return null;
  const holiday = detectActiveHoliday(new Date());
  if (!holiday) return null;
  void playNativeHolidayEffect(holiday.theme, 'burst');
  return holiday;
}

/**
 * 设置页手动点击预览指定节日粒子特效。
 */
export function previewHolidayCelebration(theme: HolidayTheme): void {
  void playNativeHolidayEffect(theme, 'burst');
  const preset = HOLIDAY_PREVIEW_OPTIONS.find((item) => item.key === theme);
  if (preset) {
    toastSuccess(preset.toastTitle, {
      message: preset.toastMessage,
      iosIcon: 'sparkles',
    });
  }
}

export function stopHolidayCelebration(): void {
  void stopNativeHolidayEffect();
}
