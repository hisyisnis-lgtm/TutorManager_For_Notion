import { beforeEach, afterEach, describe, it, expect, vi } from 'vitest';
import { fetchMyClasses, fetchMyClassesRange } from './bookingApi.js';
import { normalizeStudentAppContext, setStudentAppContext } from './studentAppState.js';
import { notifyAuthChange } from './authState.js';

const context = normalizeStudentAppContext({ allowed: true, authKind: 'student-otp', studentId: 'fixture-student', revision: 1,
  studentScope: 'fixture-session-scope', capabilities: { avatar: true } });
beforeEach(() => { setStudentAppContext(context); notifyAuthChange(); vi.stubGlobal('fetch', vi.fn()); });
afterEach(() => { setStudentAppContext(null); notifyAuthChange(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('학생 일정 범위 조회', () => {
  it('기존 단일 월 API와 별도로 인증된 범위 요청을 한 번 보낸다', async () => {
    const classes = [{ id: 'fixture', date: '2027-01-03' }];
    fetch.mockResolvedValue(Response.json(classes));
    expect(await fetchMyClassesRange(context.scope, '2026-12', '2027-02')).toEqual(classes);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch.mock.calls[0][0]).toBe('/api/site/student-app/classes?startMonth=2026-12&endMonth=2027-02');
    expect(fetch.mock.calls[0][1]).toMatchObject({ method: 'GET', credentials: 'same-origin', cache: 'no-store',
      headers: { 'X-Student-App-Auth': 'student-otp' } });
    fetch.mockResolvedValue(Response.json([]));
    await fetchMyClasses(context.scope, '2026-11');
    expect(fetch.mock.calls[1][0]).toBe('/api/site/student-app/classes?month=2026-11');
  });

  it.each([
    [undefined, '2026-12'], ['2026-11', undefined], ['2026-1', '2026-12'], ['2026-00', '2026-02'],
    ['2026-11', '2026-13'], ['2026-12', '2026-11'], ['2026-11', '2027-02'], ['0000-01', '0000-03'],
  ])('잘못된 범위 %s ~ %s를 전체 조회로 바꾸지 않는다', async (start, end) => {
    await expect(fetchMyClassesRange(context.scope, start, end)).rejects.toThrow('조회 기간');
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each([{}, null, [{ id: 'bad' }], [{ id: 'outside', date: '2027-03-01' }]])('불완전한 응답은 빈 월 캐시로 사용할 수 없다: %j', async payload => {
    fetch.mockResolvedValue(Response.json(payload));
    await expect(fetchMyClassesRange(context.scope, '2026-12', '2027-02')).rejects.toThrow();
  });

  it('범위 조회 실패를 재요청하거나 세 개의 월 조회로 대체하지 않는다', async () => {
    fetch.mockResolvedValue(Response.json({ error: 'fixture unavailable' }, { status: 503 }));
    await expect(fetchMyClassesRange(context.scope, '2026-11', '2027-01')).rejects.toMatchObject({ status: 503 });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('다른 학생으로 전환한 후 도착한 이전 범위 응답은 거부한다', async () => {
    let finish;
    fetch.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
    const pending = fetchMyClassesRange(context.scope, '2026-11', '2027-01');
    const assertion = expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    setStudentAppContext(normalizeStudentAppContext({ allowed: true, authKind: 'student-otp', studentId: 'other-student', revision: 1,
      studentScope: 'other-session' })); notifyAuthChange();
    finish(Response.json([{ id: 'old-student', date: '2026-11-04' }]));
    await assertion;
  });
});
