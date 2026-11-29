import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import InstallBanner from './InstallBanner.jsx';
import ErrorMessage from './ErrorMessage.jsx';
afterEach(cleanup);
describe('공통 상태 안내', () => {
  it('설정에서 열린 설치 안내는 확인 후 닫고 기존 dismiss 동작을 유지한다', () => {
    const onOpen = vi.fn(), dismiss = vi.fn();
    render(<InstallBanner showIOSGuide isIOS setShowIOSGuide={onOpen} dismiss={dismiss} />);
    expect(screen.getByRole('dialog')).toBeTruthy();
    expect(screen.getByText('1. Safari의 공유 메뉴 열기')).toBeTruthy();
    expect(screen.getByText('2. 홈 화면에 추가')).toBeTruthy();
    expect(screen.getByText(/‘웹 앱으로 열기’가 보이면 켜 주세요/)).toBeTruthy();
    expect(screen.getByText('3. 추가한 아이콘으로 실행')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '확인' }));
    expect(onOpen).toHaveBeenCalledWith(false);
    expect(dismiss).toHaveBeenCalledOnce();
  });
  it('전체 조회 실패의 재시도와 뒤로가기를 각각 실행한다', () => {
    const retry = vi.fn(), back = vi.fn();
    render(<ErrorMessage variant="page" message="연결 상태를 확인해 주세요." onRetry={retry} onBack={back} />);
    fireEvent.click(screen.getByRole('button', { name: '다시 시도' }));
    fireEvent.click(screen.getByRole('button', { name: '뒤로 가기' }));
    expect(retry).toHaveBeenCalledOnce(); expect(back).toHaveBeenCalledOnce();
  });
  it('부분 실패에서는 이전 화면을 벗어나는 행동을 추가하지 않는다', () => {
    render(<ErrorMessage message="집계를 확인하지 못했어요." onRetry={() => {}} />);
    expect(screen.getByRole('alert')).toBeTruthy();
    expect(screen.queryByRole('button', { name: '뒤로 가기' })).toBeNull();
  });
});
