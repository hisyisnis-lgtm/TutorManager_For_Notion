import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import useClassMonthSchedule from './useClassMonthSchedule.js';
import { fetchClassesForMonths } from '../api/classes.js';
import { invalidateCache, peekCache, peekCacheSavedAt, writeCacheValue } from './useCachedResource.js';
import { setAuth, clearAuth } from '../api/authUtils.js';
import { fixtureSession } from '../api/authFixtures.js';
import { captureAuthScope, SENSITIVE_CACHE_TTL } from '../api/authState.js';

vi.mock('../api/classes.js', async importOriginal => ({ ...await importOriginal(), fetchClassesForMonths: vi.fn() }));

const page = (id, datetime = '2026-12-12T10:30:00+09:00') => ({ id, properties: {
  '수업 일시': { date: { start: datetime } },
  '수업 시간(분)': { select: { name: '60' } },
} });
const quarterKeys = ['2026-10', '2026-11', '2026-12'];
beforeEach(() => {
  sessionStorage.clear(); localStorage.clear(); setAuth(fixtureSession()); vi.resetAllMocks();
  fetchClassesForMonths.mockResolvedValue([]);
});
afterEach(() => { cleanup(); clearAuth(); sessionStorage.clear(); localStorage.clear(); vi.restoreAllMocks(); });

