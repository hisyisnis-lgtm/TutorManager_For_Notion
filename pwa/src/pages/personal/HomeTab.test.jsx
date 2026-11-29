import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import HomeTab from './HomeTab.jsx';
import { fetchMyClassesRange } from '../../api/bookingApi.js';
import { normalizeStudentAppContext, setStudentAppContext } from '../../api/studentAppState.js';
import { clearStudentAppMemory } from '../../api/studentAppMemory.js';
import { peekCache, writeCacheValue } from '../../hooks/useCachedResource.js';
import { captureAuthScope, notifyAuthChange } from '../../api/authState.js';

vi.mock('../../api/bookingApi.js', () => ({ fetchMyClassesRange: vi.fn(async () => []) }));
vi.mock('./ClassCard.jsx', () => ({ default: () => null, LOCATION_LABEL: {} }));
vi.mock('@phosphor-icons/react', () => ({
  CalendarBlankIcon: () => null, CircleNotchIcon: () => null, ChatTeardropTextIcon: () => null, CaretRightIcon: () => null, MusicNotesIcon: () => null,
}));
const studentContext = normalizeStudentAppContext({ allowed: true, memberId: 'qa-member', studentId: 'qa-student', revision: 1, studentScope: 'qa-scope' });
const token = studentContext.scope;
const view = (props = {}) => render(<MemoryRouter><HomeTab studentToken={token} studentLoaded {...props} /></MemoryRouter>);
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-11-03T08:00:00Z'));
  localStorage.clear(); sessionStorage.clear(); notifyAuthChange();
  clearStudentAppMemory(); setStudentAppContext(studentContext); notifyAuthChange();
  fetchMyClassesRange.mockReset().mockResolvedValue([]);
});
afterEach(() => { cleanup(); localStorage.clear(); sessionStorage.clear(); clearStudentAppMemory(); setStudentAppContext(null); notifyAuthChange(); vi.useRealTimers(); });

