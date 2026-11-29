import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fetchPaymentsPage, PAYMENTS_DB } from './payments.js';
import { getDatabase, queryPage } from './notionClient.js';

vi.mock('./notionClient.js', () => ({ queryPage: vi.fn(), getDatabase: vi.fn(), queryAll: vi.fn(), createPage: vi.fn(), updatePage: vi.fn() }));
const sorts = [{ property: '결제일', direction: 'descending' }];
beforeEach(() => {
  vi.resetAllMocks();
  getDatabase.mockResolvedValue({ properties: { 특강명: { type: 'rich_text' } } });
  queryPage.mockResolvedValue({ results: [], has_more: false, next_cursor: null });
});

describe('결제 이름·특강명 서버 검색', () => {
  it('검색어가 없으면 기존 학생·수업 종류 필터와 페이지 조회를 그대로 사용한다', async () => {
    await fetchPaymentsPage({ studentId: 'student', classTypeId: 'type', cursor: 'next' });
    expect(getDatabase).not.toHaveBeenCalled();
    expect(queryPage).toHaveBeenCalledWith(PAYMENTS_DB, { and: [
      { property: '학생', relation: { contains: 'student' } }, { property: '수업 종류', relation: { contains: 'type' } },
    ] }, sorts, 'next');
  });

  it('참가자 타이틀·실제 특강명 필드·일치한 모든 학생 ID를 OR로 검색하고 수업 종류와 AND한다', async () => {
    await fetchPaymentsPage({ search: ' 여행 ', matchingStudentIds: ['one', 'two', 'one'], classTypeId: 'type' });
    expect(getDatabase).toHaveBeenCalledWith(PAYMENTS_DB);
    expect(queryPage).toHaveBeenCalledWith(PAYMENTS_DB, { and: [
      { property: '수업 종류', relation: { contains: 'type' } },
      { or: [{ property: '타이틀', title: { contains: '여행' } }, { property: '특강명', rich_text: { contains: '여행' } },
        { property: '학생', relation: { contains: 'one' } }, { property: '학생', relation: { contains: 'two' } }] },
    ] }, sorts, undefined);
  });

  it('특강명 필드가 없는 기존 DB는 타이틀·학생 관계로 호환 검색한다', async () => {
    getDatabase.mockResolvedValue({ properties: { 타이틀: { type: 'title' } } });
    await fetchPaymentsPage({ search: '도윤', matchingStudentIds: ['one'] });
    expect(queryPage).toHaveBeenCalledWith(PAYMENTS_DB, { or: [
      { property: '타이틀', title: { contains: '도윤' } }, { property: '학생', relation: { contains: 'one' } },
    ] }, sorts, undefined);
  });

  it('더 보기에도 같은 검색 필터와 정렬을 사용하고 서버 결과 순서를 바꾸지 않는다', async () => {
    const response = { results: [{ id: 'second' }, { id: 'first' }], has_more: true, next_cursor: 'page-three' };
    queryPage.mockResolvedValue(response);
    const options = { search: '특강', matchingStudentIds: ['one'] };
    await fetchPaymentsPage(options);
    const filter = queryPage.mock.calls[0][1];
    expect(await fetchPaymentsPage({ ...options, cursor: 'page-two' })).toBe(response);
    expect(queryPage).toHaveBeenLastCalledWith(PAYMENTS_DB, filter, sorts, 'page-two');
  });

  it('OR 100개를 넘으면 일부 학생만 검색하지 않고 구체적인 이름 입력을 안내한다', async () => {
    const ids = Array.from({ length: 99 }, (_, index) => `student-${index}`);
    await expect(fetchPaymentsPage({ search: '김', matchingStudentIds: ids })).rejects.toThrow('이름을 더 구체적으로 입력해 주세요.');
    expect(queryPage).not.toHaveBeenCalled();
    await fetchPaymentsPage({ search: '김하늘', matchingStudentIds: ids.slice(0, 98) });
    expect(queryPage.mock.calls[0][1].or).toHaveLength(100);
  });

  it('스키마 조회 실패를 특강 검색 결과 없음으로 오판하지 않는다', async () => {
    getDatabase.mockRejectedValue(new Error('장부 스키마 조회 실패'));
    await expect(fetchPaymentsPage({ search: '여행' })).rejects.toThrow('장부 스키마 조회 실패');
    expect(queryPage).not.toHaveBeenCalled();
  });
});
