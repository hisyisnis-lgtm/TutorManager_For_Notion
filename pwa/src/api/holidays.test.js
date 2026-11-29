import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fetchKoreanHolidays, normalizeKoreanHolidayResponse } from './holidays.js';
import { fetchWithTimeout } from './fetchTimeout.js';

vi.mock('./fetchTimeout.js', () => ({ fetchWithTimeout: vi.fn() }));
vi.mock('../config.js', () => ({ WORKER_URL: 'https://fixture.invalid' }));
const response = overrides => ({ year: 2026, holidays: { '2026-01-01': '신정', '2026-12-25': '성탄절' }, checkedAt: '2026-11-29T03:00:00.000Z',
  source: 'holidays-kr', stale: false, available: true, ...overrides });
beforeEach(() => { vi.clearAllMocks(); vi.stubEnv('MODE', 'production'); });
afterEach(() => vi.unstubAllEnvs());

describe('공개 공휴일 API', () => {
  it('기존 Worker origin으로 연도만 보내며 계정 인증과 쿠키를 전송하지 않는다', async () => {
    fetchWithTimeout.mockResolvedValue(Response.json(response({ configured: true, error: null })));
    const data = await fetchKoreanHolidays(2026);
    expect(fetchWithTimeout).toHaveBeenCalledExactlyOnceWith('https://fixture.invalid/calendar/holidays?year=2026', {
      method: 'GET', credentials: 'omit', cache: 'no-store', redirect: 'error',
    });
    expect(data.holidays).toEqual({ '2026-01-01': '신정', '2026-12-25': '성탄절' });
    expect(data.source).toBe('holidays-kr');
    expect(data).not.toHaveProperty('configured');
    expect(data).not.toHaveProperty('error');
  });

  it('새 공개 자료의 완전한 연도와 stale 서버 자료를 허용한다', () => {
    expect(normalizeKoreanHolidayResponse(response(), 2026).holidays['2026-01-01']).toBe('신정');
    expect(normalizeKoreanHolidayResponse(response({ stale: true }), 2026).stale).toBe(true);
  });

  it('서버 KASI 마지막 정상본은 stale일 때만 허용하고 기존 브라우저 캐시는 명시적 이전 옵션으로 보존한다', () => {
    expect(normalizeKoreanHolidayResponse(response({ source: 'kasi', stale: true }), 2026).source).toBe('kasi');
    expect(() => normalizeKoreanHolidayResponse(response({ source: 'kasi' }), 2026)).toThrow();
    expect(normalizeKoreanHolidayResponse(response({ source: 'kasi' }), 2026, { allowLegacyCache: true }).source).toBe('kasi');
  });

  it('이름을 합친 길이는 서버와 같은 500자까지 허용한다', () => {
    const data = response({ holidays: { '2026-01-01': '신정', '2026-12-25': '이'.repeat(500) } });
    expect(normalizeKoreanHolidayResponse(data, 2026).holidays['2026-12-25']).toHaveLength(500);
  });

  it('학생 운영 빌드는 CSP를 완화하지 않고 같은 출처 공개 프록시를 사용한다', async () => {
    vi.stubEnv('MODE', 'student');
    fetchWithTimeout.mockResolvedValue(Response.json(response()));
    await fetchKoreanHolidays(2026);
    expect(fetchWithTimeout).toHaveBeenCalledExactlyOnceWith('/api/site/calendar/holidays?year=2026', {
      method: 'GET', credentials: 'omit', cache: 'no-store', redirect: 'error',
    });
  });

  it.each([
    response({ year: 2027 }), response({ holidays: { ...response().holidays, '2026-02-30': '잘못된 날짜' } }),
    response({ holidays: { ...response().holidays, '2027-01-01': '다른 연도' } }), response({ holidays: { '2026-01-01': '신정', '2026-12-25': '' } }),
    response({ holidays: [] }), response({ available: false }), response({ checkedAt: null }),
    response({ source: 'untrusted' }), response({ holidays: {} }),
    response({ holidays: { '2026-01-01': '신정' } }), response({ holidays: { '2026-12-25': '성탄절' } }),
    response({ holidays: { '2026-01-01': '신정', '2026-12-25': '이'.repeat(501) } }),
  ])('불완전하거나 다른 연도인 응답은 기존 공휴일 전체본을 덮어쓰지 못한다', data => {
    expect(() => normalizeKoreanHolidayResponse(data, 2026)).toThrow('공휴일 정보를 확인하지 못했어요.');
  });

  it('공개 자료 조회 실패의 내부 사유는 사용자 오류 메시지에 노출하지 않는다', async () => {
    fetchWithTimeout.mockResolvedValue(Response.json({ available: false, error: 'upstream_unavailable' }, { status: 503 }));
    await expect(fetchKoreanHolidays(2026)).rejects.toMatchObject({ message: '공휴일 정보를 확인하지 못했어요.', status: 503 });
  });

  it('없는 연도와 깨진 JSON은 정상 빈 공휴일로 반환하지 않는다', async () => {
    fetchWithTimeout.mockResolvedValueOnce(Response.json({ year: 2029, holidays: {}, available: false, error: 'invalid_year' }, { status: 400 }));
    await expect(fetchKoreanHolidays(2029)).rejects.toMatchObject({ status: 400 });
    fetchWithTimeout.mockResolvedValueOnce(new Response('{broken-json', { headers: { 'Content-Type': 'application/json' } }));
    await expect(fetchKoreanHolidays(2026)).rejects.toThrow('공휴일 정보를 확인하지 못했어요.');
  });

  it('잘못된 연도는 요청 전에 거부한다', async () => {
    await expect(fetchKoreanHolidays('2026&other=secret')).rejects.toThrow();
    await expect(fetchKoreanHolidays('0000')).rejects.toThrow();
    expect(fetchWithTimeout).not.toHaveBeenCalled();
  });
});
