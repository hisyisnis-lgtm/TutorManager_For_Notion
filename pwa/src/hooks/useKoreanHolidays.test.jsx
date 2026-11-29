import { act, cleanup, fireEvent, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { fetchKoreanHolidays } = vi.hoisted(() => ({ fetchKoreanHolidays: vi.fn() }));
vi.mock('../api/holidays.js', async importOriginal => ({ ...await importOriginal(), fetchKoreanHolidays }));
vi.mock('../config.js', () => ({ WORKER_URL: 'https://fixture.invalid' }));
const KEY = 'tm:kr-holidays:v1:2026', DAY = 86_400_000;
const yearly = (year = 2026, overrides = {}) => ({ year,
  checkedAt: new Date().toISOString(), source: 'holidays-kr', stale: false, available: true, ...overrides,
  holidays: { [`${year}-01-01`]: '신정', [`${year}-12-25`]: '성탄절', ...overrides.holidays } });
let useKoreanHolidays;

beforeEach(async () => {
  cleanup(); vi.resetModules(); vi.clearAllMocks(); fetchKoreanHolidays.mockReset(); localStorage.clear();
  vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-11-29T03:00:00Z'));
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
  vi.stubGlobal('fetch', vi.fn(() => { throw new Error('실제 네트워크 금지'); }));
  ({ default: useKoreanHolidays } = await import('./useKoreanHolidays.js'));
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('계정과 분리된 공휴일 자동 동기화', () => {
  it('최근 KASI 캐시도 새 출처를 한 번 확인하고 새로운 정상 연도 전체본으로 교체한다', async () => {
    localStorage.setItem(KEY, JSON.stringify({ year: 2026, nextCheckAt: Date.now() + DAY,
      lastSuccess: yearly(2026, { source: 'kasi', holidays: { '2026-12-24': '이전 임시공휴일' } }) }));
    let resolve;
    fetchKoreanHolidays.mockImplementationOnce(() => new Promise(done => { resolve = done; }));
    const { result } = renderHook(() => useKoreanHolidays(2026));
    expect(fetchKoreanHolidays).toHaveBeenCalledExactlyOnceWith('2026');
    expect(result.current.source).toBe('kasi');
    expect(result.current.getHoliday('2026-12-24')).toBe('이전 임시공휴일');
    expect(result.current.stale).toBe(true);
    await act(async () => resolve(yearly(2026, { checkedAt: new Date(Date.now() - 1000).toISOString() })));
    expect(result.current.source).toBe('holidays-kr');
    expect(result.current.getHoliday('2026-12-24')).toBe('');
    expect(result.current.stale).toBe(false);
    expect(JSON.parse(localStorage.getItem(KEY)).lastSuccess.source).toBe('holidays-kr');
  });

  it('새 출처 조회 실패 시 기존 KASI 정상본을 보존하고 재마운트에도 실패 backoff를 유지한다', async () => {
    const legacy = yearly(2026, { source: 'kasi', holidays: { '2026-12-24': '이전 임시공휴일' } });
    localStorage.setItem(KEY, JSON.stringify({ year: 2026, nextCheckAt: Date.now() + DAY, lastSuccess: legacy }));
    fetchKoreanHolidays.mockRejectedValue(new Error('공개 자료를 불러오지 못함'));
    const first = renderHook(() => useKoreanHolidays(2026));
    await waitFor(() => expect(first.result.current.loading).toBe(false));
    expect(first.result.current.source).toBe('kasi');
    expect(first.result.current.getHoliday('2026-12-24')).toBe('이전 임시공휴일');
    const stored = JSON.parse(localStorage.getItem(KEY));
    expect(stored.lastSuccess).toEqual(legacy);
    expect(stored.provider).toBe('holidays-kr');
    expect(stored.nextCheckAt).toBe(Date.now() + 300_000);
    first.unmount(); vi.resetModules(); ({ default: useKoreanHolidays } = await import('./useKoreanHolidays.js'));
    const next = renderHook(() => useKoreanHolidays(2026));
    expect(next.result.current.getHoliday('2026-12-24')).toBe('이전 임시공휴일');
    expect(fetchKoreanHolidays).toHaveBeenCalledTimes(1);
  });

  it('브라우저 정상본이 없어도 서버가 보존한 KASI 마지막 정상본을 스냅샷보다 우선한다', async () => {
    fetchKoreanHolidays.mockResolvedValue(yearly(2026, { source: 'kasi', stale: true, holidays: { '2026-12-24': '서버 보존 임시공휴일' } }));
    const { result } = renderHook(() => useKoreanHolidays(2026));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.source).toBe('kasi');
    expect(result.current.getHoliday('2026-12-24')).toBe('서버 보존 임시공휴일');
    expect(result.current.getHoliday('2026-05-05')).toBe('');
    expect(result.current.stale).toBe(true);
    expect(JSON.parse(localStorage.getItem(KEY)).nextCheckAt).toBe(Date.now() + 300_000);
  });

  it('깨진 저장 자료와 없는 미래 연도는 정상 빈 달력으로 표시하지 않는다', () => {
    localStorage.setItem(KEY, JSON.stringify({ year: 2026, provider: 'holidays-kr', nextCheckAt: Date.now() + DAY,
      lastSuccess: yearly(2026, { holidays: { '2026-02-30': '잘못된 날짜' } }) }));
    const current = renderHook(() => useKoreanHolidays(2026, { enabled: false }));
    expect(current.result.current.source).toBe('snapshot');
    expect(current.result.current.getHoliday('2026-12-25')).toBe('성탄절');
    const future = renderHook(() => useKoreanHolidays(2029));
    expect(future.result.current.available).toBe(false);
    expect(fetchKoreanHolidays).not.toHaveBeenCalled();
  });

  it('닫힌 날짜 필드는 조회하지 않고 검증된 공식 스냅샷을 즉시 사용한다', () => {
    const { result } = renderHook(() => useKoreanHolidays(2026, { enabled: false }));
    expect(fetchKoreanHolidays).not.toHaveBeenCalled();
    expect(result.current.getHoliday('2026-12-25')).toBe('성탄절');
    expect(result.current.available).toBe(true);
    expect(result.current.stale).toBe(true);
    expect(result.current.checkedDate).toBe('2026.11.29');
    expect(result.current.getCalendarDay('2026-12-05').isSaturday).toBe(true);
  });

  it('두 앱의 동시 연도 조회는 한 요청을 공유하고 새 정상 전체본은 스냅샷과 병합하지 않는다', async () => {
    let resolve;
    fetchKoreanHolidays.mockImplementationOnce(() => new Promise(done => { resolve = done; }));
    const first = renderHook(() => useKoreanHolidays(2026));
    const second = renderHook(() => useKoreanHolidays(2026));
    expect(fetchKoreanHolidays).toHaveBeenCalledExactlyOnceWith('2026');
    expect(first.result.current.getHoliday('2026-05-05')).toBe('어린이날');
    await act(async () => resolve(yearly()));
    expect(first.result.current.holidays).toEqual({ '2026-01-01': '신정', '2026-12-25': '성탄절' });
    expect(second.result.current.getHoliday('2026-05-05')).toBe('');
    expect(second.result.current.getCalendarDay('2026-05-05').holidayName).toBe('');
    expect(second.result.current.available).toBe(true);
    expect(second.result.current.stale).toBe(false);
  });

  it('1일 이내 정상 캐시는 재마운트와 포커스 이벤트에 추가 요청하지 않는다', async () => {
    fetchKoreanHolidays.mockResolvedValue(yearly());
    const first = renderHook(() => useKoreanHolidays(2026));
    await waitFor(() => expect(first.result.current.source).toBe('holidays-kr'));
    first.unmount();
    vi.setSystemTime(new Date(Date.now() + DAY - 1));
    const next = renderHook(() => useKoreanHolidays(2026));
    fireEvent.focus(window); fireEvent.focus(window);
    expect(next.result.current.getHoliday('2026-12-25')).toBe('성탄절');
    expect(fetchKoreanHolidays).toHaveBeenCalledTimes(1);
  });

  it('만료 후 자동 조회가 실패하면 마지막 정상본을 유지하고 짧은 재진입 폭주를 억제한다', async () => {
    fetchKoreanHolidays.mockResolvedValueOnce(yearly(2026, { holidays: { '2026-12-24': '새 임시공휴일' } }));
    const first = renderHook(() => useKoreanHolidays(2026));
    await waitFor(() => expect(first.result.current.source).toBe('holidays-kr'));
    first.unmount();
    vi.setSystemTime(new Date(Date.now() + DAY + 1));
    fetchKoreanHolidays.mockRejectedValue(new Error('서비스 일시 중단'));
    const stale = renderHook(() => useKoreanHolidays(2026));
    await waitFor(() => expect(stale.result.current.loading).toBe(false));
    expect(stale.result.current.getHoliday('2026-12-24')).toBe('새 임시공휴일');
    expect(stale.result.current.getHoliday('2026-05-05')).toBe('');
    expect(stale.result.current.stale).toBe(true);
    fireEvent.focus(window); fireEvent.focus(window);
    expect(fetchKoreanHolidays).toHaveBeenCalledTimes(2);
    expect(JSON.parse(localStorage.getItem(KEY)).lastSuccess.holidays).toEqual({ '2026-01-01': '신정', '2026-12-25': '성탄절', '2026-12-24': '새 임시공휴일' });
  });

  it('브라우저를 다시 열어도 공개 로컬 캐시를 복원하고 로그인 정보는 보관하지 않는다', async () => {
    fetchKoreanHolidays.mockResolvedValue(yearly());
    const first = renderHook(() => useKoreanHolidays(2026));
    await waitFor(() => expect(first.result.current.source).toBe('holidays-kr'));
    first.unmount();
    vi.resetModules(); ({ default: useKoreanHolidays } = await import('./useKoreanHolidays.js'));
    const next = renderHook(() => useKoreanHolidays(2026));
    expect(next.result.current.getHoliday('2026-12-25')).toBe('성탄절');
    expect(fetchKoreanHolidays).toHaveBeenCalledTimes(1);
    const stored = JSON.parse(localStorage.getItem(KEY));
    expect(stored.lastSuccess.source).toBe('holidays-kr');
    expect(stored.provider).toBe('holidays-kr');
    expect(Object.keys(stored).sort()).toEqual(['failed', 'lastSuccess', 'nextCheckAt', 'provider', 'year']);
  });

  it('지원하지 않는 미래 연도도 API의 정상 전체본이 있으면 공휴일을 표시한다', async () => {
    fetchKoreanHolidays.mockResolvedValue(yearly(2028, { holidays: { '2028-05-04': '임시공휴일' } }));
    const { result } = renderHook(() => useKoreanHolidays(2028));
    expect(result.current.available).toBe(false);
    await waitFor(() => expect(result.current.available).toBe(true));
    expect(result.current.getHoliday('2028-05-04')).toBe('임시공휴일');
    expect(result.current.getCalendarDay('2028-05-04').holidayDataAvailable).toBe(true);
  });

  it('최초 실패는 스냅샷으로 돌아가며 서버 허용 범위 밖에는 요청하지 않는다', async () => {
    fetchKoreanHolidays.mockRejectedValue(new Error('not configured'));
    const current = renderHook(() => useKoreanHolidays(2026));
    await waitFor(() => expect(current.result.current.loading).toBe(false));
    expect(current.result.current.source).toBe('snapshot');
    expect(current.result.current.getHoliday('2026-12-25')).toBe('성탄절');
    const future = renderHook(() => useKoreanHolidays(2029));
    expect(future.result.current.available).toBe(false);
    expect(fetchKoreanHolidays).toHaveBeenCalledTimes(1);
  });

  it('서버가 오래된 정상 캐시를 반환해도 더 최신인 브라우저 전체본을 덮어쓰지 않는다', async () => {
    localStorage.setItem(KEY, JSON.stringify({ year: 2026, nextCheckAt: 0,
      lastSuccess: yearly(2026, { holidays: { '2026-12-24': '최신 임시공휴일' } }) }));
    fetchKoreanHolidays.mockResolvedValue(yearly(2026, { checkedAt: '2026-11-20T00:00:00Z', stale: true }));
    const { result } = renderHook(() => useKoreanHolidays(2026));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.getHoliday('2026-12-24')).toBe('최신 임시공휴일');
    expect(result.current.getHoliday('2026-05-05')).toBe('');
  });

  it('로컬 저장소가 차단돼도 정상 데이터를 메모리에서 공유한다', async () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('차단됨'); });
    fetchKoreanHolidays.mockResolvedValue(yearly());
    const first = renderHook(() => useKoreanHolidays(2026));
    await waitFor(() => expect(first.result.current.source).toBe('holidays-kr'));
    const second = renderHook(() => useKoreanHolidays(2026));
    expect(second.result.current.getHoliday('2026-12-25')).toBe('성탄절');
    expect(fetchKoreanHolidays).toHaveBeenCalledTimes(1);
  });

  it('다른 탭에서 받은 공개 연도 캐시를 화면에 반영한다', async () => {
    fetchKoreanHolidays.mockResolvedValue(yearly());
    const { result } = renderHook(() => useKoreanHolidays(2026));
    await waitFor(() => expect(result.current.source).toBe('holidays-kr'));
    localStorage.setItem(KEY, JSON.stringify({ year: 2026, nextCheckAt: Date.now() + DAY,
      lastSuccess: yearly(2026, { holidays: { '2026-12-24': '다른 탭 최신자료' } }) }));
    fireEvent(window, new StorageEvent('storage', { key: KEY }));
    expect(result.current.getHoliday('2026-12-24')).toBe('다른 탭 최신자료');
    expect(result.current.getHoliday('2026-05-05')).toBe('');
    expect(fetchKoreanHolidays).toHaveBeenCalledTimes(1);
  });

  it('이전 앱 탭의 KASI 캐시가 새 출처 정상본과 24시간 재조회 간격을 덮어쓰지 못한다', async () => {
    fetchKoreanHolidays.mockResolvedValue(yearly(2026, { holidays: { '2026-12-24': '새 공개자료' } }));
    const { result } = renderHook(() => useKoreanHolidays(2026));
    await waitFor(() => expect(result.current.source).toBe('holidays-kr'));
    localStorage.setItem(KEY, JSON.stringify({ year: 2026, nextCheckAt: 0,
      lastSuccess: yearly(2026, { source: 'kasi', checkedAt: new Date(Date.now() + 1000).toISOString() }) }));
    fireEvent(window, new StorageEvent('storage', { key: KEY }));
    fireEvent.focus(window);
    expect(result.current.source).toBe('holidays-kr');
    expect(result.current.getHoliday('2026-12-24')).toBe('새 공개자료');
    expect(JSON.parse(localStorage.getItem(KEY)).lastSuccess.source).toBe('holidays-kr');
    expect(fetchKoreanHolidays).toHaveBeenCalledTimes(1);
  });
});
