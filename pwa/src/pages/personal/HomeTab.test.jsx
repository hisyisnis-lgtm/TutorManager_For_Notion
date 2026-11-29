import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import HomeTab from './HomeTab.jsx';
import { fetchMyClasses } from '../../api/bookingApi.js';
import { normalizeStudentAppContext, setStudentAppContext } from '../../api/studentAppState.js';
import { clearStudentAppMemory } from '../../api/studentAppMemory.js';
import { peekCache, writeCacheValue } from '../../hooks/useCachedResource.js';
import { captureAuthScope, notifyAuthChange } from '../../api/authState.js';

vi.mock('../../api/bookingApi.js', () => ({ fetchMyClasses: vi.fn(async () => []) }));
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
  fetchMyClasses.mockReset().mockResolvedValue([]);
});
afterEach(() => { cleanup(); localStorage.clear(); sessionStorage.clear(); clearStudentAppMemory(); setStudentAppContext(null); notifyAuthChange(); vi.useRealTimers(); });

describe('학생 홈 조회 상태', () => {
  it('이번 달 다음 수업을 먼저 보여주고 먼 달이 완료될 때만 전체 목록을 확정한다', async () => {
    const finish = [];
    const loaded = vi.fn();
    fetchMyClasses.mockImplementation(() => new Promise(resolve => finish.push(resolve)));
    view({ onUpcomingLoaded: loaded });
    const current = { id: 'current', date: '2026-11-04', startTime: '13:00', durationMin: 60, location: '먼저 확인한 장소' };
    await act(async () => finish[0]([current]));
    expect(screen.getByText(/먼저 확인한 장소/)).toBeTruthy();
    expect(screen.queryByText('수업을 불러오는 중이에요…')).toBeNull();
    expect(loaded).not.toHaveBeenCalled();
    expect(peekCache(`student:upcoming:${token}`)).toBeUndefined();
    const next = { ...current, id: 'next', date: '2026-12-04' };
    await act(async () => { finish[1]([next]); finish[2]([]); });
    expect(loaded).toHaveBeenCalledExactlyOnceWith([current, next]);
    expect(peekCache(`student:upcoming:${token}`)).toEqual([current, next]);
  });

  it('나중 달이 먼저 와도 앞선 달이 확인될 때까지 다음 수업으로 표시하지 않는다', async () => {
    const finish = [];
    fetchMyClasses.mockImplementation(() => new Promise(resolve => finish.push(resolve)));
    view();
    const next = { id: 'next', date: '2026-12-04', startTime: '13:00', durationMin: 60, location: '다음 달 장소' };
    await act(async () => finish[1]([next]));
    expect(screen.queryByText(/다음 달 장소/)).toBeNull();
    expect(screen.getByText('수업을 불러오는 중이에요…')).toBeTruthy();
    await act(async () => finish[0]([]));
    expect(screen.getByText(/다음 달 장소/)).toBeTruthy();
    await act(async () => finish[2]([]));
  });

  it('먼 달 조회가 실패해도 먼저 확인한 수업을 유지하고 전체 완료로 처리하지 않는다', async () => {
    const finish = [], reject = [];
    const loaded = vi.fn();
    fetchMyClasses.mockImplementation(() => new Promise((resolve, fail) => { finish.push(resolve); reject.push(fail); }));
    view({ onUpcomingLoaded: loaded });
    const current = { id: 'current', date: '2026-11-04', startTime: '13:00', durationMin: 60, location: '확인된 수업 장소' };
    await act(async () => finish[0]([current]));
    await act(async () => { finish[1]([]); reject[2](new Error('일시적 실패')); });
    expect(screen.getByText(/확인된 수업 장소/)).toBeTruthy();
    expect(screen.getByText('수업 정보를 불러오지 못했어요')).toBeTruthy();
    expect(loaded).not.toHaveBeenCalled();
    expect(peekCache(`student:upcoming:${token}`)).toBeUndefined();
  });

  it('가까운 달이 실패하면 나중 달 수업이나 수업 없음으로 확정하지 않는다', async () => {
    fetchMyClasses.mockImplementation((_scope, month) => month === '2026-11'
      ? Promise.reject(new Error('일시적 실패'))
      : Promise.resolve([{ id: month, date: `${month}-04`, startTime: '13:00', durationMin: 60, location: '확정할 수 없는 다음 달' }]));
    view();
    expect(await screen.findByText('수업 정보를 불러오지 못했어요')).toBeTruthy();
    expect(screen.queryByText(/확정할 수 없는 다음 달/)).toBeNull();
    expect(screen.queryByText('아직 예약된 수업이 없어요')).toBeNull();
  });

  it('전체 달이 오기 전에는 수업이 없다고 표시하지 않는다', async () => {
    const finish = [];
    fetchMyClasses.mockImplementation(() => new Promise(resolve => finish.push(resolve)));
    view();
    await act(async () => { finish[0]([]); finish[1]([]); });
    expect(screen.getByText('수업을 불러오는 중이에요…')).toBeTruthy();
    expect(screen.queryByText('아직 예약된 수업이 없어요')).toBeNull();
    await act(async () => finish[2]([]));
    expect(screen.getByText('아직 예약된 수업이 없어요')).toBeTruthy();
  });

  it('로그아웃 후 도착한 월 응답은 화면과 캐시에 반영하지 않는다', async () => {
    const finish = [];
    const loaded = vi.fn();
    fetchMyClasses.mockImplementation(() => new Promise(resolve => finish.push(resolve)));
    const page = view({ onUpcomingLoaded: loaded });
    page.unmount();
    clearStudentAppMemory(); setStudentAppContext(null); notifyAuthChange();
    await act(async () => finish.forEach(resolve => resolve([{ id: 'late', date: '2026-11-04', startTime: '13:00', durationMin: 60 }])));
    expect(loaded).not.toHaveBeenCalled();
    expect(peekCache(`student:upcoming:${token}`)).toBeUndefined();
    expect(peekCache(`student:classes:${token}:2026-11`)).toBeUndefined();
  });

  it('학생 범위가 바뀌면 이전 수업을 숨기고 늦은 이전 응답도 무시한다', async () => {
    const finish = [];
    fetchMyClasses.mockImplementation(() => new Promise(resolve => finish.push(resolve)));
    const page = view();
    await act(async () => finish[0]([{ id: 'old', date: '2026-11-04', startTime: '13:00', durationMin: 60, location: '이전 학생 장소' }]));
    expect(screen.getByText(/이전 학생 장소/)).toBeTruthy();
    const nextContext = normalizeStudentAppContext({ allowed: true, memberId: 'new-member', studentId: 'new-student', revision: 1, studentScope: 'new-scope' });
    clearStudentAppMemory(); setStudentAppContext(nextContext); notifyAuthChange();
    page.rerender(<MemoryRouter><HomeTab studentToken={nextContext.scope} studentLoaded /></MemoryRouter>);
    expect(screen.queryByText(/이전 학생 장소/)).toBeNull();
    expect(screen.getByText('수업을 불러오는 중이에요…')).toBeTruthy();
    await act(async () => { finish[1]([]); finish[2]([]); finish[3]([]); finish[4]([]); finish[5]([]); });
    expect(screen.getByText('아직 예약된 수업이 없어요')).toBeTruthy();
    expect(peekCache(`student:upcoming:${token}`)).toBeUndefined();
  });

  it('먼저 도착한 월별 수업은 나머지 달을 기다리지 않고 수업 일정 캐시에 저장한다', async () => {
    const finish = [];
    fetchMyClasses.mockImplementation(() => new Promise(resolve => finish.push(resolve)));
    view();
    const month = fetchMyClasses.mock.calls[0][1];
    const classes = [{ id: 'current', date: `${month}-28`, startTime: '13:00', durationMin: 60 }];
    await act(async () => finish[0](classes));
    expect(peekCache(`student:classes:${token}:${month}`)).toEqual(classes);
    await act(async () => { finish[1]([]); finish[2]([]); });
    expect(fetchMyClasses).toHaveBeenCalledTimes(3);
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
    await waitFor(() => expect(fetchMyClasses).toHaveBeenCalledTimes(3));
  });

  it('숙제 캐시가 있으면 실패 안내와 이전 숙제 카드를 함께 유지한다', async () => {
    view({ hwError: '숙제를 불러오지 못했어요', hwLastSuccessAt: Date.now() - 60000,
      hwAlerts: { pending: [{ id: 'hw', title: '이전 숙제', status: '미제출' }] } });
    expect(screen.getByText('이전 숙제')).toBeTruthy();
    expect(screen.getByText('숙제를 불러오지 못했어요')).toBeTruthy();
    expect(screen.getByText(/마지막 확인/)).toBeTruthy();
    await waitFor(() => expect(fetchMyClasses).toHaveBeenCalledTimes(3));
  });

  it('수업 캐시가 있는 조회 실패는 이전 일정을 유지하고 재시도를 제공한다', async () => {
    writeCacheValue(`student:upcoming:${token}`, [{
      id: 'class', date: '2099-01-01', startTime: '13:00', durationMin: 60, location: '이전 장소',
    }], captureAuthScope(`student:${token}`));
    fetchMyClasses.mockRejectedValue(new Error('일시적 실패'));
    view();
    expect(await screen.findByText('수업 정보를 불러오지 못했어요')).toBeTruthy();
    expect(screen.getByText(/이전 장소/)).toBeTruthy();
    fetchMyClasses.mockResolvedValue([]);
    fireEvent.click(screen.getByRole('button', { name: '수업 다시 시도' }));
    expect(await screen.findByText('아직 예약된 수업이 없어요')).toBeTruthy();
    expect(screen.queryByText('수업 정보를 불러오지 못했어요')).toBeNull();
  });
});
