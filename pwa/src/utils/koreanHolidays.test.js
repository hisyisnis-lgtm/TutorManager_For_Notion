import { describe, expect, it } from 'vitest';
import { toDatetimeLocal } from './dateUtils.js';
import {
  KOREAN_HOLIDAY_METADATA, KOREAN_HOLIDAY_YEARS,
  getKoreanCalendarDay, getKoreanHoliday, getKoreanHolidayLabel, hasKoreanHolidayData,
} from './koreanHolidays.js';

describe('대한민국 공휴일 스냅샷', () => {
  it('확인한 연도와 확인일을 노출하고 미지원 연도를 구분한다', () => {
    expect(KOREAN_HOLIDAY_YEARS).toEqual([2025, 2026, 2027]);
    expect(KOREAN_HOLIDAY_METADATA.checkedAt).toBe('2026-11-29');
    expect(hasKoreanHolidayData(2026)).toBe(true);
    expect(hasKoreanHolidayData('2026')).toBe(true);
    expect(hasKoreanHolidayData(2028)).toBe(false);
    expect(hasKoreanHolidayData('2026-01')).toBe(false);
    expect(hasKoreanHolidayData(null)).toBe(false);
  });

  it('2025년 임시공휴일·선거일과 같은 날의 두 공휴일을 포함한다', () => {
    expect(getKoreanHoliday('2025-01-27')).toBe('임시공휴일');
    expect(getKoreanHoliday('2025-06-03')).toBe('제21대 대통령선거');
    expect(getKoreanHoliday('2025-05-05')).toBe('어린이날 · 부처님오신날');
    expect(getKoreanHoliday('2025-05-06')).toBe('대체공휴일(부처님오신날)');
    expect(getKoreanHoliday('2025-10-08')).toBe('대체공휴일(추석)');
  });

  it('노동절·제헌절은 공휴일로 지정된 2026년부터 표시한다', () => {
    expect(getKoreanHoliday('2025-05-01')).toBe('');
    expect(getKoreanHoliday('2025-07-17')).toBe('');
    expect(getKoreanHoliday('2026-05-01')).toBe('노동절');
    expect(getKoreanHoliday('2026-07-17')).toBe('제헌절');
    expect(getKoreanHoliday('2027-05-03')).toBe('대체공휴일(노동절)');
    expect(getKoreanHoliday('2027-07-19')).toBe('대체공휴일(제헌절)');
  });

  it.each([
    ['2026-02-16', '설날 연휴'], ['2026-02-17', '설날'], ['2026-02-18', '설날 연휴'],
    ['2026-03-02', '대체공휴일(삼일절)'],
    ['2026-05-25', '대체공휴일(부처님오신날)'],
    ['2026-06-03', '전국동시지방선거'],
    ['2026-08-17', '대체공휴일(광복절)'],
    ['2026-09-24', '추석 연휴'], ['2026-09-25', '추석'], ['2026-09-26', '추석 연휴'],
    ['2026-10-05', '대체공휴일(개천절)'],
    ['2027-02-07', '설날'], ['2027-02-09', '대체공휴일(설날)'],
    ['2027-05-13', '부처님오신날'], ['2027-09-15', '추석'],
    ['2027-08-16', '대체공휴일(광복절)'], ['2027-10-04', '대체공휴일(개천절)'],
    ['2027-10-11', '대체공휴일(한글날)'], ['2027-12-27', '대체공휴일(성탄절)'],
  ])('%s의 공휴일 이름', (date, name) => {
    expect(getKoreanHoliday(date)).toBe(name);
  });

  it('주말이라고 대체공휴일을 임의로 만들지 않는다', () => {
    expect(getKoreanHoliday('2026-06-08')).toBe('');
    expect(getKoreanHoliday('2026-09-28')).toBe('');
    expect(getKoreanHoliday('2027-06-07')).toBe('');
  });

  it.each([[2026, 72, 120], [2027, 72, 119]])(
    '%s년 일요일 포함 공휴일 및 토요일 포함 휴일 수가 공식 월력요항과 일치한다',
    (year, expectedRedDays, expectedDaysOff) => {
      let redDays = 0, daysOff = 0;
      for (let date = new Date(`${year}-01-01T00:00:00Z`); date.getUTCFullYear() === year; date.setUTCDate(date.getUTCDate() + 1)) {
        const day = getKoreanCalendarDay(date.toISOString().slice(0, 10));
        if (day.isSunday || day.holidayName) redDays += 1;
        if (day.isSaturday || day.isSunday || day.holidayName) daysOff += 1;
      }
      expect(redDays).toBe(expectedRedDays);
      expect(daysOff).toBe(expectedDaysOff);
    },
  );
});

describe('캘린더 날짜·요일 경계', () => {
  it('토요일·일요일과 공휴일을 서로 독립적으로 반환한다', () => {
    expect(getKoreanCalendarDay('2026-12-12')).toEqual({
      weekday: 6, holidayName: '', isSaturday: true, isSunday: false, holidayDataAvailable: true,
    });
    expect(getKoreanCalendarDay('2026-03-01')).toEqual({
      weekday: 0, holidayName: '삼일절', isSaturday: false, isSunday: true, holidayDataAvailable: true,
    });
  });

  it('자료가 없는 연도도 주말은 계산하지만 공휴일 확인 완료로 표시하지 않는다', () => {
    expect(getKoreanCalendarDay('2028-01-01')).toEqual({
      weekday: 6, holidayName: '', isSaturday: true, isSunday: false, holidayDataAvailable: false,
    });
    expect(getKoreanCalendarDay('2028-02-29').weekday).toBe(2);
  });

  it.each(['', null, undefined, 20260101, '2026-2-17', '2026-02-29', '2026-04-31', '2026-13-01', '0000-01-01', '2026-03-01T15:30:00Z'])('유효한 날짜 문자열만 받는다: %s', value => {
    expect(getKoreanHoliday(value)).toBe('');
    expect(getKoreanCalendarDay(value)).toEqual({
      weekday: null, holidayName: '', isSaturday: false, isSunday: false, holidayDataAvailable: false,
    });
  });

  it('일정 ISO는 기존 KST 변환 후 조회하여 UTC 전날과 혼동하지 않는다', () => {
    const kstDate = toDatetimeLocal('2026-03-01T15:30:00Z').slice(0, 10);
    expect(kstDate).toBe('2026-03-02');
    expect(getKoreanCalendarDay(kstDate)).toMatchObject({
      weekday: 1, holidayName: '대체공휴일(삼일절)',
    });
  });
});

describe('날짜 칸에 표시하는 공휴일 이름', () => {
  it.each([
    ['기독탄신일', '성탄절'], ['1월 1일', '신정'],
    ['대체공휴일(부처님오신날)', '대체휴일'], ['대체공휴일(광복절)', '대체휴일'],
    ['어린이날 · 부처님오신날', '어린이날 · 부처님오신날'], ['새 임시공휴일', '새 임시공휴일'],
  ])('%s는 표시만 %s로 정리한다', (name, label) => {
    expect(getKoreanHolidayLabel(name)).toBe(label);
  });
});
