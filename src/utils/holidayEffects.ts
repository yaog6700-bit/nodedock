export type HolidayTheme = 'christmas' | 'newYear' | 'springFestival';

export interface ActiveHolidayInfo {
  theme: HolidayTheme;
  name: string;
  welcomeTitle: string;
  welcomeMessage: string;
  checkinTitle: string;
  dateKey: string;
}

/**
 * 2026–2038 年农历正月初一公历日期表（由 Apple Foundation.Calendar(.chinese) 精确生成）。
 * 除夕 = 正月初一前 1 天（offset = -1），春节氛围期覆盖「除夕 → 正月初三」（offset: -1 .. +2）。
 */
const LUNAR_NEW_YEAR_DAY_BY_YEAR: Record<number, [month: number, day: number]> = {
  2026: [2, 17],
  2027: [2, 6],
  2028: [1, 26],
  2029: [2, 13],
  2030: [2, 3],
  2031: [1, 23],
  2032: [2, 11],
  2033: [1, 31],
  2034: [2, 19],
  2035: [2, 8],
  2036: [1, 28],
  2037: [2, 15],
  2038: [2, 4],
};

function formatLocalDateKey(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function diffLocalDays(target: Date, refYear: number, refMonth: number, refDay: number): number {
  const a = Date.UTC(target.getFullYear(), target.getMonth(), target.getDate());
  const b = Date.UTC(refYear, refMonth - 1, refDay);
  return Math.round((a - b) / 86_400_000);
}

function detectLunarSpringOffsetViaIntl(d: Date): number | null {
  try {
    const fmt = new Intl.DateTimeFormat('en-u-ca-chinese', {
      month: 'numeric',
      day: 'numeric',
    });
    const readLunar = (dt: Date): { month: number; day: number } | null => {
      const parts = fmt.formatToParts(dt);
      const mStr = parts.find((p) => p.type === 'month')?.value ?? '';
      const dStr = parts.find((p) => p.type === 'day')?.value ?? '';
      // Leap months contain 'bis' or non-digits in en-u-ca-chinese
      if (!/^\d+$/.test(mStr) || !/^\d+$/.test(dStr)) return null;
      return { month: Number(mStr), day: Number(dStr) };
    };
    const today = readLunar(d);
    if (today && today.month === 1 && today.day >= 1 && today.day <= 3) {
      return today.day - 1; // 0 = 初一, 1 = 初二, 2 = 初三
    }
    const tomorrow = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1, 12, 0, 0);
    const next = readLunar(tomorrow);
    if (next && next.month === 1 && next.day === 1) {
      return -1; // 除夕
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * 按设备本地时区识别当前是否处于节日氛围期：
 * 1. 平安夜 & 圣诞节（12月24日 – 12月25日）
 * 2. 跨年夜 & 元旦（12月31日 – 1月1日）
 * 3. 农历除夕 & 春节（除夕 – 正月初三）
 */
export function detectActiveHoliday(date = new Date()): ActiveHolidayInfo | null {
  const year = date.getFullYear();
  const month = date.getMonth() + 1;
  const day = date.getDate();
  const dateKey = formatLocalDateKey(date);

  if (month === 12 && (day === 24 || day === 25)) {
    const isEve = day === 24;
    return {
      theme: 'christmas',
      name: isEve ? '平安夜' : '圣诞节',
      welcomeTitle: isEve ? '🎄 平安夜快乐' : '🎄 圣诞快乐',
      welcomeMessage: '愿你今夜温暖喜乐，主机稳定在线，鸡腿满满',
      checkinTitle: isEve ? '🎄 平安夜签到成功' : '🎄 圣诞快乐 · 签到成功',
      dateKey,
    };
  }

  if ((month === 12 && day === 31) || (month === 1 && day === 1)) {
    const isEve = month === 12;
    return {
      theme: 'newYear',
      name: isEve ? '跨年夜' : '元旦',
      welcomeTitle: isEve ? '🎆 跨年快乐' : '🎆 新年快乐',
      welcomeMessage: isEve ? '辞旧迎新，愿新的一年万事顺意' : '新岁启封，祝你新的一年好运连连',
      checkinTitle: '🎆 新年快乐 · 签到成功',
      dateKey,
    };
  }

  const knownLunar = LUNAR_NEW_YEAR_DAY_BY_YEAR[year];
  const springOffset = knownLunar
    ? diffLocalDays(date, year, knownLunar[0], knownLunar[1])
    : detectLunarSpringOffsetViaIntl(date);

  if (springOffset !== null && springOffset >= -1 && springOffset <= 2) {
    const isEve = springOffset === -1;
    return {
      theme: 'springFestival',
      name: isEve ? '除夕' : '春节',
      welcomeTitle: isEve ? '🧧 除夕团圆，岁岁平安' : '🧧 新春大吉，万事顺遂',
      welcomeMessage: '祝你新春鸿运当头，阖家幸福安康',
      checkinTitle: '🧧 新春大吉 · 签到成功',
      dateKey,
    };
  }

  return null;
}

export const HOLIDAY_PREVIEW_OPTIONS: {
  key: HolidayTheme;
  label: string;
  toastTitle: string;
  toastMessage: string;
}[] = [
  {
    key: 'christmas',
    label: '🎄 圣诞瑞雪飘落',
    toastTitle: '🎄 圣诞快乐',
    toastMessage: '晶莹雪花与圣诞树粒子预览中',
  },
  {
    key: 'newYear',
    label: '🎆 跨年流金彩雨',
    toastTitle: '🎆 新年快乐',
    toastMessage: '跨年流金星芒与庆典彩纸预览中',
  },
  {
    key: 'springFestival',
    label: '🧧 新春红包鸿运',
    toastTitle: '🧧 新春大吉',
    toastMessage: '除夕春节红包与金星粒子预览中',
  },
];
