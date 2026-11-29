import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import PersonalEntryPage from './PersonalEntryPage.jsx';
import { isLegacyInstalledStudentApp } from '../utils/studentAppPaths.js';

vi.mock('../utils/studentAppPaths.js', async original => ({ ...(await original()), isLegacyInstalledStudentApp: vi.fn() }));
beforeEach(() => vi.mocked(isLegacyInstalledStudentApp).mockReturnValue(false));
afterEach(() => { cleanup(); vi.clearAllMocks(); });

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
  it('기존 로그인 연결 오류는 명시적 재연결을 먼저 제공하고 휴대폰 인증은 직접 선택한다', () => {
    const retry = vi.fn();
    render(<PersonalEntryPage reason="handoff_connection_error" authKind="student-otp" onRetry={retry} />);
    expect(screen.getByText('기존 로그인 연결을 확인하지 못했어요')).toBeTruthy();
    expect(screen.queryByRole('textbox', { name: '휴대폰 번호' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '다시 연결' }));
    expect(retry).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole('button', { name: '휴대폰 번호로 인증' }));
    expect(screen.getByRole('textbox', { name: '휴대폰 번호' })).toBeTruthy();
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
  it('기존 설치 학생앱의 명시적 회원 로그인·마이페이지·홈 링크는 고정 공식 웹을 연다', () => {
    vi.mocked(isLegacyInstalledStudentApp).mockReturnValue(true);
    render(<PersonalEntryPage reason="login_required" authKind="member" />);
    expect(screen.getByRole('link', { name: '홈페이지 계정으로 로그인' }).getAttribute('href')).toBe('https://tiantianchinese.com/login/?next=%2Fpersonal%2F');
    expect(screen.getByRole('link', { name: '뒤로가기' }).getAttribute('href')).toBe('https://tiantianchinese.com/');
    expect(screen.getByRole('textbox', { name: '휴대폰 번호' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '인증번호 받기' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '이용 도움말' }));
    expect(screen.getByRole('link', { name: '홈페이지 마이페이지' }).getAttribute('href')).toBe('https://tiantianchinese.com/account/');
    expect(screen.getByRole('link', { name: '홈페이지로' }).getAttribute('href')).toBe('https://tiantianchinese.com/');
  });
  it('정본·로컬 학생앱의 홈페이지 계정 링크는 기존 상대 경로를 유지한다', () => {
    render(<PersonalEntryPage reason="login_required" authKind="member" />);
    expect(screen.getByRole('link', { name: '홈페이지 계정으로 로그인' }).getAttribute('href')).toBe('/login/?next=%2Fpersonal%2F');
    expect(screen.getByRole('link', { name: '뒤로가기' }).getAttribute('href')).toBe('/');
    fireEvent.click(screen.getByRole('button', { name: '이용 도움말' }));
    expect(screen.getByRole('link', { name: '홈페이지 마이페이지' }).getAttribute('href')).toBe('/account/');
    expect(screen.getByRole('link', { name: '홈페이지로' }).getAttribute('href')).toBe('/');
  });
});