describe('학생 홈 조회 상태', () => {
  it('3개월을 한 번 조회하고 완료한 범위에서 가장 가까운 수업과 월별 캐시를 확정한다', async () => {
    let finish;
    const loaded = vi.fn();
    fetchMyClassesRange.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
    view({ onUpcomingLoaded: loaded });
    expect(fetchMyClassesRange).toHaveBeenCalledExactlyOnceWith(token, '2026-11', '2027-01');
    expect(screen.getByText('수업을 불러오는 중이에요…')).toBeTruthy();
    expect(loaded).not.toHaveBeenCalled();
    const current = { id: 'current', date: '2026-11-04', startTime: '13:00', durationMin: 60, location: '먼저 확인한 장소' };
    const next = { ...current, id: 'next', date: '2026-12-04', location: '다음 달 장소' };
    await act(async () => finish([next, current]));
    expect(screen.getByText(/먼저 확인한 장소/)).toBeTruthy();
    expect(loaded).toHaveBeenCalledExactlyOnceWith([current, next]);
    expect(peekCache(`student:upcoming:${token}`)).toEqual([current, next]);
    expect(peekCache(`student:classes:${token}:2026-11`)).toEqual([current]);
    expect(peekCache(`student:classes:${token}:2026-12`)).toEqual([next]);
    expect(peekCache(`student:classes:${token}:2027-01`)).toEqual([]);
  });

  it('연도를 넘기는 범위도 전체 응답을 받기 전에는 먼 달 수업을 확정하지 않는다', async () => {
    vi.setSystemTime(new Date('2026-12-03T08:00:00Z'));
    let finish;
    fetchMyClassesRange.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
    view();
    expect(fetchMyClassesRange).toHaveBeenCalledExactlyOnceWith(token, '2026-12', '2027-02');
    expect(screen.getByText('수업을 불러오는 중이에요…')).toBeTruthy();
    expect(screen.queryByText('아직 예약된 수업이 없어요')).toBeNull();
    const last = { id: 'last', date: '2027-02-04', startTime: '13:00', durationMin: 60, location: '마지막 달 장소' };
    await act(async () => finish([last]));
    expect(screen.getByText(/마지막 달 장소/)).toBeTruthy();
    expect(peekCache(`student:classes:${token}:2026-12`)).toEqual([]);
    expect(peekCache(`student:classes:${token}:2027-01`)).toEqual([]);
    expect(peekCache(`student:classes:${token}:2027-02`)).toEqual([last]);
  });

  it('범위 조회가 실패하면 확인된 가까운 월 캐시를 유지하고 다른 월을 빈 값으로 덮지 않는다', async () => {
    const loaded = vi.fn();
    const current = { id: 'current', date: '2026-11-04', startTime: '13:00', durationMin: 60, location: '확인된 수업 장소' };
    const oldJanuary = [{ ...current, id: 'jan', date: '2027-01-04' }];
    const auth = captureAuthScope(`student:${token}`);
    writeCacheValue(`student:classes:${token}:2026-11`, [current], auth);
    writeCacheValue(`student:classes:${token}:2027-01`, oldJanuary, auth);
    fetchMyClassesRange.mockRejectedValue(new Error('일시적 실패'));
    view({ onUpcomingLoaded: loaded });
    expect(await screen.findByText('수업 정보를 불러오지 못했어요')).toBeTruthy();
    expect(screen.getByText(/확인된 수업 장소/)).toBeTruthy();
    expect(loaded).not.toHaveBeenCalled();
    expect(peekCache(`student:upcoming:${token}`)).toBeUndefined();
    expect(peekCache(`student:classes:${token}:2026-11`)).toEqual([current]);
    expect(peekCache(`student:classes:${token}:2026-12`)).toBeUndefined();
    expect(peekCache(`student:classes:${token}:2027-01`)).toEqual(oldJanuary);
    expect(fetchMyClassesRange).toHaveBeenCalledOnce();
  });

  it('앞선 달 캐시가 없으면 나중 달 캐시를 다음 수업이나 수업 없음으로 확정하지 않는다', async () => {
    writeCacheValue(`student:classes:${token}:2026-12`, [{ id: 'late', date: '2026-12-04', startTime: '13:00', durationMin: 60,
      location: '확정할 수 없는 다음 달' }], captureAuthScope(`student:${token}`));
    fetchMyClassesRange.mockRejectedValue(new Error('일시적 실패'));
    view();
    expect(await screen.findByText('수업 정보를 불러오지 못했어요')).toBeTruthy();
    expect(screen.queryByText(/확정할 수 없는 다음 달/)).toBeNull();
    expect(screen.queryByText('아직 예약된 수업이 없어요')).toBeNull();
  });

  it('전체 범위가 오기 전에는 수업이 없다고 표시하지 않는다', async () => {
    let finish;
    fetchMyClassesRange.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
    view();
    expect(screen.getByText('수업을 불러오는 중이에요…')).toBeTruthy();
    expect(screen.queryByText('아직 예약된 수업이 없어요')).toBeNull();
    await act(async () => finish([]));
    expect(screen.getByText('아직 예약된 수업이 없어요')).toBeTruthy();
  });

  it('로그아웃 후 도착한 범위 응답은 화면과 캐시에 반영하지 않는다', async () => {
    let finish;
    const loaded = vi.fn();
    fetchMyClassesRange.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
    const page = view({ onUpcomingLoaded: loaded });
    page.unmount();
    clearStudentAppMemory(); setStudentAppContext(null); notifyAuthChange();
    await act(async () => finish([{ id: 'late', date: '2026-11-04', startTime: '13:00', durationMin: 60 }]));
    expect(loaded).not.toHaveBeenCalled();
    expect(peekCache(`student:upcoming:${token}`)).toBeUndefined();
    expect(peekCache(`student:classes:${token}:2026-11`)).toBeUndefined();
  });

  it('학생 범위가 바뀐 뒤 도착한 이전 응답을 무시하고 새 학생 범위만 저장한다', async () => {
    const finish = [];
    fetchMyClassesRange.mockImplementation(() => new Promise(resolve => finish.push(resolve)));
    const page = view();
    const nextContext = normalizeStudentAppContext({ allowed: true, memberId: 'new-member', studentId: 'new-student', revision: 1, studentScope: 'new-scope' });
    clearStudentAppMemory(); setStudentAppContext(nextContext); notifyAuthChange();
    page.rerender(<MemoryRouter><HomeTab studentToken={nextContext.scope} studentLoaded /></MemoryRouter>);
    await act(async () => finish[0]([{ id: 'old', date: '2026-11-04', startTime: '13:00', durationMin: 60, location: '이전 학생 장소' }]));
    expect(screen.queryByText(/이전 학생 장소/)).toBeNull();
    expect(screen.getByText('수업을 불러오는 중이에요…')).toBeTruthy();
    await act(async () => finish[1]([]));
    expect(screen.getByText('아직 예약된 수업이 없어요')).toBeTruthy();
    expect(peekCache(`student:upcoming:${token}`)).toBeUndefined();
    expect(peekCache(`student:classes:${token}:2026-11`)).toBeUndefined();
    expect(peekCache(`student:classes:${nextContext.scope}:2026-11`)).toEqual([]);
  });

  it('이전 달 범위가 새로 요청한 달 범위보다 늦어도 현재 범위 캐시를 덮지 않는다', async () => {
    const finish = [];
    fetchMyClassesRange.mockImplementation(() => new Promise(resolve => finish.push(resolve)));
    const page = view();
    vi.setSystemTime(new Date('2026-12-03T08:00:00Z'));
    page.rerender(<MemoryRouter><HomeTab key="december" studentToken={token} studentLoaded /></MemoryRouter>);
    expect(fetchMyClassesRange.mock.calls.map(args => args.slice(1))).toEqual([['2026-11', '2027-01'], ['2026-12', '2027-02']]);
    const fresh = { id: 'fresh', date: '2026-12-04', startTime: '13:00', durationMin: 60, location: '새 범위 장소' };
    await act(async () => finish[1]([fresh]));
    await act(async () => finish[0]([{ ...fresh, id: 'stale', location: '늦은 이전 장소' }]));
    expect(screen.getByText(/새 범위 장소/)).toBeTruthy();
    expect(screen.queryByText(/늦은 이전 장소/)).toBeNull();
    expect(peekCache(`student:classes:${token}:2026-12`)).toEqual([fresh]);
    expect(peekCache(`student:classes:${token}:2026-11`)).toBeUndefined();
  });

  it('숙제 로딩·실패·정상 빈 결과를 서로 다른 안내로 표시한다', async () => {
    const retry = vi.fn();
    const props = { studentToken: token, studentLoaded: true, hwAlerts: { pending: [], submitted: [], feedback: [] } };
    const { rerender } = view({ ...props, hwLoading: true });
    expect(screen.getByText('숙제를 불러오는 중이에요…')).toBeTruthy();
    expect(screen.queryByText('아직 받은 숙제가 없어요')).toBeNull();
    rerender(<MemoryRouter><HomeTab {...props} hwError="숙제를 불러오지 못했어요" onRetryHomework={retry} /></MemoryRouter>);
    expect(screen.getByText('숙제를 불러오지 못했어요')).toBeTruthy();
    expect(screen.queryByText('아직 받은 숙제가 없어요')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '숙제 다시 시도' }));
    expect(retry).toHaveBeenCalledOnce();
    rerender(<MemoryRouter><HomeTab {...props} /></MemoryRouter>);
    expect(await screen.findByText('수업 전, 가볍게 둘러봐요')).toBeTruthy();
    expect(screen.queryByText('아직 받은 숙제가 없어요')).toBeNull();
    await waitFor(() => expect(fetchMyClassesRange).toHaveBeenCalledTimes(1));
  });

  it('숙제 캐시가 있으면 실패 안내와 이전 숙제 카드를 함께 유지한다', async () => {
    view({ hwError: '숙제를 불러오지 못했어요', hwLastSuccessAt: Date.now() - 60000,
      hwAlerts: { pending: [{ id: 'hw', title: '이전 숙제', status: '미제출' }] } });
    expect(screen.getByText('이전 숙제')).toBeTruthy();
    expect(screen.getByText('숙제를 불러오지 못했어요')).toBeTruthy();
    expect(screen.getByText(/마지막 확인/)).toBeTruthy();
    await waitFor(() => expect(fetchMyClassesRange).toHaveBeenCalledTimes(1));
  });

  it('수업 캐시가 있는 조회 실패는 이전 일정을 유지하고 재시도를 제공한다', async () => {
    writeCacheValue(`student:upcoming:${token}`, [{
      id: 'class', date: '2099-01-01', startTime: '13:00', durationMin: 60, location: '이전 장소',
    }], captureAuthScope(`student:${token}`));
    fetchMyClassesRange.mockRejectedValue(new Error('일시적 실패'));
    view();
    expect(await screen.findByText('수업 정보를 불러오지 못했어요')).toBeTruthy();
    expect(screen.getByText(/이전 장소/)).toBeTruthy();
    fetchMyClassesRange.mockResolvedValue([]);
    fireEvent.click(screen.getByRole('button', { name: '수업 다시 시도' }));
    expect(await screen.findByText('아직 예약된 수업이 없어요')).toBeTruthy();
    expect(screen.queryByText('수업 정보를 불러오지 못했어요')).toBeNull();
  });
});
