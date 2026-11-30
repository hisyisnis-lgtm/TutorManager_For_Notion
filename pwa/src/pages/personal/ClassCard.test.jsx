import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import ClassCard from './ClassCard.jsx';

const cls = { id: 'special-class', date: '2026-12-01', startTime: '10:00', durationMin: 90, isCancelled: false };
afterEach(cleanup);

describe('학생 수업 목록의 수업 유형', () => {
  it('특강은1:1로 표시하지 않고 실제 수업시간을 유지한다', () => {
    render(<ClassCard cls={{ ...cls, classType: '특강' }} todayStr="2026-11-28" nowMin={600} />);
    expect(screen.getByText('특강')).toBeTruthy();
    expect(screen.queryByText('1:1')).toBeNull();
    expect(screen.getByText('12.01 화 · 10:00–11:30')).toBeTruthy();
  });

  it.each([['2:1', '2:1'], ['1:1', '1:1'], [undefined, '1:1']])('기존 %s 유형은 %s 표시를 유지한다', (classType, label) => {
    render(<ClassCard cls={{ ...cls, classType }} todayStr="2026-11-28" nowMin={600} />);
    expect(screen.getByText(label)).toBeTruthy();
  });

  it('취소 수업은 현재 시간대여도 진행으로 표시하지 않고 유형과 일시는 유지한다', () => {
    render(<ClassCard cls={{ ...cls, classType: '특강', location: '강남사무실', isCancelled: true, specialNote: '🚫 취소' }} todayStr="2026-12-01" nowMin={650} />);
    expect(screen.getAllByText('취소', { exact: true })).toHaveLength(1);
    expect(screen.queryByText(/수업 중|완료|예정/)).toBeNull();
    expect(screen.getByText('12.01 화 · 10:00–11:30')).toBeTruthy();
    expect(screen.getByText('특강 · 강남 · 1.5시간')).toBeTruthy();
  });
});