describe('3개월씩 미리 받는 수업 일정', () => {
  it('닫힌 필드는 조회하지 않고 열면 분기 전체를 받아 각 월에 parsed 수업을 빠짐없이 저장한다', async () => {
    const many = Array.from({ length: 105 }, (_, index) => page(`dec-${index}`));
    fetchClassesForMonths.mockResolvedValue([page('oct', '2026-10-01T10:00:00+09:00'),
      page('nov-kst', '2026-10-31T15:30:00Z'), ...many]);
    const { result, rerender } = renderHook(({ enabled }) => useClassMonthSchedule('2026-12', enabled), { initialProps: { enabled: false } });
    expect(fetchClassesForMonths).not.toHaveBeenCalled();
    rerender({ enabled: true });
    await waitFor(() => expect(result.current.data).toHaveLength(105));
    expect(fetchClassesForMonths).toHaveBeenCalledExactlyOnceWith(2026, 10, 3);
    expect(peekCache('classes:cal:2026-10').map(cls => cls.id)).toEqual(['oct']);
    expect(peekCache('classes:cal:2026-11').map(cls => cls.id)).toEqual(['nov-kst']);
    expect(peekCache('classes:cal:2026-12')).toEqual(result.current.data);
    expect(result.current.data[0].properties).toBeUndefined();
  });
  it('받은 3개월 안에서는 월 이동·재오픈에 추가 요청이 없고 빈 달도 성공한 캐시로 재사용한다', async () => {
    fetchClassesForMonths.mockResolvedValue([page('dec')]);
    const { result, rerender } = renderHook(({ month, enabled }) => useClassMonthSchedule(month, enabled),
      { initialProps: { month: '2026-12', enabled: true } });
    await waitFor(() => expect(result.current.data?.[0]?.id).toBe('dec'));
    const savedAt = peekCacheSavedAt('classes:cal:2026-12');
    const firstSavedAt = Math.min(...quarterKeys.map(key => peekCacheSavedAt(`classes:cal:${key}`)));
    vi.spyOn(Date, 'now').mockReturnValue(firstSavedAt + SENSITIVE_CACHE_TTL - 1);
    rerender({ month: '2026-12', enabled: false });
    rerender({ month: '2026-12', enabled: true });
    expect(result.current.data[0].id).toBe('dec');
    rerender({ month: '2026-11', enabled: true });
    expect(result.current.data).toEqual([]);
    rerender({ month: '2026-10', enabled: true });
    expect(result.current.data).toEqual([]);
    rerender({ month: '2026-12', enabled: true });
    expect(result.current.data[0].id).toBe('dec');
    expect(fetchClassesForMonths).toHaveBeenCalledTimes(1);
    expect(peekCacheSavedAt('classes:cal:2026-12')).toBe(savedAt);
  });
  it('이전 분기로 넘기면 앞선 3개월을 받아 9월·8월·7월 이동과 10월 복귀에 재조회하지 않는다', async () => {
    fetchClassesForMonths.mockResolvedValueOnce([page('oct', '2026-10-12T10:00:00+09:00')]).mockResolvedValueOnce([
      page('jul', '2026-07-12T10:00:00+09:00'), page('aug', '2026-08-12T10:00:00+09:00'), page('sep', '2026-09-12T10:00:00+09:00'),
    ]);
    const { result, rerender } = renderHook(({ month }) => useClassMonthSchedule(month, true), { initialProps: { month: '2026-10' } });
    await waitFor(() => expect(result.current.data?.[0]?.id).toBe('oct'));
    rerender({ month: '2026-09' });
    await waitFor(() => expect(result.current.data?.[0]?.id).toBe('sep'));
    rerender({ month: '2026-08' });
    expect(result.current.data[0].id).toBe('aug');
    rerender({ month: '2026-07' });
    expect(result.current.data[0].id).toBe('jul');
    rerender({ month: '2026-10' });
    expect(result.current.data[0].id).toBe('oct');
    expect(fetchClassesForMonths.mock.calls).toEqual([[2026, 10, 3], [2026, 7, 3]]);
  });
  it('분기·연도 경계를 넘을 때 다음 3개월을 한 번 조회하고 돌아오면 기존 범위를 재사용한다', async () => {
    fetchClassesForMonths.mockResolvedValueOnce([page('dec')]).mockResolvedValueOnce([page('jan', '2027-01-12T10:00:00+09:00')]);
    const { result, rerender } = renderHook(({ month }) => useClassMonthSchedule(month, true), { initialProps: { month: '2026-12' } });
    await waitFor(() => expect(result.current.data?.[0]?.id).toBe('dec'));
    rerender({ month: '2027-01' });
    await waitFor(() => expect(result.current.data?.[0]?.id).toBe('jan'));
    expect(fetchClassesForMonths.mock.calls).toEqual([[2026, 10, 3], [2027, 1, 3]]);
    expect(peekCache('classes:cal:2027-02')).toEqual([]);
    expect(peekCache('classes:cal:2027-03')).toEqual([]);
    rerender({ month: '2026-12' });
    expect(result.current.data[0].id).toBe('dec');
    expect(fetchClassesForMonths).toHaveBeenCalledTimes(2);
  });
  it('같은 분기를 기다리는 여러 날짜 필드는 진행 중인 한 요청을 공유한다', async () => {
    let finish;
    fetchClassesForMonths.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    const first = renderHook(() => useClassMonthSchedule('2026-11', true));
    const second = renderHook(() => useClassMonthSchedule('2026-12', true));
    expect(fetchClassesForMonths).toHaveBeenCalledTimes(1);
    await act(async () => finish([page('dec')]));
    expect(first.result.current.data).toEqual([]);
    expect(second.result.current.data[0].id).toBe('dec');
  });
  it('전체 조회 실패 때 어느 달도 빈 성공값으로 저장하지 않으며 재시도 후에만 3개 월을 공개한다', async () => {
    fetchClassesForMonths.mockRejectedValueOnce(new Error('다음 페이지 조회 제한')).mockResolvedValueOnce([page('recovered')]);
    const { result } = renderHook(() => useClassMonthSchedule('2026-12', true));
    await waitFor(() => expect(result.current.error).toBe('다음 페이지 조회 제한'));
    expect(result.current.data).toBeUndefined();
    for (const key of quarterKeys) expect(peekCache(`classes:cal:${key}`)).toBeUndefined();
    await act(async () => result.current.refresh());
    expect(result.current.data[0].id).toBe('recovered');
    expect(result.current.refreshError).toBeNull();
    expect(peekCache('classes:cal:2026-10')).toEqual([]);
  });
  it('캐시가 있어도 수동 갱신 실패를 refreshError로 전달하고 이전 데이터를 보존한다', async () => {
    const cached = [{ id: 'cached', datetime: '2026-12-12T10:30:00+09:00' }];
    writeCacheValue('classes:cal:2026-12', cached, captureAuthScope());
    fetchClassesForMonths.mockRejectedValueOnce(new Error('최신 조회 실패'));
    const { result } = renderHook(() => useClassMonthSchedule('2026-12', true));
    expect(fetchClassesForMonths).not.toHaveBeenCalled();
    await act(async () => result.current.refresh());
    expect(result.current.refreshError).toBe('최신 조회 실패');
    expect(result.current.data).toEqual(cached);
    expect(result.current.error).toBeNull();
  });
  it('15분 경계에서는 다시 받고 수동 새로고침은 새 캐시도 즉시 다시 조회한다', async () => {
    fetchClassesForMonths.mockResolvedValueOnce([page('initial')]).mockResolvedValueOnce([page('manual')]).mockResolvedValueOnce([page('boundary')]);
    const { result, rerender } = renderHook(({ enabled }) => useClassMonthSchedule('2026-12', enabled), { initialProps: { enabled: true } });
    await waitFor(() => expect(result.current.data?.[0]?.id).toBe('initial'));
    await act(async () => result.current.refresh());
    expect(result.current.data[0].id).toBe('manual');
    expect(fetchClassesForMonths).toHaveBeenCalledTimes(2);
    const savedAt = peekCacheSavedAt('classes:cal:2026-12');
    vi.spyOn(Date, 'now').mockReturnValue(savedAt + SENSITIVE_CACHE_TTL);
    rerender({ enabled: false });
    rerender({ enabled: true });
    await waitFor(() => expect(result.current.data?.[0]?.id).toBe('boundary'));
    expect(fetchClassesForMonths).toHaveBeenCalledTimes(3);
  });
  it('수업 변경으로 3개월 캐시를 무효화하면 15분 안에도 다시 조회한다', async () => {
    fetchClassesForMonths.mockResolvedValueOnce([page('before-write')]).mockResolvedValueOnce([page('after-write')]);
    const { result, rerender } = renderHook(({ enabled }) => useClassMonthSchedule('2026-12', enabled), { initialProps: { enabled: true } });
    await waitFor(() => expect(result.current.data?.[0]?.id).toBe('before-write'));
    rerender({ enabled: false });
    invalidateCache('class');
    for (const key of quarterKeys) expect(peekCache(`classes:cal:${key}`)).toBeUndefined();
    rerender({ enabled: true });
    await waitFor(() => expect(result.current.data?.[0]?.id).toBe('after-write'));
    expect(fetchClassesForMonths).toHaveBeenCalledTimes(2);
  });
  it('다른 분기로 이동한 뒤 이전 응답이 완료되어도 현재 달을 덮지 않는다', async () => {
    let finishPrevious;
    fetchClassesForMonths.mockImplementationOnce(() => new Promise(resolve => { finishPrevious = resolve; }))
      .mockResolvedValueOnce([page('jan', '2027-01-12T10:00:00+09:00')]);
    const { result, rerender } = renderHook(({ month }) => useClassMonthSchedule(month, true), { initialProps: { month: '2026-11' } });
    rerender({ month: '2027-01' });
    await waitFor(() => expect(result.current.data?.[0]?.id).toBe('jan'));
    await act(async () => finishPrevious([page('old-quarter', '2026-11-01T10:00:00+09:00')]));
    expect(result.current.data[0].id).toBe('jan');
  });
  it('계정이 바뀌면 이전 3개월 응답의 화면 적용·캐시 저장을 모두 차단한다', async () => {
    let finish;
    fetchClassesForMonths.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; })).mockResolvedValueOnce([]);
    const { result } = renderHook(() => useClassMonthSchedule('2026-12', true));
    act(() => { clearAuth(); setAuth(fixtureSession()); });
    await waitFor(() => expect(result.current.data).toEqual([]));
    await act(async () => finish([page('old-account')]));
    expect(result.current.data).toEqual([]);
    for (const key of quarterKeys) expect(peekCache(`classes:cal:${key}`)).toEqual([]);
    expect(fetchClassesForMonths).toHaveBeenCalledTimes(2);
  });
});
