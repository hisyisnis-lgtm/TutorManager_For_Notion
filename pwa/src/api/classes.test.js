// 수업 API 로직 검증 — 실제 Notion 대신 notionClient를 가짜(mock)로 대체해
// "어떤 필터/요청을 만들어 보내는가"만 확인한다. 운영 데이터 무영향.
import { describe, it, expect, vi, beforeEach } from 'vitest';

// notionClient 전체를 가짜로 — queryPage/createPage 호출 인자를 캡처한다.
vi.mock('./notionClient.js', () => ({
  CLASSES_DB: 'DUMMY_CLASS_DB',
  queryPage: vi.fn(async () => ({ results: [], has_more: false, next_cursor: null })),
  queryAll: vi.fn(async () => []),
  createPage: vi.fn(async () => ({ id: 'new-page' })),
  updatePage: vi.fn(async () => ({})),
  deletePage: vi.fn(async () => ({})),
  getPage: vi.fn(async () => ({})),
}));

import { queryPage, queryAll, createPage } from './notionClient.js';
import { fetchClassesPage, fetchClassesForMonth, fetchClassesForMonths, bulkCreateClasses, CLASSES_DB } from './classes.js';

beforeEach(() => vi.clearAllMocks());

describe('수업 이름 검색의 서버 관계 필터', () => {
  it('학생 관계 OR 조건을 날짜·수업 종류와 함께 모든 페이지에 적용한다', async () => {
    await fetchClassesPage({ matchingStudentIds: ['late', 'other', 'late'], classTypeId: 'type',
      dateFrom: '2026-12-01', cursor: 'next-page' });
    expect(queryPage).toHaveBeenCalledWith(CLASSES_DB, { and: [
      { or: [{ property: '학생', relation: { contains: 'late' } }, { property: '학생', relation: { contains: 'other' } }] },
      { property: '수업 일시', date: { on_or_after: '2026-12-01' } },
      { property: '수업 유형', relation: { contains: 'type' } },
    ] }, expect.any(Array), 'next-page', 100);
  });
  it('일치 학생 없음은 전체 수업을 조회하지 않고 빈 페이지를 반환한다', async () => {
    expect(await fetchClassesPage({ matchingStudentIds: [], cursor: 'old-cursor' }))
      .toEqual({ results: [], has_more: false, next_cursor: null });
    expect(queryPage).not.toHaveBeenCalled();
  });
  it('서버 필터 상한을 넘으면 검색을 좁히도록 안내하고 일부 학생만 조회하지 않는다', async () => {
    await expect(fetchClassesPage({ matchingStudentIds: Array.from({ length: 101 }, (_, i) => `student-${i}`) }))
      .rejects.toThrow('더 구체적으로');
    expect(queryPage).not.toHaveBeenCalled();
  });
});

describe('fetchClassesForMonth — 전체 월 캘린더', () => {
  it('월초부터 다음 달 월초 직전까지 KST로 조회하고 100건도 자르지 않는다', async () => {
    const pages = Array.from({ length: 105 }, (_, index) => ({ id: String(index) }));
    queryAll.mockResolvedValueOnce(pages);
    expect(await fetchClassesForMonth(2028, 2)).toBe(pages);
    expect(queryAll).toHaveBeenCalledExactlyOnceWith(CLASSES_DB, { and: [
      { property: '수업 일시', date: { on_or_after: '2028-02-01T00:00:00+09:00' } },
      { property: '수업 일시', date: { before: '2028-03-01T00:00:00+09:00' } },
    ] }, [{ property: '수업 일시', direction: 'ascending' }]);
  });
  it('12월 조회의 상한은 다음 해 1월이다', async () => {
    await fetchClassesForMonth(2026, 12);
    expect(queryAll.mock.calls[0][1].and[1].date).toEqual({ before: '2027-01-01T00:00:00+09:00' });
  });
  it('잘못된 월에는 요청을 보내지 않으며 중간 페이지 오류를 빈 배열로 바꾸지 않는다', async () => {
    await expect(fetchClassesForMonth(2026, 0)).rejects.toThrow('조회 월');
    expect(queryAll).not.toHaveBeenCalled();
    queryAll.mockRejectedValueOnce(new Error('429 rate limited'));
    await expect(fetchClassesForMonth(2026, 11)).rejects.toThrow('429');
  });
  it('지원 가능한 마지막 월도 잘못된 10000년 ISO를 만들지 않는다', async () => {
    await fetchClassesForMonth(9999, 12);
    expect(queryAll.mock.calls[0][1].and[1].date).toEqual({ on_or_before: '9999-12-31T23:59:59.999+09:00' });
  });
});

