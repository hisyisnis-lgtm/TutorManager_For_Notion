// 한국천문연구원 달력자료 + 우주항공청 월력요항 + 인사혁신처 임시공휴일 공고.
// 음력/대체공휴일을 추정하지 않는다. 연도 추가·임시 지정 시 아래 스냅샷을 갱신한다.
// 출처와 갱신 절차: 04_docs/design/korean-calendar-holidays.md
const holidays = Object.freeze({
  2025: Object.freeze({
    '01-01': '신정',
    '01-27': '임시공휴일',
    '01-28': '설날 연휴',
    '01-29': '설날',
    '01-30': '설날 연휴',
    '03-01': '삼일절',
    '03-03': '대체공휴일(삼일절)',
    '05-05': '어린이날 · 부처님오신날',
    '05-06': '대체공휴일(부처님오신날)',
    '06-03': '제21대 대통령선거',
    '06-06': '현충일',
    '08-15': '광복절',
    '10-03': '개천절',
    '10-05': '추석 연휴',
    '10-06': '추석',
    '10-07': '추석 연휴',
    '10-08': '대체공휴일(추석)',
    '10-09': '한글날',
    '12-25': '성탄절',
  }),
  2026: Object.freeze({
    '01-01': '신정',
    '02-16': '설날 연휴',
    '02-17': '설날',
    '02-18': '설날 연휴',
    '03-01': '삼일절',
    '03-02': '대체공휴일(삼일절)',
    '05-01': '노동절',
    '05-05': '어린이날',
    '05-24': '부처님오신날',
    '05-25': '대체공휴일(부처님오신날)',
    '06-03': '전국동시지방선거',
    '06-06': '현충일',
    '07-17': '제헌절',
    '08-15': '광복절',
    '08-17': '대체공휴일(광복절)',
    '09-24': '추석 연휴',
    '09-25': '추석',
    '09-26': '추석 연휴',
    '10-03': '개천절',
    '10-05': '대체공휴일(개천절)',
    '10-09': '한글날',
    '12-25': '성탄절',
  }),
  2027: Object.freeze({
    '01-01': '신정',
    '02-06': '설날 연휴',
    '02-07': '설날',
    '02-08': '설날 연휴',
    '02-09': '대체공휴일(설날)',
    '03-01': '삼일절',
    '05-01': '노동절',
    '05-03': '대체공휴일(노동절)',
    '05-05': '어린이날',
    '05-13': '부처님오신날',
    '06-06': '현충일',
    '07-17': '제헌절',
    '07-19': '대체공휴일(제헌절)',
    '08-15': '광복절',
    '08-16': '대체공휴일(광복절)',
    '09-14': '추석 연휴',
    '09-15': '추석',
    '09-16': '추석 연휴',
    '10-03': '개천절',
    '10-04': '대체공휴일(개천절)',
    '10-09': '한글날',
    '10-11': '대체공휴일(한글날)',
    '12-25': '성탄절',
    '12-27': '대체공휴일(성탄절)',
  }),
});

export const KOREAN_HOLIDAY_YEARS = Object.freeze(Object.keys(holidays).map(Number));
export const KOREAN_HOLIDAY_METADATA = Object.freeze({
  checkedAt: '2026-11-29',
  years: KOREAN_HOLIDAY_YEARS,
  sources: Object.freeze([
    'https://astro.kasi.re.kr/kor/life/post/calendarData?search_year=2025',
    'https://astro.kasi.re.kr/kor/life/post/calendarData?search_year=2026',
    'https://astro.kasi.re.kr/kor/life/post/calendarData?search_year=2027',
    'https://www.kasa.go.kr/prog/plcyBrf/brief/kor/sub01_01_04/view.do?plcyBrfNo=431',
    'https://www.mpm.go.kr/mpm/comm/noti/mpmNotice/?boardId=bbs_0000000000000205&cntId=904&mode=view',
    'https://www.mpm.go.kr/mpm/comm/noti/mpmNotice/?boardId=bbs_0000000000000205&cntId=928&mode=view',
  ]),
});

/** 스냅샷에 없는 연도는 공휴일 없음으로 단정하지 않는다. */
export function hasKoreanHolidayData(year) {
  return /^(\d{4})$/.test(String(year)) && Object.hasOwn(holidays, year);
}

/** 캘린더의 YYYY-MM-DD만 받는다. 타임스탬프는 호출부에서 KST 날짜로 변환한다. */
function parseCalendarDay(value) {
  if (typeof value !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(value) || value.startsWith('0000')) return null;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value ? date : null;
}

export function getKoreanHoliday(dateString) {
  if (!parseCalendarDay(dateString)) return '';
  return holidays[dateString.slice(0, 4)]?.[dateString.slice(5)] || '';
}

/** Compact calendar labels only; provider names remain unchanged in data and accessibility text. */
export function getKoreanHolidayLabel(name) {
  if (name === '기독탄신일') return '성탄절';
  if (name === '1월 1일') return '신정';
  if (typeof name === 'string' && /^대체공휴일\(.+\)$/.test(name)) return '대체휴일';
  return typeof name === 'string' ? name : '';
}

export function getKoreanCalendarDay(dateString) {
  const date = parseCalendarDay(dateString);
  const weekday = date ? date.getUTCDay() : null;
  return {
    weekday,
    holidayName: date ? getKoreanHoliday(dateString) : '',
    isSaturday: weekday === 6,
    isSunday: weekday === 0,
    holidayDataAvailable: Boolean(date && hasKoreanHolidayData(dateString.slice(0, 4))),
  };
}
