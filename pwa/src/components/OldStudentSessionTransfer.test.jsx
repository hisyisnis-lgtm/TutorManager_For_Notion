import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import { StrictMode } from 'react';
import OldStudentSessionTransfer from './OldStudentSessionTransfer.jsx';
import { authorizeOldStudentHandoff } from '../utils/studentHandoff.js';
vi.mock('../utils/studentHandoff.js', () => ({ authorizeOldStudentHandoff: vi.fn() }));
const id = '11111111-1111-4111-8111-111111111111';
beforeEach(() => { vi.resetAllMocks(); window.history.replaceState(null, '', `/student-session-transfer?requestId=${id}`); });
afterEach(() => { cleanup(); window.history.replaceState(null, '', '/'); });
describe('옛 origin의 학생 인증 연결 전용 화면', () => {
  it('복수 인증이면 임의선택·추가 발송 없이 기존 학생 링크 안내를 표시한다', async () => {
    authorizeOldStudentHandoff.mockResolvedValue({ state: 'ambiguous' });
    render(<StrictMode><OldStudentSessionTransfer /></StrictMode>);
    expect(await screen.findByRole('heading', { name: '학생앱 링크로 열어 주세요' })).toBeTruthy();
    expect(authorizeOldStudentHandoff).toHaveBeenCalledWith(id);
    expect(window.location.pathname + window.location.search).toBe('/student-session-transfer');
    expect(screen.getByRole('link', { name: '휴대폰 인증으로 이용하기' }).getAttribute('href')).toBe('https://tiantianchinese.com/personal/');
    expect(screen.queryByRole('textbox')).toBeNull();
  });
  it('연결 요청이 끝나기 전에는 학생정보나 OTP 폼을 렌더하지 않는다', () => {
    authorizeOldStudentHandoff.mockImplementation(() => new Promise(() => {}));
    render(<OldStudentSessionTransfer />);
    expect(screen.getByText('기존 학생 인증을 연결하고 있어요')).toBeTruthy();
    expect(screen.queryByRole('textbox')).toBeNull();
  });
  it('일시 연결 실패는 추가 인증 대신 사용자 클릭으로 새 연결을 시작하는 복구 버튼을 제공한다', async () => {
    authorizeOldStudentHandoff.mockResolvedValue({ state: 'unavailable' });
    render(<OldStudentSessionTransfer />);
    expect(await screen.findByRole('heading', { name: '기존 인증을 연결하지 못했어요' })).toBeTruthy();
    expect(screen.getByRole('link', { name: '다시 연결하기' }).getAttribute('href')).toBe('https://tiantianchinese.com/personal/#student-transfer-ready');
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(authorizeOldStudentHandoff).toHaveBeenCalledOnce();
  });
  it('화면을 떠난 후 늦은 연결 결과가 다른 주소로 이동시키지 않는다', async () => {
    let finish;
    authorizeOldStudentHandoff.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
    const view = render(<OldStudentSessionTransfer />); view.unmount();
    await act(async () => finish({ state: 'ready', target: 'https://tiantianchinese.com/personal/#student-transfer=fixture' }));
    expect(window.location.pathname).toBe('/student-session-transfer');
  });
});