describe('fetchClassesForMonths — 여러 달을 한 범위로 조회', () => {
  it('3개월을 한 queryAll 범위로 요청하고 100건 이후 결과도 그대로 반환한다', async () => {
    const pages = Array.from({ length: 205 }, (_, index) => ({ id: String(index) }));
    queryAll.mockResolvedValueOnce(pages);
    expect(await fetchClassesForMonths(2026, 10, 3)).toBe(pages);
    expect(queryAll).toHaveBeenCalledExactlyOnceWith(CLASSES_DB, { and: [
      { property: '수업 일시', date: { on_or_after: '2026-10-01T00:00:00+09:00' } },
      { property: '수업 일시', date: { before: '2027-01-01T00:00:00+09:00' } },
    ] }, [{ property: '수업 일시', direction: 'ascending' }]);
  });
  it('유효하지 않은 범위는 거부하고 페이지 조회 실패도 호출자에게 전달한다', async () => {
    await expect(fetchClassesForMonths(9999, 12, 3)).rejects.toThrow('조회 월');
    await expect(fetchClassesForMonths(2026, 10, 0)).rejects.toThrow('조회 월');
    expect(queryAll).not.toHaveBeenCalled();
    queryAll.mockRejectedValueOnce(new Error('다음 페이지 429'));
    await expect(fetchClassesForMonths(2026, 10, 3)).rejects.toThrow('429');
  });
});

describe('fetchClassesPage — 완료 탭 날짜 필터 병합 (버그 수정 검증)', () => {
  it('완료 탭 + 기간 지정: on_or_before(현재)와 on_or_after(dateFrom)가 AND로 함께 걸린다', async () => {
    await fetchClassesPage({ completedOnly: true, dateFrom: '2026-07-01T00:00:00+09:00' });
    const filter = queryPage.mock.calls[0][1];
    // 이전 버그: 완료 탭이면 dateFrom을 통째로 무시했음 → 필터가 단일 on_or_before뿐
    expect(filter.and).toBeDefined();
    const hasAfter = filter.and.some((f) => f.date?.on_or_after === '2026-07-01T00:00:00+09:00');
    const hasBefore = filter.and.some((f) => f.date?.on_or_before);
    expect(hasAfter).toBe(true);   // 기간 시작이 실제로 반영됨
    expect(hasBefore).toBe(true);  // 완료(현재 이전) 조건도 유지
  });

  it('완료 탭 + dateTo가 현재보다 과거면 상한을 dateTo로 좁힌다', async () => {
    await fetchClassesPage({ completedOnly: true, dateTo: '2020-01-01T00:00:00+09:00' });
    const filter = queryPage.mock.calls[0][1];
    const upper = (filter.and ? filter.and : [filter]).find((f) => f.date?.on_or_before);
    expect(upper.date.on_or_before).toBe('2020-01-01T00:00:00+09:00');
  });

  it('완료 탭 정렬은 최신순(descending)', async () => {
    await fetchClassesPage({ completedOnly: true });
    const sorts = queryPage.mock.calls[0][2];
    expect(sorts[0].direction).toBe('descending');
  });

  it('예정 탭은 기존대로 dateFrom/dateTo를 그대로 사용', async () => {
    await fetchClassesPage({ dateFrom: '2026-07-10T00:00:00+09:00', dateTo: '2026-07-20T00:00:00+09:00' });
    const filter = queryPage.mock.calls[0][1];
    expect(filter.and).toHaveLength(2);
    expect(filter.and.some((f) => f.date?.on_or_after === '2026-07-10T00:00:00+09:00')).toBe(true);
    expect(filter.and.some((f) => f.date?.on_or_before === '2026-07-20T00:00:00+09:00')).toBe(true);
  });
});

describe('bulkCreateClasses — 반복 등록 부분 실패 (중복 생성 방지 검증)', () => {
  const item = () => ({ studentIds: ['s1'], classTypeId: 'ct1', datetime: '2026-07-12T10:00:00+09:00', duration: '60' });

  it('전부 성공하면 생성 결과 배열을 반환', async () => {
    createPage.mockResolvedValue({ id: 'ok' });
    const res = await bulkCreateClasses([item(), item(), item()]);
    expect(res).toHaveLength(3);
    expect(createPage).toHaveBeenCalledTimes(3);
  });

  it('중간 실패 시 "몇 개까지 생성됐는지"를 에러에 담아 던진다 → 재시도 중복 방지', async () => {
    createPage
      .mockResolvedValueOnce({ id: '1' })
      .mockResolvedValueOnce({ id: '2' })
      .mockRejectedValueOnce(new Error('네트워크 오류'));
    let caught;
    try {
      await bulkCreateClasses([item(), item(), item(), item()]);
    } catch (e) { caught = e; }
    expect(caught).toBeDefined();
    expect(caught.createdCount).toBe(2);           // 앞 2개는 이미 생성됨을 사용자에게 알림
    expect(caught.message).toContain('2개');
    expect(createPage).toHaveBeenCalledTimes(3);    // 실패 후 나머지는 시도 안 함(중복 방지)
  });
});
