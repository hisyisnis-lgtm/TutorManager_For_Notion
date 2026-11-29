import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import PersonalEntryPage from './PersonalEntryPage.jsx';
afterEach(() => cleanup());

describe('공통 학생 진입 안내', () => {
  it.each(['login_required', 'auth_choice_required', 'not_linked', 'profile_incomplete'])('%s에서 가입 없는 휴대폰 인증과 선택적 회원 로그인을 제공한다', reason => {
    render(<PersonalEntryPage reason={reason} />);
    expect(screen.getByRole('textbox', { name: '휴대폰 번호' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '인증번호 받기' })).toBeTruthy();
    expect(screen.getByText('회원가입 없이 이용할 수 있어요.')).toBeTruthy();
    expect(screen.getByRole('link', { name: '홈페이지 계정으로 로그인' }).getAttribute('href')).toBe('/login/?next=%2Fpersonal%2F');
    expect(screen.queryByText(/예약코드|학생 코드/)).toBeNull();
    expect(screen.queryByRole('link', { name: /가입|회원 정보 입력/ })).toBeNull();
  });
  it('연결 오류는 재시도하고 guest에게 회원 정보 입력을 요구하지 않는다', () => {
    const retry = vi.fn();
    render(<PersonalEntryPage reason="connection_error" authKind="student-otp" onRetry={retry} />);
    fireEvent.click(screen.getByRole('button', { name: '다시 시도' }));
    expect(retry).toHaveBeenCalledOnce();
    expect(screen.queryByRole('link', { name: /마이페이지|로그인 상태 확인/ })).toBeNull();
  });
  it('guest 거절 상태는 문의를 표시하고 명시적으로 휴대폰 재인증을 시작할 수 있다', () => {
    render(<PersonalEntryPage reason="not_provided" authKind="student-otp" />);
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(screen.getByRole('link', { name: '선생님께 문의' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '휴대폰 다시 인증' }));
    expect(screen.getByRole('textbox', { name: '휴대폰 번호' })).toBeTruthy();
  });
  it('회원 이용 상태와 독립적으로 학생 휴대폰 인증을 선택할 수 있다', () => {
    render(<PersonalEntryPage reason="not_allowed" authKind="member" />);
    expect(screen.getByRole('textbox', { name: '휴대폰 번호' })).toBeTruthy();
  });
});
