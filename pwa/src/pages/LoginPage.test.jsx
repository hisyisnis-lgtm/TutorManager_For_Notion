import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import LoginPage from './LoginPage.jsx';
import { setAuth } from '../api/authUtils.js';

vi.mock('../api/authUtils.js', () => ({ setAuth: vi.fn() }));
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.clearAllMocks(); });

const challenge = { mfaRequired: true, challengeId: '11111111-2222-4333-8444-555555555555', expiresIn: 300, resendAfter: 60 };

describe('강사 로그인', () => {
  it('잘못된 비밀번호는 저장하지 않고 입력을 비워 다시 시도할 수 있게 한다', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({ error: '비밀번호가 틀렸습니다.' }), { status: 401 }));
    const onSuccess = vi.fn();
    render(<LoginPage onSuccess={onSuccess} />);
    fireEvent.change(screen.getByLabelText('비밀번호'), { target: { value: 'wrong' } });
    fireEvent.click(screen.getByRole('button', { name: '계속' }));
    expect(await screen.findByRole('alert')).toHaveProperty('textContent', '비밀번호가 틀렸습니다.');
    expect(screen.getByLabelText('비밀번호').value).toBe('');
    expect(setAuth).not.toHaveBeenCalled();
    expect(onSuccess).not.toHaveBeenCalled();
  });
  it('중복 요청을 차단하고 비밀번호와 인증번호 확인이 끝난 뒤에만 토큰을 저장한다', async () => {
    let respond;
    const fetch = vi.spyOn(globalThis, 'fetch').mockReturnValue(new Promise(resolve => { respond = resolve; }));
    const onSuccess = vi.fn();
    render(<LoginPage onSuccess={onSuccess} />);
    fireEvent.change(screen.getByLabelText('비밀번호'), { target: { value: 'fixture-password' } });
    fireEvent.click(screen.getByRole('button', { name: '계속' }));
    expect(screen.getByLabelText('비밀번호').disabled).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: '확인 중…' }));
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual({ password: 'fixture-password', useMfa: true });
    await act(async () => respond(Response.json(challenge)));
    expect(setAuth).not.toHaveBeenCalled();
    expect(onSuccess).not.toHaveBeenCalled();
    const code = screen.getByLabelText('인증번호');
    expect(document.activeElement).toBe(code);
    expect(code.getAttribute('autocomplete')).toBe('one-time-code');
    expect(screen.getByRole('button', { name: '60초 후 다시 받기' }).disabled).toBe(true);
    expect(screen.queryByLabelText('비밀번호')).toBeNull();

    fetch.mockResolvedValueOnce(Response.json({ error: '인증번호를 확인해 주세요.' }, { status: 400 }));
    fireEvent.change(code, { target: { value: '111111' } });
    fireEvent.click(screen.getByRole('button', { name: '로그인' }));
    expect(await screen.findByRole('alert')).toHaveProperty('textContent', '인증번호를 확인해 주세요.');
    expect(code.value).toBe('');
    expect(setAuth).not.toHaveBeenCalled();

    fetch.mockResolvedValueOnce(Response.json({ token: 'fixture-token' }));
    fireEvent.change(code, { target: { value: '654321' } });
    await act(async () => fireEvent.click(screen.getByRole('button', { name: '로그인' })));
    expect(JSON.parse(fetch.mock.calls.at(-1)[1].body)).toEqual({ challengeId: challenge.challengeId, code: '654321' });
    expect(setAuth).toHaveBeenCalledWith('fixture-token');
    expect(onSuccess).toHaveBeenCalledWith('fixture-token');
  });

  it('서버가 선택을 요구할 때만 휴대폰 번호를 받고 첫 응답의 토큰을 저장하지 않는다', async () => {
    const fetch = vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(Response.json({ code: 'staff_mfa_phone_required', error: '등록된 번호를 입력해 주세요.' }, { status: 400 }))
      .mockResolvedValueOnce(Response.json({ token: 'legacy-token' }));
    const onSuccess = vi.fn();
    render(<LoginPage onSuccess={onSuccess} />);
    fireEvent.change(screen.getByLabelText('비밀번호'), { target: { value: 'fixture-password' } });
    fireEvent.click(screen.getByRole('button', { name: '계속' }));
    const phone = await screen.findByLabelText('등록된 휴대폰 번호');
    expect(document.activeElement).toBe(phone);
    fireEvent.change(phone, { target: { value: '01012345678' } });
    await act(async () => fireEvent.click(screen.getByRole('button', { name: '계속' })));
    expect(JSON.parse(fetch.mock.calls[1][1].body)).toEqual({ password: 'fixture-password', useMfa: true, phone: '01012345678' });
    expect(screen.getByRole('alert').textContent).toContain('인증번호 요청 결과');
    expect(setAuth).not.toHaveBeenCalled();
    expect(onSuccess).not.toHaveBeenCalled();
  });
});
