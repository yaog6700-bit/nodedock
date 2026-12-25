import { detectActiveHoliday } from '@/utils/holidayEffects';

describe('detectActiveHoliday', () => {
  it('recognizes Christmas Eve (Dec 24) and Christmas Day (Dec 25)', () => {
    const eve = detectActiveHoliday(new Date(2026, 11, 24, 10, 0, 0));
    expect(eve?.theme).toBe('christmas');
    expect(eve?.name).toBe('平安夜');

    const xmas = detectActiveHoliday(new Date(2026, 11, 25, 20, 0, 0));
    expect(xmas?.theme).toBe('christmas');
    expect(xmas?.name).toBe('圣诞节');
  });

  it('recognizes New Year Eve (Dec 31) and New Year Day (Jan 1)', () => {
    const nye = detectActiveHoliday(new Date(2026, 11, 31, 23, 30, 0));
    expect(nye?.theme).toBe('newYear');
    expect(nye?.name).toBe('跨年夜');

    const ny = detectActiveHoliday(new Date(2027, 0, 1, 9, 0, 0));
    expect(ny?.theme).toBe('newYear');
    expect(ny?.name).toBe('元旦');
  });

  it('recognizes Lunar New Year Eve through Lunar Jan 3 across years', () => {
    // 2027 Lunar New Year Day is 2027-02-06 -> Eve is 2027-02-05, Day 3 is 2027-02-08
    const lunarEve = detectActiveHoliday(new Date(2027, 1, 5, 18, 0, 0));
    expect(lunarEve?.theme).toBe('springFestival');
    expect(lunarEve?.name).toBe('除夕');

    const lunarDay1 = detectActiveHoliday(new Date(2027, 1, 6, 9, 0, 0));
    expect(lunarDay1?.theme).toBe('springFestival');
    expect(lunarDay1?.name).toBe('春节');

    const lunarDay3 = detectActiveHoliday(new Date(2027, 1, 8, 12, 0, 0));
    expect(lunarDay3?.theme).toBe('springFestival');

    const afterSpring = detectActiveHoliday(new Date(2027, 1, 9, 12, 0, 0));
    expect(afterSpring).toBeNull();
  });

  it('returns null on regular non-holiday dates', () => {
    expect(detectActiveHoliday(new Date(2026, 11, 23, 12, 0, 0))).toBeNull();
    expect(detectActiveHoliday(new Date(2027, 4, 15, 12, 0, 0))).toBeNull();
  });
});
