import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import LoginPage from './LoginPage.jsx';
import { setAuth } from '../api/authUtils.js';

vi.mock('../api/authUtils.js', () => ({ setAuth: vi.fn() }));
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.clearAllMocks(); });

describe('강사 로그인', () => {
  it('잘못된 비밀번호는 저장하지 않고 입력을 비워 다시 시도할 수 있게 한다', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({ error: '비밀번호가 틀렸습니다.' }), { status: 401 }));
    const onSuccess = vi.fn();
    render(<LoginPage onSuccess={onSuccess} />);
    fireEvent.change(screen.getByLabelText('비밀번호'), { target: { value: 'wrong' } });
    fireEvent.click(screen.getByRole('button', { name: '로그인' }));
    expect(await screen.findByRole('alert')).toHaveProperty('textContent', '비밀번호가 틀렸습니다.');
    expect(screen.getByLabelText('비밀번호').value).toBe('');
    expect(setAuth).not.toHaveBeenCalled();
    expect(onSuccess).not.toHaveBeenCalled();
  });
  it('서버 응답 전에는 중복 요청을 차단하고 성공 토큰을 기존 인증 경로에 전달한다', async () => {
    let respond;
    const fetch = vi.spyOn(globalThis, 'fetch').mockReturnValue(new Promise(resolve => { respond = resolve; }));
    const onSuccess = vi.fn();
    render(<LoginPage onSuccess={onSuccess} />);
    fireEvent.change(screen.getByLabelText('비밀번호'), { target: { value: 'fixture-password' } });
    fireEvent.click(screen.getByRole('button', { name: '로그인' }));
    expect(screen.getByLabelText('비밀번호').disabled).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: '확인 중...' }));
    expect(fetch).toHaveBeenCalledTimes(1);
    await act(async () => respond(new Response(JSON.stringify({ token: 'fixture-token' }))));
    expect(setAuth).toHaveBeenCalledWith('fixture-token');
    expect(onSuccess).toHaveBeenCalledWith('fixture-token');
  });
});
