import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import ClassCard from './ClassCard.jsx';

vi.mock('../../api/lessonLogs.js', () => ({ createLessonLog: vi.fn(), fetchLogsByClassIds: vi.fn() }));
vi.mock('../../hooks/useCachedResource.js', () => ({ invalidateCache: vi.fn() }));
afterEach(cleanup);

const title = '2026.12.12 · 수요 회화';
const lesson = { id: 'class', title, studentIds: ['student'], datetime: '2026-12-11T16:00:00Z',
  endTime: '2026-12-11T17:00:00Z', duration: '60', status: '예정', location: '강남사무실', locationMemo: '2층' };
function show(cls = lesson, props = {}) {
  render(<MemoryRouter><ul><ClassCard cls={cls} studentNameMap={{ student: '등록 학생' }}
    classTypeTitle={title} isSpecial {...props} /></ul></MemoryRouter>);
}

describe('날짜가 제목에 포함된 특강 수업 카드', () => {
  it('KST 날짜 헤더에서 특강 날짜를 한 번만 표시하고 주제·시간·장소·상태를 보존한다', () => {
    show();
    const card = screen.getByRole('button', { name: /수요 회화/ });
    expect(card.textContent).toMatch(/12월\s*12일.*수요 회화/);
    expect(card.textContent).not.toContain('2026.12.12');
    expect(card.textContent.match(/수요 회화/g)).toHaveLength(1);
    expect(card.textContent).toContain('01:00–02:00');
    expect(card.textContent).toContain('1시간 · 강남사무실 · 2층');
    expect(card.textContent).toContain('예정');
  });
  it('실제 수업일과 다른 날짜 접두사는 주제에서 임의로 제거하지 않는다', () => {
    show({ ...lesson, title: '2026.12.13 · 수요 회화' }, { classTypeTitle: '2026.12.13 · 수요 회화' });
    expect(screen.getByRole('button', { name: /수요 회화/ }).textContent).toContain('2026.12.13 · 수요 회화');
  });
  it('수업 일시가 없으면 제목에 남아 있는 특강 날짜를 보존한다', () => {
    show({ ...lesson, datetime: '', endTime: '', specialDate: '2026-12-12' });
    expect(screen.getByRole('button', { name: /수요 회화/ }).textContent).toContain('일시 미정 · 2026.12.12 · 수요 회화');
  });
  it('일반 수업의 학생 이름·수업 종류·시간·장소 표시는 바꾸지 않는다', () => {
    show(lesson, { isSpecial: false, classTypeTitle: '개인 중국어' });
    const card = screen.getByRole('button', { name: /등록 학생/ });
    expect(card.textContent).toMatch(/12월\s*12일.*등록 학생/);
    expect(card.textContent).toContain('개인 중국어 · 1시간 · 강남사무실 · 2층');
    expect(card.textContent).toContain('01:00–02:00');
  });
});

it('취소 수업은 formula 완료 상태보다 취소를 우선 표시하고 일지 작성을 유도하지 않는다', () => {
  show({ ...lesson, datetime: '2020-12-11T16:00:00Z', endTime: '2020-12-11T17:00:00Z', notes: '🚫 취소', status: '완료' });
  expect(screen.getAllByText('취소')).toHaveLength(1);
  expect(screen.queryByText('완료')).toBeNull();
  expect(screen.queryByRole('button', { name: '일지 작성' })).toBeNull();
  expect(screen.getByRole('button', { name: /수요 회화.*취소/ }).textContent).toContain('01:00–02:00');
});
