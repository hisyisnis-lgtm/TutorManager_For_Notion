import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createStudent, parseStudent, updateStudent } from './students.js';
import { createPage, updatePage } from './notionClient.js';

vi.mock('./notionClient.js', () => ({ queryAll: vi.fn(), updatePage: vi.fn(), createPage: vi.fn(), getPage: vi.fn() }));
beforeEach(() => vi.resetAllMocks());

const page = (gender) => ({ id: 'student', properties: {
  이름: { title: [{ plain_text: '명시 정보가 없는 학생' }] },
  ...(gender === undefined ? {} : { 성별: { select: gender === null ? null : { name: gender } } }),
} });

describe('학생 성별 저장·조회 계약', () => {
  it.each([['남성', 'male'], ['여성', 'female'], ['M', 'male'], ['female', 'female']])('명시된 성별 %s를 %s로 읽는다', (raw, normalized) => {
    expect(parseStudent(page(raw)).gender).toBe(normalized);
  });

  it.each([undefined, null, '', '기타', '남학생일 것 같음'])('성별이 없거나 지원하지 않는 %s 값은 이름으로 추정하지 않는다', (raw) => {
    expect(parseStudent(page(raw)).gender).toBeNull();
  });

  it('성별을 전달하지 않은 기존 수정 호출은 성별 속성을 쓰지 않는다', async () => {
    await updateStudent('student', { name: '변경된 이름' });
    expect(updatePage.mock.calls[0][1]).not.toHaveProperty('성별');
  });

  it.each([['male', '남성'], ['female', '여성']])('선택한 %s를 명시된 Notion select로 저장한다', async (gender, option) => {
    await updateStudent('student', { name: '학생', gender });
    expect(updatePage).toHaveBeenCalledWith('student', expect.objectContaining({ 성별: { select: { name: option } } }));
  });

  it.each([null, ''])('명시적으로 %s로 지우면 기존 성별을 해제한다', async (gender) => {
    await updateStudent('student', { name: '학생', gender });
    expect(updatePage).toHaveBeenCalledWith('student', expect.objectContaining({ 성별: { select: null } }));
  });

  it('성별을 선택한 신규 학생과 미설정 신규 학생을 구분해 저장한다', async () => {
    await createStudent({ name: '성별 선택 학생', gender: 'female' });
    expect(createPage.mock.calls[0][1]).toHaveProperty('성별', { select: { name: '여성' } });
    await createStudent({ name: '미설정 학생', gender: '' });
    expect(createPage.mock.calls[1][1]).not.toHaveProperty('성별');
  });

  it.each([{}, '알 수 없음'])('잘못된 성별 저장 요청은 기존 값을 지우기 전에 거부한다', async (gender) => {
    await expect(updateStudent('student', { name: '학생', gender })).rejects.toThrow('성별 값을 확인');
    expect(updatePage).not.toHaveBeenCalled();
    await expect(createStudent({ name: '학생', gender })).rejects.toThrow('성별 값을 확인');
    expect(createPage).not.toHaveBeenCalled();
  });
});
