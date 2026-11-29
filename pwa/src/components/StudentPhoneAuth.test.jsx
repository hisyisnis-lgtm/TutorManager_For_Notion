import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import StudentPhoneAuth from './StudentPhoneAuth.jsx';
import { requestStudentAppOtp, verifyStudentAppOtp } from '../api/studentApp.js';

vi.mock('../api/studentApp.js', () => ({ requestStudentAppOtp: vi.fn(), verifyStudentAppOtp: vi.fn() }));
beforeEach(() => vi.resetAllMocks());
afterEach(() => { cleanup(); vi.useRealTimers(); });
const phone = () => screen.getByRole('textbox', { name: '휴대폰 번호' });
const fillPhone = () => fireEvent.change(phone(), { target: { value: '01000000001' } });
const code = () => screen.getByRole('textbox', { name: '인증번호 1번째 자리' });

describe('회원가입 없는 학생 휴대폰 인증', () => {
  it('사용자 요청 전 발송하지 않고 번호 입력만으로 학생정보를 표시하지 않는다', () => {
    render(<StudentPhoneAuth />);
    expect(requestStudentAppOtp).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: '인증번호 받기' }));
    expect(screen.getByRole('alert').textContent).toContain('휴대폰 번호');
    expect(requestStudentAppOtp).not.toHaveBeenCalled();
    fillPhone();
    expect(verifyStudentAppOtp).not.toHaveBeenCalled();
  });
  it('발송→6자리 인증만 요청하며 가입·이름 입력 단계가 없다', async () => {
    requestStudentAppOtp.mockResolvedValue({ challengeId: 'fixture-challenge', expiresIn: 300, resendAfter: 60 });
    verifyStudentAppOtp.mockResolvedValue({ allowed: true });
    render(<StudentPhoneAuth />);
    fillPhone();
    fireEvent.click(screen.getByRole('button', { name: '인증번호 받기' }));
    await screen.findByRole('textbox', { name: '인증번호 1번째 자리' });
    expect(requestStudentAppOtp).toHaveBeenCalledWith('01000000001', expect.any(globalThis.AbortSignal));
    expect(screen.getByRole('button', { name: '60초 후 재발송' }).disabled).toBe(true);
    fireEvent.change(code(), { target: { value: '123456' } });
    fireEvent.click(screen.getByRole('button', { name: '인증하고 학생앱 열기' }));
    await act(async () => {});
    expect(verifyStudentAppOtp).toHaveBeenCalledWith('fixture-challenge', '123456', expect.any(globalThis.AbortSignal));
    expect(screen.queryByText(/회원 정보|약관|비밀번호/)).toBeNull();
  });
  it('만료된 인증은 제출을 막고 재발송 후 새 challenge를 사용한다', async () => {
    vi.useFakeTimers();
    requestStudentAppOtp.mockResolvedValueOnce({ challengeId: 'old', expiresIn: 2, resendAfter: 1 })
      .mockResolvedValueOnce({ challengeId: 'new', expiresIn: 300, resendAfter: 60 });
    render(<StudentPhoneAuth />);
    fillPhone();
    await act(async () => fireEvent.click(screen.getByRole('button', { name: '인증번호 받기' })));
    await act(async () => vi.advanceTimersByTimeAsync(2000));
    expect(screen.getByText(/인증 시간이 지났어요/)).toBeTruthy();
    fireEvent.change(code(), { target: { value: '123456' } });
    expect(screen.getByRole('button', { name: '인증하고 학생앱 열기' }).disabled).toBe(true);
    await act(async () => fireEvent.click(screen.getByRole('button', { name: '인증번호 재발송' })));
    fireEvent.change(code(), { target: { value: '654321' } });
    await act(async () => fireEvent.click(screen.getByRole('button', { name: '인증하고 학생앱 열기' })));
    expect(verifyStudentAppOtp).toHaveBeenCalledWith('new', '654321', expect.any(globalThis.AbortSignal));
  });
  it('번호 수정으로 재발송 제한을 풀지 않는다', async () => {
    requestStudentAppOtp.mockResolvedValue({ challengeId: 'old', expiresIn: 300, resendAfter: 60 });
    render(<StudentPhoneAuth />);
    fillPhone();
    fireEvent.click(screen.getByRole('button', { name: '인증번호 받기' }));
    await screen.findByRole('button', { name: '번호 수정' });
    fireEvent.click(screen.getByRole('button', { name: '번호 수정' }));
    expect(screen.getByRole('button', { name: '60초 후 인증번호 받기' }).disabled).toBe(true);
    expect(requestStudentAppOtp).toHaveBeenCalledOnce();
  });
  it('언마운트 시 발송 요청을 취소하고 늦은 결과를 사용하지 않는다', async () => {
    let finish;
    requestStudentAppOtp.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
    const page = render(<StudentPhoneAuth />);
    fillPhone();
    fireEvent.click(screen.getByRole('button', { name: '인증번호 받기' }));
    const signal = requestStudentAppOtp.mock.calls[0][1];
    page.unmount();
    expect(signal.aborted).toBe(true);
    await act(async () => finish({ challengeId: 'late', expiresIn: 300, resendAfter: 60 }));
    expect(verifyStudentAppOtp).not.toHaveBeenCalled();
  });
  it('휴대폰 증명이 성공해도 현재 이용권한이 없으면 학생앱 진입 성공으로 표시하지 않는다', async () => {
    requestStudentAppOtp.mockResolvedValue({ challengeId: 'fixture', expiresIn: 300, resendAfter: 60 });
    verifyStudentAppOtp.mockResolvedValue({ allowed: false, authKind: 'student-otp', reason: 'not_provided' });
    render(<StudentPhoneAuth />);
    fillPhone();
    fireEvent.click(screen.getByRole('button', { name: '인증번호 받기' }));
    await screen.findByRole('textbox', { name: '인증번호 1번째 자리' });
    fireEvent.change(code(), { target: { value: '123456' } });
    fireEvent.click(screen.getByRole('button', { name: '인증하고 학생앱 열기' }));
    expect((await screen.findByRole('alert')).textContent).toContain('선생님께 문의');
  });
});
